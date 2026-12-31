# Terraformation 0.5 report

The WebSocket management API accepts AWS Signature Version 4 for `execute-api`, or the existing `x-tfm-secret` header. It checks the request body, signed headers, date, region and scope; it refuses session tokens, query signatures, duplicate headers and stale requests. The 128 KiB body limit is enforced before hashing. It serves both `/@connections/<id>` and `/<stage>/%40connections/<id>` and returns AWS-shaped JSON errors for forbidden, gone and oversized requests. Request authorizer identity sources must be present before the authorizer is invoked. A failed message invocation sends an internal-error message containing the connection and request IDs.

Each gateway Deployment references the Kubernetes Secret `<gateway-name>-auth`: `secret` is the legacy header value; `access-key-id` and `secret-access-key` are the SigV4 pair. Provision all three keys in that Secret. The gateway region comes from the stack environment (or `us-east-1` when absent). Functions whose environment contains a stage callback URL receive references to the same access key and secret and, if absent, `AWS_REGION`; their callback URL is rewritten to the management service. If either credential name already exists, or a function refers to multiple gateway secrets, the report flags a conflict and leaves that function's environment unchanged. Other functions receive no management credentials. Secret values are not written into the plan.

This is still a single-process, in-memory connection registry, with plain internal HTTP. Operators must provide network isolation, TLS at ingress, and the Kubernetes Secret. Distributed connections, query-string signatures, temporary session credentials, arbitrary authorizer identity expressions, and full API Gateway IAM semantics are not implemented. No external deployment, actual AWS SDK integration, load test, or Node 24 run was performed here. The test signer is separate from the gateway verifier. The suite checks the published SHA-256 empty payload value, but does not include a complete published AWS SigV4 test vector: no full vector was available here whose values could be confirmed without network access. The signing tests use their own independently constructed requests.

## Verification

The following commands were run in this workspace. The available Node is version 22, so Node 24 compatibility remains unverified. Tests use real loopback sockets; no external network was used.

```text
$ node --version
v22.23.2
$ nice -n 15 node --test > /tmp/tfm05-verified.log 2>&1
$ tail -12 /tmp/tfm05-verified.log
  duration_ms: 234.781662
  type: 'test'
  ...
1..52
# tests 52
# suites 0
# pass 52
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 9991.444679
$ git diff --check
```

## Added in review (30 December 2026)

- The real `@aws-sdk/client-apigatewaymanagementapi` was run against the gateway on Node 24: sending, asking about and closing a connection work, a wrong secret and a session token get `ForbiddenException`, a closed connection gets `GoneException`.
- That run found one fault: an id with an escaped slash was not found. The path is now split before it is decoded, and a test holds it.
- The suite is 53 tests and passes on Node 24.
