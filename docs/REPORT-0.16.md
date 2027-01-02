# SNS topic service deployment

Plans create one topic service workload for standard topics with at least one supported subscription. Its Deployment and Service are written by the normal workload writer, with the topic descriptions in `TFM_TOPICS_JSON`, the SQS endpoint, region, and credential Secret references. Lambda environments that refer to served topics and machine descriptions with SNS publish tasks receive the service endpoint unless an explicit SNS endpoint is already present. Local runs retain their own endpoint selection.

Served topics and subscriptions are mapped in the report; unsupported subscriptions retain their reasons, and partly served topics identify what is not served. Topic policies are not enforced. FIFO topics, unsupported protocols and body filters remain unavailable. The Secret must be supplied to the deployment, and the standalone runner still restricts endpoint destinations to loopback by default.

No golden files were changed.

`node --test` (Node 22.23.2): 421 tests, 0 suites, 421 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
