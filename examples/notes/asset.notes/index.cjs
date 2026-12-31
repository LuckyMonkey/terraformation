exports.handler = event => {
  let data;
  if (event.routeKey === 'GET /') data = { message: process.env.GREETING };
  else if (event.routeKey === 'GET /notes/{id}') data = { id: event.pathParameters.id, text: 'A local note' };
  else data = { subject: event.requestContext.authorizer.jwt.claims.sub };
  return { statusCode: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': 'https://wrong.example' }, body: JSON.stringify(data) };
};
exports.hook = () => ({ Data: { Answer: 'Welcome to notes' } });
exports.unused = () => ({});
