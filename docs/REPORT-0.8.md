# Terraformation 0.8, part A: local provisioning

With `provision: true` and a configured `AWS_ENDPOINT_URL`, `run` creates DynamoDB tables, SQS queues and S3 buckets before invoking hooks. It waits for tables to become active and checks existing tables and queues against the requested supported configuration. Queues are created before their redrive policies are set, including FIFO queues. The JSON result reports created, existing and unavailable resources and that resources are retained on exit; table output lists created and existing resources. Nothing is deleted on shutdown.

Table names and returned ARNs and stream ARNs, queue URLs and returned ARNs and names, and bucket names and ARNs are available to function environments and hook inputs. Provisioning uses a small signed client with fixed dummy credentials, a ten-second timeout and no redirects. The endpoint guard refuses AWS hosts and endpoints outside loopback or the explicit allowlist. Provisioning does not use AWS credential environment variables or credential files.

## Verification

On Node v22.23.2, after the final code changes, three consecutive complete runs of `TMPDIR="$PWD/.test-tmp" node --test` produced:

| Run | Tests | Passed | Failed | Duration (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 72 | 72 | 0 | 20048.54743 |
| 2 | 72 | 72 | 0 | 22259.008558 |
| 3 | 72 | 72 | 0 | 13716.343429 |

The tests include an in-memory loopback stand-in that checks request targets, shapes and signatures, plus repeat provisioning, a changed key schema, FIFO and redrive ordering, function references, redirect refusal and credential decoys. Existing golden tests passed untouched. In review the suite ran in containers without a network on Node 24 and Node 22, three times each: 72 passed, 0 failed.

The review also ran `fixtures/corner-shop` twice and `fixtures/task-board/dev` once against moto. Tables, a FIFO queue with its dead-letter queue and buckets were created, and the second run recognised all of them. corner-shop stops after that because the fixture has no function code. Two faults came up and were fixed: `AWS::DynamoDB::GlobalTable` (CDK `TableV2`) is now created as one local table, with replicas and capacity settings listed as unavailable, and a queue's default message size is no longer compared, because stand-ins differ.

## Limits

SNS, Secrets Manager and SSM provisioning are not implemented. DynamoDB TTL and S3 bucket properties beyond the bucket name are not configured and are reported as unavailable. The bucket check establishes existence only; it does not compare bucket configuration. DynamoDB and SQS configuration beyond the properties implemented by the provisioner is not reconciled. No resources are removed after failure or shutdown. Functions can still access the network; the runner is not a security sandbox for untrusted code.

## Part B: triggers and orders

With `provision: true`, the runner starts supported SQS and DynamoDB Streams mappings after the listeners and hooks are ready. SQS batches carry the message and attribute fields, support `ReportBatchItemFailures`, and leave failed messages to the queue's visibility and redrive policy. FIFO messages following a failure in the same group are not deleted. Stream workers discover shards, retain shard order and retry failed batches; an unset or unlimited retry count is capped at five and reported as unavailable. Dropped batches are identified on stderr without their contents. Each mapping processes one batch at a time. Disabled mappings do not run; filters are reported and prevent the mapping from starting. Other unsupported mapping properties are reported under unavailable.

Polling errors back off and retry. Shutdown cancels idle polling and waits for an active invocation and its acknowledgement before stopping function processes. The shared loopback stand-in models queue visibility, redrive and stream shards. `examples/orders` includes a synthesized assembly, signed `fetch` clients, an HTTP handler and a queue processor; its README contains moto and runner commands.

After the final implementation and test changes, on Node v22.23.2, three consecutive complete runs of `TMPDIR="$PWD/.test-tmp" node --test` produced:

| Run | Tests | Passed | Failed | Duration (ms) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 78 | 78 | 0 | 14899.528527 |
| 2 | 78 | 78 | 0 | 15161.400283 |
| 3 | 78 | 78 | 0 | 14152.547337 |

These runs include the unchanged golden tests and tests for partial failures, FIFO redrive, stream retries and shard order, service errors, filters, a SIGTERM during an invocation, and the orders API through its queue.

### Review

The review ran the orders example against moto: 25 orders in a row, all done; a second run used the existing table and queue. With a stream on the table, the function received all 25 inserts and 25 changes. Two faults were fixed, each with a test: a failure list naming a message that is not in the batch now keeps the whole batch, as on AWS, where it used to delete it; and a stream whose place was trimmed goes on from its oldest record. A warning with more than ten requests in flight is gone. After that the suite passed in containers without a network on Node 24 and Node 22, three times each: 80 passed, 0 failed.

SNS, Secrets Manager and SSM remain unavailable. Mapping filters, batching windows, destinations, other sources, and stream partial-batch responses are not implemented. Unsupported mapping properties are reported; a mapping with a filter does not start. The runner does not configure other queue or stream features beyond those described above. The orders example is deliberately small: its table write and queue send are separate operations and are not transactional.
