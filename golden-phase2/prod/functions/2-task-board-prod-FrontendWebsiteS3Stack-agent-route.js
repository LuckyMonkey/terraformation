import cf from 'cloudfront';
const store = cf.kvs();
var AGENTS = {"/chat/example":true};
async function handler(event) {
  var request = event.request;
  if (!Object.prototype.hasOwnProperty.call(AGENTS, request.uri)) {
    return { statusCode: 404, statusDescription: 'Not Found' };
  }
  if (request.method !== 'POST') {
    return { statusCode: 405, statusDescription: 'Method Not Allowed' };
  }
  try {
    var runtimeArn = await store.get('agent:' + request.uri);
  } catch (error) {
    return { statusCode: 503, statusDescription: 'Service Unavailable' };
  }
  request.uri = '/runtimes/' + encodeURIComponent(runtimeArn) + '/invocations';
  request.querystring = { qualifier: { value: 'DEFAULT' } };
  return request;
}