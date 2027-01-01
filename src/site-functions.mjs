import fs from 'node:fs/promises';
import path from 'node:path';
import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./site-function-runner.mjs', import.meta.url));

export async function siteFunctionStores(assembly, stores) {
  const result = new Map();
  for (const store of stores) {
    let values = {};
    if (store.source) {
      try {
        const key = store.source.SourceARN?.replace(/^arn:[^:]+:s3:::[^/]+\//, '') ?? store.source.S3?.Key;
        const name = String(key).replace(/\.zip$/, '').split(':').pop();
        if (!name || /[/\\]/.test(name)) throw Error('Invalid asset');
        const file = path.join(assembly.directory, name.startsWith('asset.') ? name : `asset.${name}`);
        let content;
        try { content = await fs.readFile(file, 'utf8'); } catch { content = await fs.readFile(file.replace(/\.json$/, ''), 'utf8'); }
        const data = JSON.parse(content);
        values = Object.fromEntries(data.data.map(item => [item.key, item.value]));
      } catch { values = null; }
    }
    result.set(store.arn, values);
  }
  return result;
}

export function invokeSiteFunction(fn, event, stores) {
  return new Promise((resolve, reject) => {
    const associations = fn.keyValueStores ?? [];
    const available = {};
    for (const association of associations) {
      const arn = association.KeyValueStoreARN;
      if (!stores.has(arn) || !stores.get(arn)) { reject(Error('Store unavailable')); return; }
      available[arn] = stores.get(arn);
    }
    if (associations.length === 1) available.default = available[associations[0].KeyValueStoreARN];
    const args = ['--permission', `--allow-fs-read=${runner}`, '--experimental-vm-modules', '--no-warnings'];
    const child = fork(runner, [], { execArgv: args, stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(Error('Function timed out')); }, 1000);
    const finish = (error, result) => {
      clearTimeout(timer);
      child.kill();
      if (error) reject(error);
      else resolve(result);
    };
    child.once('error', error => finish(error));
    child.once('exit', () => finish(Error('Function exited')));
    child.once('message', message => finish(message.error ? Error('Function failed') : null, message.result));
    child.send({ code: fn.code, event, stores: available });
  });
}

/** The event's shape for headers, query strings and cookies. Names come from the viewer, so the object has no prototype to change. */
export function fields(pairs) {
  const result = Object.create(null);
  for (const [name, value, attributes] of pairs) {
    const item = { value: String(value), ...(attributes ? { attributes } : {}) };
    if (!result[name]) {
      result[name] = item;
      continue;
    }
    result[name].multiValue ??= [{ ...result[name] }];
    result[name].multiValue.push(item);
  }
  return result;
}

export function fieldPairs(object) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw Error('Invalid fields');
  return Object.entries(object).flatMap(([name, entry]) => {
    if (!entry || typeof entry.value !== 'string') throw Error('Invalid field');
    const values = entry.multiValue ?? [entry];
    if (!Array.isArray(values) || !values.length || values.some(item => typeof item?.value !== 'string')) throw Error('Invalid field');
    if (values.some(item => item.attributes !== undefined && typeof item.attributes !== 'string')) throw Error('Invalid field');
    return values.map(item => [name, item.value, item.attributes]);
  });
}

/** Split `name=value` without decoding: CloudFront hands a function the viewer's own spelling and sends it on unchanged. */
export function pair(text) {
  const at = text.indexOf('=');
  return at < 0 ? [text, ''] : [text.slice(0, at), text.slice(at + 1)];
}

/**
 * Hold a response's first line until `change(status, headers)` has answered, then let it go: the body streams on and is never collected.
 * `change` resolves to { status, message, headers, body }; a body replaces the origin's. When it fails the viewer gets 503.
 */
export function changeHead(res, change) {
  const { writeHead, write, end } = res;
  let waiting = null;
  let dropped = false;
  const release = () => {
    const calls = waiting;
    waiting = undefined;
    for (const [method, args] of calls) method.apply(res, args);
    if (!res.writableEnded && !res.writableNeedDrain) res.emit('drain');
  };
  const replace = (status, message, headers, body) => {
    dropped = true;
    waiting = undefined;
    writeHead.call(res, status, message, headers);
    end.call(res, body);
  };
  res.writeHead = function (status, headers = {}) {
    if (waiting !== null) return res;
    waiting = [];
    change(status, headers).then(answer => {
      if (answer.body !== undefined) {
        const { 'content-length': length, 'transfer-encoding': transfer, ...rest } = answer.headers;
        replace(answer.status, answer.message, rest, answer.body);
        return;
      }
      writeHead.call(res, answer.status, answer.message, answer.headers);
      release();
    }).catch(() => {
      if (!res.headersSent) replace(503, undefined, {});
      else res.destroy();
    });
    return res;
  };
  res.write = function (...args) {
    if (dropped) return true;
    if (waiting === undefined) return write.apply(res, args);
    if (waiting === null) res.writeHead(res.statusCode);
    waiting.push([write, args]);
    return false;
  };
  res.end = function (...args) {
    if (dropped) return res;
    if (waiting === undefined) return end.apply(res, args);
    if (waiting === null) res.writeHead(res.statusCode);
    waiting.push([end, args]);
    return res;
  };
}
