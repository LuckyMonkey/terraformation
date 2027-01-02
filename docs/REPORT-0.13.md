# Optimized state machine tasks

The runner supports DynamoDB getItem, putItem, updateItem and deleteItem against a statically named table in the plan. Local runs use the configured DynamoDB-compatible endpoint and the local SDK signing credentials. DynamoDB errors carry the `DynamoDB.` prefix for Retry and Catch. A task with a dynamic or unmapped table name is not mapped.

The request-response SQS sendMessage integration is supported for a static QueueUrl belonging to a queue in the plan. Parameters, including dynamic message content, are sent to the local SQS endpoint; the service response is available to ResultSelector and ResultPath. Local provisioning replaces the planned URL with the provisioned queue URL. Errors carry the `SQS.` prefix for Retry and Catch. Dynamic or unmapped queue URLs are not mapped. Callback tasks using waitForTaskToken are not supported.

SNS publish remains not mapped with its own reason: the plan has no topic adapter. No topic adapter was added.

In the corner-shop fixture, NightlyReport changes from not mapped to mapped by the DynamoDB work. Its Map now keeps the original input for the report key, and its sort key is a DynamoDB string attribute. The phase 3 report and machine golden change accordingly; the phase 1 and phase 2 goldens are unchanged. The SQS work changes no golden machines.

`node --test` (Node 22.23.2): 403 tests, 0 suites, 403 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
