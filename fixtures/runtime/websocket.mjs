export async function handler(event) {
  if (event.type === 'REQUEST') return { principalId: 'fixture', policyDocument: { Statement: [{ Effect: 'Allow', Action: 'execute-api:Invoke', Resource: event.methodArn }] } };
  return { statusCode: 200, body: JSON.stringify({ route: event.requestContext.routeKey, body: event.body }) };
}
