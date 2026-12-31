import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = await realpath(process.env.TFM_TASK_ROOT);
const handlerName = process.env.TFM_HANDLER;
const match = /^(.*)\.([^.\/]+)$/.exec(handlerName);
if (!match || !match[1] || path.isAbsolute(match[1])) throw new Error(`invalid handler: ${handlerName}`);
const moduleName = /\.(?:js|mjs|cjs)$/.test(match[1]) ? match[1] : `${match[1]}.js`;
const file = await realpath(path.resolve(root, moduleName));
if (!file.startsWith(root + path.sep)) throw new Error(`handler leaves asset folder: ${handlerName}`);
// A function that checks tokens itself asks the issuer for its keys: send those requests to the local stand-in too.
const issuers = Object.entries(JSON.parse(process.env.TFM_ISSUERS ?? '{}'));
delete process.env.TFM_ISSUERS;
if (issuers.length) {
  const real = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = typeof input === 'string' || input instanceof URL ? String(input) : null;
    const hit = url && issuers.find(([from]) => url === from || url.startsWith(`${from.replace(/\/$/, '')}/`));
    return real(hit ? hit[1].replace(/\/$/, '') + url.slice(hit[0].replace(/\/$/, '').length) : input, init);
  };
}
const loaded = await import(pathToFileURL(file));
const handler = loaded[match[2]] ?? loaded.default?.[match[2]] ?? (match[2] === 'handler' ? loaded.default : undefined);
if (typeof handler !== 'function') throw new Error(`handler ${handlerName} was not found`);
process.send({ ready: true });
process.on('message', async ({ id, event, timeout }) => {
  try {
    const start = Date.now();
    const result = await handler(event, { functionName: process.env.AWS_LAMBDA_FUNCTION_NAME, getRemainingTimeInMillis: () => Math.max(0, timeout - (Date.now() - start)) });
    process.send({ id, result: result ?? null });
  } catch (error) { process.send({ id, error: error?.message ?? String(error), errorType: error?.name ?? 'Error' }); }
});
