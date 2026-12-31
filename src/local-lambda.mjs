import http from 'node:http';
import { signedRequest } from '../runtime/websocket-gateway.mjs';

export async function startLambda(find, invoke) {
  const credentials = [{ accessKeyId: 'test-key', secretAccessKey: 'test-secret' }];
  const server = http.createServer(async (req, res) => {
    const send = (status, value, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(value === undefined ? '' : JSON.stringify(value)); };
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 6 * 1024 * 1024) return send(413, { __type: 'RequestTooLargeException' }); chunks.push(chunk); }
      const body = Buffer.concat(chunks), region = /Credential=[^/]+\/\d{8}\/([^/]+)\/lambda\//.exec(req.headers.authorization ?? '')?.[1];
      if (!credentials.some(c => signedRequest(req, body, { ...c, region }, 'lambda'))) return send(403, { __type: 'UnrecognizedClientException' });
      const url = new URL(req.url, 'http://localhost'), match = /^\/2015-03-31\/functions\/([^/]+)\/invocations$/.exec(url.pathname);
      if (req.method !== 'POST' || !match) return send(400, { __type: 'UnknownOperationException', message: 'Only Invoke is supported' });
      let name; try { name = decodeURIComponent(match[1]); } catch { return send(400, { __type: 'ValidationException' }); }
      let qualifier = url.searchParams.get('Qualifier');
      const parts = name.split(':');
      const hasQualifier = name.startsWith('arn:') ? parts.length > 7 : name.startsWith('function:') ? parts.length > 2 : parts.length === 2 && !/^\d+$/.test(parts[0]) || parts.length > 3;
      if (hasQualifier) { const suffix = parts.pop(); qualifier = qualifier && qualifier !== suffix ? '__invalid__' : suffix; name = parts.join(':'); }
      const target = find(name);
      if (!target || (qualifier !== null && qualifier !== '$LATEST')) return send(404, { __type: 'ResourceNotFoundException', message: 'Function or qualifier not found' });
      const type = req.headers['x-amz-invocation-type'] ?? 'RequestResponse';
      if (!['RequestResponse', 'Event', 'DryRun'].includes(type)) return send(400, { __type: 'InvalidParameterValueException' });
      if (type === 'Event' && body.length > 256 * 1024) return send(413, { __type: 'RequestTooLargeException' });
      let event; try { event = body.length ? JSON.parse(body) : {}; } catch { return send(400, { __type: 'InvalidRequestContentException' }); }
      if (type === 'DryRun') return send(204);
      if (type === 'Event') { send(202); Promise.resolve().then(() => invoke(target, event)).catch(() => console.error(`${target}: asynchronous invocation failed; it is not tried again`)); return; }
      try { send(200, await invoke(target, event) ?? null); }
      catch (error) { send(200, { errorType: error.name === 'States.Timeout' ? 'Sandbox.Timedout' : error.name ?? 'Error', errorMessage: error.functionMessage ?? error.message }, { 'x-amz-function-error': 'Unhandled' }); }
    } catch { if (!res.headersSent) send(400, { __type: 'InvalidRequestContentException' }); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { server, credentials, url: `http://127.0.0.1:${server.address().port}` };
}
