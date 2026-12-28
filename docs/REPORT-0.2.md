# Terraformation 0.2 report

Phase 2 adds adapter descriptions to the CLI plan. The output is a contract for adapters, not a running deployment or evidence that those adapters implement every feature. No AWS calls or credentials were used.

| Fixture | Before mapped / folded / not mapped | After mapped / folded / not mapped |
|---|---:|---:|
| dev | 9 / 26 / 6 | 12 / 29 / 0 |
| prod | 35 / 185 / 59 | 42 / 228 / 9 |

The per-resource classifications are in the generated `REPORT.md`. ECS names now include `db-migrate` and `invocation-test-task`; `EntryPoint` becomes Kubernetes `command` and `Command` becomes `args`. The report notes when the image entrypoint is used.

`adapters.json` describes SQS queues and redrive, DynamoDB tables, and S3 notifications. For example, the dev queue has `"visibilityTimeout": 30`, `"messageRetentionPeriod": 1209600` and `"fifo": false`; its companion queue has `"maxReceiveCount": 5`. Its notification has `"events": ["s3:ObjectCreated:*"]` and `"target": "sqs"`. Table descriptions include key and attribute schemas, indexes, TTL, stream, and billing mode. Neither fixture contains a DynamoDB table, so those fields have not been verified against a fixture. Auto-delete is reported as a development no-op.

`router.json` describes APIs, routes, authorizers, stages, sites, policies and functions. The prod HTTP route contains `"routeKey": "ANY /sign-in", "workload": "sign-in"`; JWT routes include an issuer, audience and JWKS URL. The WebSocket API describes the four fixture route keys and an `@connections` callback URL. The site has `"defaultRootObject": "index.html"` and its S3 origin references `"storage": "frontend-website-bucket"`. CloudFront function source is retained in `functions/`, with paths in `router.json`. `stacks.json` contains physical resource identifiers and attributes; endpoint mappings rewrite URL prefixes.

Prod's nine unmapped resources are three application/network custom hooks, one CloudFormation custom hook, one state machine, and four Bedrock AgentCore resources. Hooks and state machines require phase 3 runtimes; Bedrock AgentCore has no platform mapping. The dev fixture has no remaining resources classified as unmapped.

## Limitations

The WebSocket entry is a gateway description, not a deployable gateway container. CloudFront function code and policies are preserved, but their execution semantics have not been implemented or tested here. Queue policies are classified as folded without enforcing AWS IAM semantics. Cognito issuer rewriting requires a suitable `--endpoint` mapping for the Keyclognito origin. The generated deployment record necessarily retains CloudFormation type names containing `AWS::`; it also can contain `Ref` as part of a generated physical name, so a literal ban on those strings in *all* files is incompatible with the current record format. The tests scan for unresolved intrinsic syntax and tokens, not those legitimate record strings. The fixture tests do not exercise FIFO queues, DynamoDB tables, Lambda notifications, or endpoint rewriting for the newly added attributes. There has been no end-to-end fridge deployment.

## Verification

The exact captured output of `nice -n 10 npm test` follows (Node v22.23.2; package targets Node 24):

```text

> terraformation@0.0.0 test
> node --test

TAP version 13
# Subtest: phase 2 dev CLI output matches golden and is deterministic
ok 1 - phase 2 dev CLI output matches golden and is deterministic
  ---
  duration_ms: 400.10372
  type: 'test'
  ...
# Subtest: phase 2 prod CLI output matches golden and is deterministic
ok 2 - phase 2 prod CLI output matches golden and is deterministic
  ---
  duration_ms: 612.617754
  type: 'test'
  ...
# Subtest: deployment record for the dev fixture is complete and deterministic
ok 3 - deployment record for the dev fixture is complete and deterministic
  ---
  duration_ms: 86.561169
  type: 'test'
  ...
# Subtest: deployment record for the prod fixture is complete and deterministic
ok 4 - deployment record for the prod fixture is complete and deterministic
  ---
  duration_ms: 141.509595
  type: 'test'
  ...
# Subtest: a given client id flows into outputs that reference the client
ok 5 - a given client id flows into outputs that reference the client
  ---
  duration_ms: 16.404205
  type: 'test'
  ...
# Subtest: an endpoint mapping rewrites outputs that point at the mapped AWS URL, and only those
ok 6 - an endpoint mapping rewrites outputs that point at the mapped AWS URL, and only those
  ---
  duration_ms: 32.114716
  type: 'test'
  ...
# Subtest: prod assembly has 279 resources and a deterministic phase 1 plan
ok 7 - prod assembly has 279 resources and a deterministic phase 1 plan
  ---
  duration_ms: 97.218352
  type: 'test'
  ...
# Subtest: resolver handles intrinsic functions and reports context
ok 8 - resolver handles intrinsic functions and reports context
  ---
  duration_ms: 20.940242
  type: 'test'
  ...
# Subtest: resolver handles conditions, substitution, pseudo values, and cross-stack exports
ok 9 - resolver handles conditions, substitution, pseudo values, and cross-stack exports
  ---
  duration_ms: 2.755965
  type: 'test'
  ...
# Subtest: both fixtures match their goldens and remain deterministic
ok 10 - both fixtures match their goldens and remain deterministic
  ---
  duration_ms: 331.47391
  type: 'test'
  ...
# Subtest: generated names are DNS-1123 labels and unique
ok 11 - generated names are DNS-1123 labels and unique
  ---
  duration_ms: 11.944022
  type: 'test'
  ...
# Subtest: output has no unresolved CloudFormation values and RDS uses a generated Secret
ok 12 - output has no unresolved CloudFormation values and RDS uses a generated Secret
  ---
  duration_ms: 69.921516
  type: 'test'
  ...
# Subtest: lambda runner invokes a fixture handler over HTTP
ok 13 - lambda runner invokes a fixture handler over HTTP
  ---
  duration_ms: 238.551258
  type: 'test'
  ...
1..13
# tests 13
# suites 0
# pass 13
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1198.224992

```
