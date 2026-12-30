# Terraformation 0.4 report

The WebSocket description now has a gateway workload. It accepts upgrades on a configured stage, invokes the request authorizer and `$connect`, chooses a route from `$request.body.<name>` or `$default`, and invokes `$disconnect` once after an accepted connection ends. Route replies are sent only for routes with a `$default` RouteResponse. Messages are serialized per connection. The gateway handles masked frames, fragmentation, ping/pong, close frames and UTF-8 validation, and rejects messages larger than 128 KiB. Connections have a ten-minute idle limit and a two-hour lifetime. The default open connection limit is 10,000, and queued input and socket output are bounded.

Each WebSocket API adds a Deployment and Service. Its API description is passed in `TFM_WEBSOCKET_API`; the gateway invokes Lambda runners at `http://{workload}:8080/invoke` (configurable with `TFM_WORKLOAD_URL`). The public WebSocket port is 8080. Port 8081 serves `POST`, `GET`, and `DELETE /@connections/<id>`, returning 410 for a gone connection. Every request must include `x-tfm-secret`; startup fails if `TFM_WEBSOCKET_SECRET` is empty. The Deployment references the Kubernetes Secret `<gateway-name>-auth`, key `secret`: an operator must provision it and provide that same value to clients of the management API. It is not placed in the plan. Function environment values referencing the original stage callback URL are rewritten to the management service URL. The public endpoint in the plan and deployment record remains the AWS-shaped routing description; an ingress still needs to route that hostname and stage to port 8080.

The corner-shop golden changes for the gateway, route responses and callback. The task-board **prod** phase-2 golden also changes because that fixture contains a WebSocket API: it needs the same workload, service, route-response descriptions and report change. No other golden was changed.

## Found in review

Reading the first version turned up seven faults, each now with a test in `test/gateway-hostile.test.mjs` that failed before the fix:
an address that is not a URL stopped the whole process; a message could choose `$connect` or `$disconnect`; `domainName` came
from the caller's Host header; policies with conditions or `NotAction` were read as if those parts were not there; empty fragments were
kept without limit; a client that ignored the close frame kept its socket; a client that left while `$connect` ran stayed listed until the
idle limit. Every event now also carries what the authorizer said about the caller, as AWS does.

Known differences that remain: `sourceIp` is the address of whatever stands in front of the gateway; a function that fails is not
reported to the client; an authorizer's identity source is not checked before it is called.

## Limits and deployment work left

This is a single-process, in-memory connection registry. Multiple replicas cannot share or route connection IDs, and a restart loses them. The plan runs one replica; distributed routing and durable state are not implemented. Management authentication is a shared header, not AWS SigV4: existing AWS SDK management clients need an adapter that supplies this header. The gateway and management service use plain HTTP internally; network isolation and TLS at ingress are deployment responsibilities. The plan references a secret but does not create or distribute it. WebSocket authorizers support request authorizers returning an IAM-style allow policy; unsupported authorization fails closed. Route selection supports the documented simple body path, not arbitrary API Gateway expressions or mapping templates. Binary client messages are closed with 1003. Route response selection supports `$default` only. This does not implement API Gateway quotas, custom domains, logging, metrics, or IAM semantics beyond the authorizer policy check. No real fridge deployment, external ingress, AWS SDK client, long-duration timeout, load test, or production-scale back-pressure test was performed.

## Verification

The first run below used Node 22. The reviewed version ran on Node 24.22.3 in a container without network: 46 tests, 46 pass. Tests use real sockets on `127.0.0.1`, including two clients and broadcast, rejection and unreachable authorizer, fragmented input, oversized input, invalid UTF-8, vanished and gone clients, and an actual Lambda runner over HTTP. The existing suite includes deterministic golden comparisons. The commands below are the actual commands and captured output:

```text
$ node --version
v22.23.2
$ nice -n 15 node --test > /tmp/tfm-phase4-final.log 2>&1; tail -12 /tmp/tfm-phase4-final.log
  duration_ms: 465.150305
  type: 'test'
  ...
1..39
# tests 39
# suites 0
# pass 39
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 14624.735242
$ git diff --check
```
