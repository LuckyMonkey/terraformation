# Optimized DynamoDB state machine tasks

The runner supports getItem, putItem, updateItem and deleteItem against a statically named table in the plan. Local runs use the configured DynamoDB-compatible endpoint and the local SDK signing credentials. DynamoDB errors carry the `DynamoDB.` prefix for Retry and Catch. A task with a dynamic or unmapped table name is not mapped.

In the corner-shop fixture, NightlyReport changes from not mapped to mapped. Its Map now keeps the original input for the report key, and its sort key is a DynamoDB string attribute. The phase 3 report and machine golden change accordingly; the phase 1 and phase 2 goldens are unchanged.

`node --test` (Node 22.23.2): 401 tests, 401 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
