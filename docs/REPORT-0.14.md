# Optimized SNS publish tasks

The request-response `arn:aws:states:::sns:publish` task can publish to a statically identified SNS topic in the assembly. Local runs use the configured SNS endpoint, substituting an explicitly configured or locally provisioned topic ARN. Parameters and message attributes are sent to SNS; non-string Message data is serialized as JSON text. The returned MessageId and FIFO SequenceNumber are available to result processing. Service errors use `SNS.<code>` for Retry and Catch.

A dynamic or unknown TopicArn is not mapped, with a reason. Callback tasks using `waitForTaskToken` remain unsupported. Plans deploy a topic service for standard topics with supported subscriptions and include its endpoint in referring machine descriptions. Local runs can also provision topics on a local stand-in. The local SNS endpoint also delivers to supported Lambda and SQS subscriptions; local provisioning supports SQS subscriptions on a stand-in.

No golden machines changed. Earlier golden files are unchanged.

`node --test` (Node 22.23.2): 406 tests, 0 suites, 406 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
