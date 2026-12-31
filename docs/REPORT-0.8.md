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

SQS and DynamoDB stream event source polling, SNS, Secrets Manager and SSM provisioning, and the orders example are not implemented in part A. DynamoDB TTL and S3 bucket properties beyond the bucket name are not configured and are reported as unavailable. The bucket check establishes existence only; it does not compare bucket configuration. DynamoDB and SQS configuration beyond the properties implemented by the provisioner is not reconciled. No resources are removed after failure or shutdown. Functions can still access the network; the runner is not a security sandbox for untrusted code.
