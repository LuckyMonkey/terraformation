// Fixture: a plain custom-resource function. It reports to the ResponseURL it is given, as CloudFormation expects.
export const handler = async event => {
  await fetch(event.ResponseURL, { method: 'PUT', body: JSON.stringify({ Status: event.ResourceProperties.Fail ? 'FAILED' : 'SUCCESS', Reason: 'fixture', PhysicalResourceId: 'warm-1', StackId: event.StackId, RequestId: event.RequestId, LogicalResourceId: event.LogicalResourceId, Data: { Warmed: event.ResourceProperties.TableName } }) });
};
