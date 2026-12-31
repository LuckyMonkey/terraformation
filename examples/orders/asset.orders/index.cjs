const { createHash, createHmac, randomUUID } = require('node:crypto');
const hash = x => createHash('sha256').update(x).digest('hex');
const mac = (k,x) => createHmac('sha256',k).update(x).digest();
async function call(service, op, input) {
  const url = new URL(process.env.AWS_ENDPOINT_URL), body = JSON.stringify(input), date = new Date().toISOString().replace(/[:-]|\.\d{3}/g,''), day = date.slice(0,8);
  url.pathname = url.pathname.replace(/\/$/,'') + '/';
  const target = service === 'sqs' ? `AmazonSQS.${op}` : `DynamoDB_20120810.${op}`;
  const headers = { host:url.host, 'content-type':'application/x-amz-json-1.0', 'x-amz-date':date, 'x-amz-target':target };
  const names = Object.keys(headers).sort(), canonical = names.map(k => `${k}:${headers[k]}\n`).join('');
  const request = ['POST',url.pathname,'',canonical,names.join(';'),hash(body)].join('\n'), scope = `${day}/us-east-1/${service}/aws4_request`;
  const key = mac(mac(mac(mac('AWS4test-secret',day),'us-east-1'),service),'aws4_request');
  headers.authorization = `AWS4-HMAC-SHA256 Credential=test-key/${scope}, SignedHeaders=${names.join(';')}, Signature=${mac(key,`AWS4-HMAC-SHA256\n${date}\n${scope}\n${hash(request)}`).toString('hex')}`;
  const response = await fetch(url,{method:'POST',headers,body,redirect:'error'}); if (!response.ok) throw Error(`${service} ${op} failed`); return response.json();
}
exports.api = async event => {
  if (event.requestContext.http.method === 'POST' && event.rawPath === '/orders') {
    const id = randomUUID(), input = JSON.parse(event.body || '{}');
    await call('dynamodb','PutItem',{TableName:process.env.TABLE,Item:{id:{S:id},status:{S:'pending'},order:{S:JSON.stringify(input)}}});
    await call('sqs','SendMessage',{QueueUrl:process.env.QUEUE,MessageBody:id});
    return {statusCode:201,headers:{'content-type':'application/json'},body:JSON.stringify({id,status:'pending'})};
  }
  const match = /^\/orders\/([^/]+)$/.exec(event.rawPath);
  if (event.requestContext.http.method === 'GET' && match) {
    const {Item} = await call('dynamodb','GetItem',{TableName:process.env.TABLE,Key:{id:{S:match[1]}}});
    return {statusCode:Item ? 200 : 404,headers:{'content-type':'application/json'},body:JSON.stringify(Item ? {id:Item.id.S,status:Item.status.S,order:JSON.parse(Item.order.S)} : {message:'not found'})};
  }
  return {statusCode:404,body:'Not found'};
};
exports.process = async event => { for (const record of event.Records) await call('dynamodb','UpdateItem',{TableName:process.env.TABLE,Key:{id:{S:record.body}},UpdateExpression:'SET #s = :done',ExpressionAttributeNames:{'#s':'status'},ExpressionAttributeValues:{':done':{S:'done'}}}); };
