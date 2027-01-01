import http from 'node:http';
import assert from 'node:assert/strict';
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto';

// like Cognito: any other attribute name comes back as custom:<name>
const STANDARD = new Set(['address','birthdate','email','email_verified','family_name','gender','given_name','locale','middle_name','name','nickname','phone_number','phone_number_verified','picture','preferred_username','profile','updated_at','website','zoneinfo']);
export async function standin() {
  let found; // found.discovery: answer like moto, which names its own address for the keys
  const tables = new Map(), queues = new Map(), buckets = new Set(), requests = [], streams = new Map(), errors = new Map(), topics = new Map(), subscriptions = [], secrets = new Map(), parameters = new Map(), pools = new Map(), clients = new Map(), domains = new Map(), users = new Map(), accessTokens=new Map();
  const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  let serial = 0;
  const server = http.createServer(async (req,res) => {
    const fail = (code, status = 400) => { res.writeHead(status, {'content-type':'application/x-amz-json-1.0'}); res.end(JSON.stringify({__type: code})); };
    try {
      if (req.method === 'GET' && found.discovery && req.url.endsWith('/.well-known/openid-configuration')) { res.end(JSON.stringify({issuer:`https://cognito-idp.us-east-1.amazonaws.com/${req.url.split('/')[1]}`,jwks_uri:`${found.url}/${req.url.split('/')[1]}/.well-known/jwks.json`})); return; }
      if (req.method === 'GET' && /^\/[^/]+\/\.well-known\/jwks\.json$/.test(req.url)) { res.end(JSON.stringify({keys:[{...publicKey.export({format:'jwk'}),kid:'test',alg:'RS256',use:'sig'}]})); return; }
      if (req.headers['x-amz-target'] === 'AWSCognitoIdentityProviderService.InitiateAuth') {
        const chunks=[]; for await (const chunk of req) chunks.push(chunk); const p=JSON.parse(Buffer.concat(chunks)); const client=clients.get(p.ClientId), refresh=p.AuthParameters.REFRESH_TOKEN, name=refresh?.slice(8) ?? p.AuthParameters.USERNAME, user=client && users.get(`${client.UserPoolId}/${name}`);
        if (!user || (!refresh && user.password !== p.AuthParameters.PASSWORD)) return fail('NotAuthorizedException');
        const issuer=`https://cognito-idp.us-east-1.amazonaws.com/${client.UserPoolId}`, exp=Math.floor(Date.now()/1000)+300, jwt=claims=>{ const body=[{alg:'RS256',kid:'test'},claims].map(x=>Buffer.from(JSON.stringify(x)).toString('base64url')).join('.'); return `${body}.${sign('RSA-SHA256',Buffer.from(body),privateKey).toString('base64url')}`; };
        const groups=user.groups ? {'cognito:groups':user.groups} : {}, AccessToken=jwt({iss:issuer,client_id:p.ClientId,sub:name,username:name,token_use:'access',scope:'aws.cognito.signin.user.admin',exp,...groups}); accessTokens.set(AccessToken,name);
        res.end(JSON.stringify({AuthenticationResult:{IdToken:jwt({iss:issuer,aud:p.ClientId,sub:name,exp,...groups}),AccessToken,...(refresh ? {} : {RefreshToken:`refresh-${name}`})}})); return;
      }
      // Like moto: an operation it does not have is a 500 with a page. With found.refreshes it refuses as Cognito does.
      if (req.headers['x-amz-target'] === 'AWSCognitoIdentityProviderService.GetTokensFromRefreshToken') { requests.push('GetTokensFromRefreshToken'); if (found.refreshes) return fail('RefreshTokenReuseException'); res.writeHead(500, {'content-type':'text/html'}); res.end('<h1>Internal Server Error</h1>'); return; }
      if (req.headers['x-amz-target'] === 'AWSCognitoIdentityProviderService.GetUser') { const chunks=[]; for await (const chunk of req) chunks.push(chunk); const name=accessTokens.get(JSON.parse(Buffer.concat(chunks)).AccessToken); if (!name) return fail('NotAuthorizedException'); res.end(JSON.stringify({Username:name})); return; }
      if (/\.(SignUp|ConfirmSignUp|ForgotPassword|ConfirmForgotPassword)$/.test(req.headers['x-amz-target'] ?? '') && !req.headers.authorization) {
        const op=req.headers['x-amz-target'].split('.')[1], chunks=[]; for await (const chunk of req) chunks.push(chunk); const p=JSON.parse(Buffer.concat(chunks)), key=`${clients.get(p.ClientId)?.UserPoolId}/${p.Username}`; requests.push(op);
        res.setHeader('x-stand-in','yes');
        if (op === 'SignUp') { if (users.has(key)) return fail('UsernameExistsException'); users.set(key,{...p,password:p.Password,status:'UNCONFIRMED'}); res.end(JSON.stringify({UserConfirmed:false,UserSub:'sub-1',CodeDeliveryDetails:{Destination:'t***'}})); return; }
        if (op === 'ConfirmSignUp') { if (!users.has(key) || p.ConfirmationCode !== '123456') return fail('CodeMismatchException'); users.get(key).status='CONFIRMED'; res.end('{}'); return; }
        if (op === 'ConfirmForgotPassword') { if (!users.has(key) || p.ConfirmationCode !== '123456') return fail('CodeMismatchException'); users.get(key).password=p.Password; res.end('{}'); return; }
        if (users.has(key)) { res.end(JSON.stringify({CodeDeliveryDetails:{Destination:'t***'}})); return; }
        res.end('{ "Unknown" : 1 }'); return;
      }
      assert.match(req.headers.authorization ?? '', /^AWS4-HMAC-SHA256 Credential=test-key\//); assert.ok(req.headers['x-amz-date']);
      const data = []; for await (const chunk of req) data.push(chunk); const body = Buffer.concat(data).toString();
      const sha = x => createHash('sha256').update(x).digest('hex'), hmac = (k,x) => createHmac('sha256',k).update(x).digest();
      const auth = /^AWS4-HMAC-SHA256 Credential=test-key\/(\d{8})\/us-east-1\/(dynamodb|sqs|s3|sns|secretsmanager|ssm|cognito-idp)\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(req.headers.authorization); assert.ok(auth);
      const names = auth[3].split(';'), canonical = names.map(n => `${n}:${req.headers[n]}\n`).join('');
      const request = [req.method,req.url,'',canonical,auth[3],sha(body)].join('\n'), scope = `${auth[1]}/us-east-1/${auth[2]}/aws4_request`;
      const key = hmac(hmac(hmac(hmac('AWS4test-secret',auth[1]),'us-east-1'),auth[2]),'aws4_request');
      assert.equal(auth[4],hmac(key,`AWS4-HMAC-SHA256\n${req.headers['x-amz-date']}\n${scope}\n${sha(request)}`).toString('hex'));
      if (req.method === 'HEAD' || req.method === 'PUT') { assert.equal(auth[2], 's3'); const name = decodeURIComponent(req.url.slice(1)); assert.ok(name); if (req.method === 'HEAD' && !buckets.has(name)) { res.writeHead(404).end(); return; } if (req.method === 'PUT') buckets.add(name); res.end(); return; }
      assert.equal(req.method, 'POST');
      if (auth[2] === 'sns') {
        assert.equal(req.headers['content-type'], 'application/x-www-form-urlencoded; charset=utf-8'); assert.equal(req.headers['x-amz-target'], undefined);
        const p = Object.fromEntries(new URLSearchParams(body)); assert.equal(p.Version,'2010-03-31'); const op = p.Action; requests.push(op);
        if ((errors.get(op) ?? 0) > 0) { errors.set(op,errors.get(op)-1); return fail('TemporaryError',500); }
        let xml = '';
        if (op === 'ListTopics') xml = `<Topics>${[...topics.values()].map(x=>`<member><TopicArn>${x}</TopicArn></member>`).join('')}</Topics>`;
        else if (op === 'CreateTopic') { const arn = `arn:aws:sns:us-east-1:000000000000:${p.Name}`; topics.set(p.Name,arn); xml = `<TopicArn>${arn}</TopicArn>`; }
        else if (op === 'ListSubscriptionsByTopic') xml = `<Subscriptions>${subscriptions.filter(x=>x.TopicArn===p.TopicArn).map(x=>`<member><SubscriptionArn>${x.SubscriptionArn}</SubscriptionArn><Endpoint>${x.Endpoint}</Endpoint><Protocol>${x.Protocol}</Protocol></member>`).join('')}</Subscriptions>`;
        else if (op === 'Publish') { for (const sub of subscriptions.filter(x=>x.TopicArn===p.TopicArn)) { const q=[...queues.values()].find(x=>x.attrs.QueueArn===sub.Endpoint); const id=String(++serial), raw=Object.entries(sub).some(([k,v])=>k.endsWith('.key') && v==='RawMessageDelivery' && sub[k.replace('.key','.value')]==='true'), body=raw ? p.Message : JSON.stringify({Type:'Notification',Message:p.Message,TopicArn:p.TopicArn}); q.messages.push({MessageId:id,Body:body,ReceiptHandle:id,MD5OfBody:createHash('md5').update(body).digest('hex'),Attributes:{ApproximateReceiveCount:'0'},visible:0}); } xml='<MessageId>published</MessageId>'; }
        else if (op === 'Subscribe') { assert.equal(p.Protocol,'sqs'); assert.ok([...queues.values()].some(q=>q.attrs.QueueArn===p.Endpoint)); const sub={...p,SubscriptionArn:`arn:aws:sns:us-east-1:000000000000:sub-${subscriptions.length}`}; subscriptions.push(sub); xml = `<SubscriptionArn>${sub.SubscriptionArn}</SubscriptionArn>`; }
        else throw Error();
        res.writeHead(200,{'content-type':'text/xml'}).end(`<Response><Result>${xml}</Result></Response>`); return;
      }
      assert.equal(req.headers['content-type'], ['ssm','secretsmanager','cognito-idp'].includes(auth[2]) ? 'application/x-amz-json-1.1' : 'application/x-amz-json-1.0');
      const target = req.headers['x-amz-target']; assert.match(target ?? '', /^(DynamoDB_20120810|DynamoDBStreams_20120810|AmazonSQS|secretsmanager|AmazonSSM|AWSCognitoIdentityProviderService)\.[A-Za-z]+$/);
      const [service, op] = target.split('.'), p = JSON.parse(body); assert.equal(auth[2], ({DynamoDB_20120810:'dynamodb',DynamoDBStreams_20120810:'dynamodb',AmazonSQS:'sqs',secretsmanager:'secretsmanager',AmazonSSM:'ssm',AWSCognitoIdentityProviderService:'cognito-idp'})[service]); requests.push(op); let out;
      if ((errors.get(op) ?? 0) > 0) { errors.set(op, errors.get(op) - 1); return fail('TemporaryError', 500); }
      if (op === 'GetShardIterator' && p.ShardIteratorType === 'AFTER_SEQUENCE_NUMBER') return fail('TrimmedDataAccessException');
      if (op === 'GetRecords' && errors.has('expire') && JSON.parse(p.ShardIterator).index >= errors.get('expire')) { errors.delete('expire'); return fail('ExpiredIteratorException'); }
      if (service === 'AWSCognitoIdentityProviderService') {
        if (op === 'ListUserPools') out={UserPools:[...pools.values()].map(x=>({Id:x.Id,Name:x.Name}))};
        else if (op === 'CreateUserPool') { const Id=`us-east-1_pool${pools.size+1}`, pool={...p,Name:p.PoolName,Id,Arn:`arn:aws:cognito-idp:us-east-1:000000000000:userpool/${Id}`, ...(p.Schema ? {SchemaAttributes:p.Schema.map(x => STANDARD.has(x.Name) ? x : {...x,Name:`custom:${x.Name}`})} : {})}; pools.set(Id,pool); out={UserPool:pool}; }
        else if (op === 'DescribeUserPool') out={UserPool:pools.get(p.UserPoolId)};
        else if (op === 'ListUserPoolClients') out={UserPoolClients:[...clients.values()].filter(x=>x.UserPoolId===p.UserPoolId)};
        else if (op === 'CreateUserPoolClient') { const client={...p,ClientId:`client${clients.size+1}`}; clients.set(client.ClientId,client); out={UserPoolClient:client}; }
        else if (op === 'DescribeUserPoolClient') out={UserPoolClient:clients.get(p.ClientId)};
        else if (op === 'DescribeUserPoolDomain') out={DomainDescription:domains.get(p.Domain) ?? {}};
        else if (op === 'CreateUserPoolDomain') { domains.set(p.Domain,p); out={}; }
        else if (op === 'AdminGetUser') { if (!users.has(`${p.UserPoolId}/${p.Username}`)) return fail('UserNotFoundException'); const u=users.get(`${p.UserPoolId}/${p.Username}`); out={Username:p.Username,UserStatus:u.status ?? 'CONFIRMED',UserAttributes:[{Name:'sub',Value:'sub-1'},...(u.UserAttributes ?? [])]}; }
        else if (op === 'AdminConfirmSignUp') { users.get(`${p.UserPoolId}/${p.Username}`).status='CONFIRMED'; out={}; }
        else if (op === 'AdminDeleteUser') { users.delete(`${p.UserPoolId}/${p.Username}`); out={}; }
        else if (op === 'AdminUpdateUserAttributes') { const u=users.get(`${p.UserPoolId}/${p.Username}`); u.UserAttributes=[...(u.UserAttributes ?? []),...p.UserAttributes]; out={}; }
        else if (op === 'AdminResetUserPassword') { const u=users.get(`${p.UserPoolId}/${p.Username}`); if (!u.UserAttributes?.some(x=>/_verified$/.test(x.Name) && x.Value === 'true')) return fail('InvalidParameterException'); u.status='RESET_REQUIRED'; out={}; }
        else if (op === 'AdminCreateUser') { if (users.has(`${p.UserPoolId}/${p.Username}`)) return fail('UsernameExistsException'); users.set(`${p.UserPoolId}/${p.Username}`,p); out={}; }
        else if (op === 'AdminSetUserPassword') { assert.equal(p.Permanent,true); if (p.Password.length < 8) return fail('InvalidPasswordException'); const u=users.get(`${p.UserPoolId}/${p.Username}`); u.password=p.Password; u.status='CONFIRMED'; out={}; }
        else throw Error();
      } else if (service === 'secretsmanager') {
        if (op === 'DescribeSecret') { const secret=secrets.get(p.SecretId); if (!secret) return fail('ResourceNotFoundException'); out={ARN:secret.ARN}; }
        else if (op === 'CreateSecret') { const secret={...p, ARN:`arn:aws:secretsmanager:us-east-1:000000000000:secret:${p.Name}-abcdef`}; secrets.set(p.Name,secret); secrets.set(secret.ARN,secret); out={ARN:secret.ARN}; }
        else if (op === 'GetSecretValue') { const secret=secrets.get(p.SecretId); if (!secret) return fail('ResourceNotFoundException'); out={SecretString:secret.SecretString}; } else throw Error();
      } else if (service === 'AmazonSSM') {
        if (op === 'GetParameter') { if (!parameters.has(p.Name)) return fail('ParameterNotFound'); out={Parameter:parameters.get(p.Name)}; }
        else if (op === 'PutParameter') { parameters.set(p.Name,p); out={Version:1}; } else throw Error();
      } else if (service === 'DynamoDB_20120810') {
        assert.ok(p.TableName); 
        if (op === 'PutItem' || op === 'GetItem' || op === 'UpdateItem') { const table = tables.get(p.TableName); assert.ok(table); table.items ??= new Map(); const id = (p.Item ?? p.Key).id.S; if (op === 'PutItem') { table.items.set(id,p.Item); out = {}; } else if (op === 'GetItem') out = {Item:table.items.get(id)}; else { table.items.get(id).status = p.ExpressionAttributeValues[':done']; out = {}; } }
        else if (op === 'DescribeTable') { if (!tables.has(p.TableName)) return fail('ResourceNotFoundException'); out = {Table: tables.get(p.TableName)}; }
        else { assert.ok(Array.isArray(p.KeySchema) && Array.isArray(p.AttributeDefinitions)); if (p.StreamSpecification) assert.equal(p.StreamSpecification.StreamEnabled, true); const table = {...p, TableStatus:'ACTIVE', TableArn:`arn:local:table/${p.TableName}`, ...(p.StreamSpecification ? {LatestStreamArn:'arn:local:stream'} : {}), BillingModeSummary:{BillingMode:p.BillingMode ?? 'PROVISIONED'}}; tables.set(p.TableName,table); out = {TableDescription:table}; }
      } else if (service === 'DynamoDBStreams_20120810') {
        const stream = streams.get(p.StreamArn) ?? [];
        if (op === 'DescribeStream') out = {StreamDescription:{Shards:stream.map(x => ({ShardId:x.id,...(x.parent ? {ParentShardId:x.parent} : {})}))}};
        if (op === 'GetShardIterator') out = {ShardIterator:JSON.stringify({arn:p.StreamArn,id:p.ShardId,index:p.ShardIteratorType === 'LATEST' ? (stream.find(x=>x.id===p.ShardId)?.records.length ?? 0) : 0})};
        if (op === 'GetRecords') { const it=JSON.parse(p.ShardIterator), shard=streams.get(it.arn).find(x=>x.id===it.id), records=shard.records.slice(it.index,it.index+p.Limit); it.index += records.length; out={Records:records,NextShardIterator:shard.closed && it.index >= shard.records.length ? undefined : JSON.stringify(it)}; }
      } else {
        if (op === 'GetQueueUrl') { if (!queues.has(p.QueueName)) return fail('QueueDoesNotExist'); out = {QueueUrl: queues.get(p.QueueName).url}; }
        if (op === 'CreateQueue') { assert.ok(p.QueueName && p.Attributes); if (p.Attributes.FifoQueue === 'true') assert.ok(p.QueueName.endsWith('.fifo')); assert.equal(p.Attributes.RedrivePolicy, undefined); const url = `http://127.0.0.1:${server.address().port}/queue/${p.QueueName}`; queues.set(p.QueueName,{url,messages:[],attrs:{VisibilityTimeout:'30',MessageRetentionPeriod:'345600',DelaySeconds:'0',MaximumMessageSize:'1048576',ReceiveMessageWaitTimeSeconds:'0', ...p.Attributes,QueueArn:`arn:local:sqs:${p.QueueName}`}}); out = {QueueUrl:url}; }
        if (op === 'SendMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); assert.ok(q); const id=String(++serial); q.messages.push({MessageId:id,Body:p.MessageBody,ReceiptHandle:id,MD5OfBody:createHash('md5').update(p.MessageBody).digest('hex'),Attributes:{...(p.MessageGroupId ? {MessageGroupId:p.MessageGroupId} : {}),ApproximateReceiveCount:'0'},visible:0}); out={MessageId:id}; }
        if (op === 'ReceiveMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); assert.ok(q); if (errors.has('hold')) await errors.get('hold'); assert.ok(p.WaitTimeSeconds >= 1 && p.WaitTimeSeconds <= 20 && p.MaxNumberOfMessages <= 10); const now=Date.now(), selected=[]; for (const msg of [...q.messages]) { if (msg.visible > now || selected.length >= p.MaxNumberOfMessages) continue; const policy=q.attrs.RedrivePolicy && JSON.parse(q.attrs.RedrivePolicy); if (policy && Number(msg.Attributes.ApproximateReceiveCount) >= Number(policy.maxReceiveCount)) { const dead=[...queues.values()].find(x=>x.attrs.QueueArn===policy.deadLetterTargetArn); q.messages.splice(q.messages.indexOf(msg),1); dead.messages.push(msg); continue; } msg.Attributes.ApproximateReceiveCount=String(Number(msg.Attributes.ApproximateReceiveCount)+1); msg.visible=now+Number(q.attrs.VisibilityTimeout)*1000; selected.push(msg); } out={Messages:selected}; }
        if (op === 'ChangeMessageVisibility') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl), msg=q.messages.find(x=>x.ReceiptHandle===p.ReceiptHandle); assert.ok(msg); msg.visible=Date.now()+p.VisibilityTimeout*1000; out={}; }
        if (op === 'DeleteMessage') { const q=[...queues.values()].find(q=>q.url===p.QueueUrl); const i=q.messages.findIndex(x=>x.ReceiptHandle===p.ReceiptHandle); if (i>=0) q.messages.splice(i,1); out={}; }
        if (op === 'GetQueueAttributes' || op === 'SetQueueAttributes') { const queue = [...queues.values()].find(q => q.url === p.QueueUrl); assert.ok(queue); if (op === 'GetQueueAttributes') { assert.deepEqual(p.AttributeNames,['All']); out = {Attributes:queue.attrs}; } else { assert.ok(p.Attributes.RedrivePolicy); Object.assign(queue.attrs,p.Attributes); out = {}; } }
      }
      res.writeHead(200, {'content-type':'application/x-amz-json-1.0'}).end(JSON.stringify(out));
    } catch (e) { res.writeHead(400).end(JSON.stringify({__type:'InvalidRequest'})); }
  });
  await new Promise(r => server.listen(0,'127.0.0.1',r)); return found = {server, url:`http://127.0.0.1:${server.address().port}`, requests, tables, queues, streams, errors, topics, subscriptions, secrets, parameters, pools, clients, domains, users};
}

