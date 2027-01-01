// `run --watch`: when the assembly changes, a complete second run is made from it, in the same way as the first, and takes over the
// addresses. The first one finishes its calls and closes. So a reload can do all that a start can, and one that fails changes nothing.
import http from 'node:http';
import net from 'node:net';
import { watch } from 'node:fs';
import { readAssembly } from './assembly.mjs';
import { diffAssemblies } from './diff.mjs';
import { runLocal } from './run.mjs';

const listen = (server, port) => new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)); });
// CloudFormation keeps these when they leave a template only if told to; here they are never deleted.
const holdsData = /^AWS::(SQS::Queue|SNS::Topic|DynamoDB::(Global)?Table|S3::Bucket|SecretsManager::Secret|Cognito::UserPool)$/;

// The addresses. A run fills in what each should lead to (open), and commit() makes that so for all of them at once.
function seats() {
  const places = new Map(); // name -> { server, address, lead, sockets }
  const shut = place => { place.server.close(); place.server.closeAllConnections?.(); for (const s of place.sockets) s.destroy(); };
  const open = hooks => {
    const next = new Map(), added = [];
    const place = async (name, port, lead, make) => {
      if (!places.has(name)) {
        const p = { lead: null, sockets: new Set() }; p.server = make(p);
        p.address = await listen(p.server, port); places.set(name, p); added.push(name);
      }
      next.set(name, lead); return places.get(name).address;
    };
    return {
      hooks,
      http: (name, port, handler) => place(name, port, handler, p => {
        const server = http.createServer((req, res) => p.lead ? p.lead(req, res) : res.writeHead(503).end());
        server.on('upgrade', (req, socket, head) => {
          if (p.lead?.upgrade) p.lead.upgrade(req, socket, head);
          else socket.destroy();
        });
        return server;
      }),
      // A WebSocket gateway has a server of its own: whole connections are passed on.
      tcp: (name, port, address) => place(name, port, address, p => net.createServer(socket => {
        if (!p.lead) return socket.destroy();
        const url = new URL(p.lead), up = net.connect(url.port, url.hostname);
        p.sockets.add(socket); socket.on('close', () => { p.sockets.delete(socket); up.destroy(); }); up.on('close', () => socket.destroy());
        socket.on('error', () => {}); up.on('error', () => {}); socket.pipe(up).pipe(socket);
      })),
      commit() { for (const [name, p] of places) if (next.has(name)) p.lead = next.get(name); else { places.delete(name); shut(p); } },
      drop() { for (const name of added) { shut(places.get(name)); places.delete(name); } },
    };
  };
  return { open, close: () => { for (const p of places.values()) shut(p); places.clear(); } };
}

// Each asset that a function needs, or the assembly is still being written.
function whole(assembly) {
  for (const s of assembly.stacks) for (const [id, r] of Object.entries(s.template.Resources ?? {}))
    if (r.Type === 'AWS::Lambda::Function' && typeof r.Properties?.Code?.S3Key === 'string' && !assembly.assetHashes[`${s.name}/${id}`]) throw Error(`${s.name}/${id}: its asset is not there`);
  return assembly;
}

export async function watchLocal(assembly, config = {}, { signal, quiet = 300, say = line => console.error(line) } = {}) {
  const seat = seats(), leaving = new Set();
  let run, timer, busy, again = false, closed;
  const start = async (next, hooks) => {
    const at = seat.open(hooks);
    try { return { at, run: await runLocal(next, config, { signal, seat: at }) }; } catch (error) { at.drop(); throw error; }
  };
  const close = () => closed ??= (async () => {
    clearTimeout(timer); watcher?.close(); await busy;
    const left = [...leaving]; await Promise.all([run?.close(), ...left.map(l => l.run.close())]); await Promise.all(left.map(l => l.done)); seat.close();
  })();
  let watcher;
  try { const first = await start(assembly, new Map()); run = first.run; first.at.commit(); run.begin(); } catch (error) { seat.close(); throw error; }

  const reload = async () => {
    let next, made;
    try { next = whole(await readAssembly(assembly.directory)); } catch (error) { say(`reload: nothing changed, the assembly cannot be read (${error.message})`); return; }
    const changes = describe(assembly, next); if (!changes.length) return;
    // What a hook answered stays, as on AWS while its properties are the same. Changed ones need an update, which is not done here.
    try { made = await start(next, run.hooks); } catch (error) { if (!closed) say(`reload: nothing changed, the new version does not start (${error.message})`); return; }
    const old = run, places = await old.pause();
    if (closed || signal?.aborted) { made.at.drop(); await made.run.close(); return; }
    made.at.commit(); run = made.run; assembly = next; run.begin(places);
    const entry = { run: old, done: old.retire().finally(() => leaving.delete(entry)) }; leaving.add(entry);
    for (const line of changes) say(`reload: ${line}`);
    for (const [key, { asked }] of run.hooks) if (old.hooks.has(key) && old.hooks.get(key).asked !== asked) { run.hooks.get(key).asked = old.hooks.get(key).asked; say(`reload: ${key}: the hook has other properties now; it runs again only when you start again`); }
  };
  const changed = () => {
    if (closed) return;
    if (busy) { again = true; return; }
    clearTimeout(timer);
    timer = setTimeout(() => { again = false; busy = reload().catch(error => say(`reload: failed (${error.message})`)).finally(() => { busy = undefined; if (again) changed(); }); }, quiet);
  };
  watcher = watch(assembly.directory, { recursive: true }, changed);
  watcher.on('error', () => say('reload: the folder can no longer be watched; start again'));
  signal?.addEventListener('abort', () => void close(), { once: true });
  if (signal?.aborted) await close();
  return { get result() { return run.result; }, close };
}

// One line for each thing that is different, by stack and logical id, without any value.
export function describe(before, after) {
  const d = diffAssemblies(before, after), name = x => `${x.stack}/${x.logicalId}`;
  const type = (assembly, x) => assembly.stacks.find(s => s.name === x.stack)?.template.Resources[x.logicalId]?.Type ?? '';
  return [
    ...Object.keys({ ...before.siteAssetHashes, ...after.siteAssetHashes }).filter(k => before.siteAssetHashes?.[k] !== after.siteAssetHashes?.[k]).map(k => `${k}: new site files`),
    ...d.functionsCode.map(x => `${name(x)}: new code`), ...d.functionsSettings.map(x => `${name(x)}: new settings (${x.keys.join(', ')})`),
    ...['functions', 'routes', 'triggers', 'stateMachines', 'authorizers', 'otherResources'].flatMap(kind => d[kind].map(x => `${name(x)}: ${x.change}${x.change === 'removed' && holdsData.test(type(before, x)) ? '; what it holds is kept' : ''}`)),
  ];
}
