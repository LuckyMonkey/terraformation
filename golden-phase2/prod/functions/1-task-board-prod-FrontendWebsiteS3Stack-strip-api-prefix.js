import cf from 'cloudfront';
const store = cf.kvs();
async function handler(event) {
  try {
    var domain = await store.get('http-api');
    cf.updateRequestOrigin({ domainName: domain, hostHeader: domain });
  } catch (error) {
    return { statusCode: 503, statusDescription: 'Service Unavailable' };
  }
  var request = event.request;
  request.uri = request.uri.substring(4) || '/';
  return request;
}