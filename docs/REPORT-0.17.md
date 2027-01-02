# State machine runner deployment

Each mapped state machine receives a stable, dedicated `sfn-` workload and port 8080 Service. The deployment carries its machine description in `TFM_MACHINES_JSON`; the runner also retains its existing `TFM_MACHINES` file option. `GET /healthz` answers health checks, and `POST /executions` runs the supplied input to completion. Lambda tasks use workload addresses. DynamoDB, SQS and SNS tasks use their service-specific mapped endpoints and credentials from the workload's `-auth` Secret. A served topic's endpoint is passed through to its machine workload.

The HTTP API has no authentication; restrict access to trusted clients. It is not the Step Functions SDK protocol and does not implement an EventBridge target adapter. EventBridge rules and functions using that SDK start machines in local runs only; the machine row reports that limitation. Service tasks need a non-AWS endpoint mapping or a deployed topic service and a supplied credential Secret. The runner rejects AWS endpoints. Unmapped machines have no workload.

Golden changes are limited to `golden-phase3/corner-shop/REPORT.md`, `golden-phase3/corner-shop/main.tf`, and the six new workload files:

- `golden-phase3/corner-shop/workloads/sfn-nightly-report-7186caa9.deploy.json`
- `golden-phase3/corner-shop/workloads/sfn-nightly-report-7186caa9.svc.json`
- `golden-phase3/corner-shop/workloads/sfn-order-flow-531ad456.deploy.json`
- `golden-phase3/corner-shop/workloads/sfn-order-flow-531ad456.svc.json`
- `golden-phase3/corner-shop/workloads/sfn-shelf-summary-5366e157.deploy.json`
- `golden-phase3/corner-shop/workloads/sfn-shelf-summary-5366e157.svc.json`

`node --test` (Node 22.23.2): 423 tests, 0 suites, 423 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
