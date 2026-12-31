import http from 'node:http';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

const port = Number(process.env.PORT ?? 8080);
const taskRoot = process.env.TFM_TASK_ROOT ?? '/var/task';
const [moduleName, exportName = 'handler'] = String(process.env.TFM_HANDLER ?? 'index.handler').split(/\.(?=[^.]+$)/);
const modulePath = path.join(taskRoot, moduleName.endsWith('.js') || moduleName.endsWith('.mjs') || moduleName.endsWith('.cjs') ? moduleName : `${moduleName}.js`);
const loaded = await import(pathToFileURL(modulePath));
const handler = loaded[exportName] ?? loaded.default;
if (typeof handler !== 'function') throw new Error(`handler ${process.env.TFM_HANDLER ?? 'index.handler'} was not found`);

function body(request) {
  return new Promise((resolve, reject) => {
    let data = '';
    request.setEncoding('utf8');
    request.on('data', chunk => { data += chunk; });
    request.on('end', () => resolve(data ? JSON.parse(data) : {}));
    request.on('error', reject);
  });
}
const server = http.createServer(async (request, response) => {
  if (request.method !== 'POST' || request.url !== '/invoke') { response.writeHead(404); response.end(); return; }
  try {
    const event = await body(request);
    const context = { functionName: process.env.TFM_FUNCTION_NAME ?? 'terraformation-lambda', invokedFunctionArn: process.env.TFM_FUNCTION_ARN ?? '', getRemainingTimeInMillis: () => 30000 };
    const result = await handler(event, context);
    response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify(result ?? null));
  } catch (error) {
    response.writeHead(500, { 'content-type': 'application/json' }); response.end(JSON.stringify({ error: error.message, errorType: error.name }));
  }
});
server.listen(port, '0.0.0.0', () => console.log(`lambda runner listening on ${server.address().port}`));
