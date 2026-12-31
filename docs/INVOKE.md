# Local Lambda invocation

When a function's policy, environment or bundled code signals Lambda use, the run offers a signed loopback Lambda Invoke endpoint as `AWS_ENDPOINT_URL_LAMBDA` and lists its address as `Lambda`. Function names and partial or full ARNs work, with the `$LATEST` qualifier. RequestResponse, Event and DryRun are supported. Event calls run asynchronously and failures are reported once on stderr, without retries. Function errors return an error type and message without a stack.

Other Lambda operations and published versions or aliases are unavailable. This endpoint runs the app's local functions, does not enforce IAM permissions, and does not provide AWS's asynchronous retry or destination behavior. With `--watch`, the listed address stays the same.

Provisioned SQS and DynamoDB Streams mappings support event source filters. SQS JSON bodies are parsed for object body patterns; messages that do not match are deleted, as on AWS, and so are those whose body is not JSON when the filter asks for it. Streams skip unmatched records and advance their position. Invalid patterns leave the mapping unavailable.
