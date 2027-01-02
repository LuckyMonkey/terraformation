# Terraformation

Terraformation reads what AWS CDK synthesizes (CloudFormation templates in a cloud assembly) and writes Terraform for
a small self-hosted platform instead of AWS. The app's CDK code does not change: it keeps describing AWS, and
Terraformation adapts each AWS concept to the platform's own pieces.

It is the infrastructure member of a family of adaptors that share one rule: *adapt an AWS concept to the platform
cleanly, while the app stays agnostic*.
- [Keyclognito](https://github.com/LuckyMonkey/keyclognito) adapts Cognito to Keycloak.
- Terraformation adapts CloudFormation to the platform's Terraform.

## Why

CDK apps are written once and deployed to AWS through CloudFormation. Running the same app on your own hardware usually
means rewriting its infrastructure by hand, and the two copies drift apart. Terraformation keeps the CDK app as the
single source and treats CloudFormation as an input format.

## How it works

```
cdk synth ──▶ cdk.out/ (manifest.json + *.template.json)
                   │
            terraformation plan cdk.out --target fridge
                   │
                   ├─▶ out/<deployment>/main.tf        Terraform root for the platform
                   ├─▶ out/<deployment>/workloads/*.json  one spec per workload
                   ├─▶ out/<deployment>/adapters.json, router.json, hooks.json, machines.json, stacks.json
                   ├─▶ out/<deployment>/topics.json     topic descriptions when topics are present
                   └─▶ out/<deployment>/REPORT.md      every resource, and what became of it
```

1. **Read** the cloud assembly: `manifest.json`, every stack's template, and their dependency order.
2. **Resolve** CloudFormation's intrinsic functions offline: `Ref`, `Fn::GetAtt`, `Fn::Sub`, `Fn::Join`,
   `Fn::Select`, `Fn::Split`, `Fn::If`, `Fn::ImportValue` across stacks through `Outputs`/`Export`, `Conditions`, and
   `Parameters` with defaults. A value that only exists in AWS (an ARN, an account id) becomes a stable placeholder
   that the target replaces with its own name.
3. **Build a graph** of resources and their references.
4. **Map** each resource through the target's adaptor table into exactly one outcome:
   - **mapped**: becomes a platform resource;
   - **folded**: absorbed into another, such as a Lambda's IAM role, log group and invoke permissions folding into
     its workload;
   - **not mapped**: listed in the report with the reason.

   Nothing is dropped silently.
5. **Write** a Terraform root plus `REPORT.md`. The output is deterministic: the same assembly gives byte-identical
   files.

No AWS calls, no credentials, no network. Node 24, no dependencies.

## The fridge target

The first target is the fridge platform: Kubernetes (K3s) behind a Caddy router, a Terraform provider with an app
module that takes a Deployment and a Service, Keycloak for identity, and plain containers for state.

| AWS concept | On the platform | Phase |
|---|---|---|
| `AWS::Lambda::Function` (Node) | a workload running the function's bundled asset in a Node 24 container, with a small Lambda-style invoke loop | 1 |
| `AWS::ECS::TaskDefinition` / `Cluster` | a workload per container definition | 1 |
| `AWS::RDS::DBInstance` (Postgres) | a Postgres 16 workload with a persistent data volume | 1 |
| `AWS::SecretsManager::Secret` (+ attachment) | a generated Kubernetes secret, never written into Terraform | 1 |
| `AWS::Cognito::UserPool`, `UserPoolClient`, `UserPoolDomain` | Keyclognito configuration (issuer, client, redirect URIs, providers) | 1 |
| `AWS::S3::Bucket` (+ policy) | a storage volume behind an S3-compatible adapter | 1 |
| `AWS::IAM::Role` / `Policy`, `AWS::Logs::LogGroup`, `AWS::Lambda::Permission`, `AWS::CDK::Metadata` | folded into the workload they serve; IAM becomes an allow-list in the report | 1 |
| `AWS::EC2::*` (VPC, subnets, routes, gateways, endpoints, security groups) | folded: the platform has its own network; security-group rules are reported as allowed connections | 1 |
| `AWS::ApiGatewayV2::*` HTTP API (routes, integrations, JWT authorizers) | router routes to workloads; JWT checks against Keyclognito's JWKS | 2 |
| `AWS::ApiGatewayV2::*` WebSocket API | a WebSocket gateway workload and a SigV4 or secret-protected management API | 5 |
| `AWS::CloudFront::*` (distribution, functions, key-value store, policies) | experimental local static sites; see [local site limitations](docs/SITES.md) | 2 |
| `AWS::SQS::Queue` (+ policy, redrive) | a queue on the platform's Redis-compatible adapter | 2 |
| `AWS::SNS::Topic`, `Subscription`, inline subscriptions and `TopicPolicy` | standard topics with supported Lambda or SQS subscriptions use a topic service workload; unsupported subscriptions and unenforced policies are reported | — |
| `AWS::DynamoDB::Table` / `GlobalTable` | a DynamoDB-compatible adapter table description | 2 |
| `Custom::S3BucketNotifications` / `Custom::S3AutoDeleteObjects` | storage notifications / development no-op | 2 |
| `AWS::StepFunctions::StateMachine` | one runner workload per mapped machine, with `POST /executions` and `GET /healthz`; unsupported definitions are not mapped, with what is missing | 3 |
| `Custom::*` and `AWS::CloudFormation::CustomResource` | a deploy-time hook (`hooks.json`, run once by `runtime/hook-runner.mjs`) when the function that does its work is a mapped workload; otherwise not mapped | 3 |
| CDK provider-framework functions and their waiter state machine | folded into the hook they serve | 3 |
| `AWS::BedrockAgentCore::*` and other AWS-only services | not mapped (reported) | — |

## Seeing what a plan would configure

```
terraformation apply cdk.out --dry-run
```

prints, for every mapped resource, the stand-in it lands on, the plan files that carry it and the exact configuration
that stand-in would be given, then the resources that are not mapped and why. It writes nothing and contacts nothing.
`apply` without `--dry-run` refuses: nothing applies a plan yet.

## Fixtures

`fixtures/task-board/{dev,prod}` are the cloud assemblies of the public
[aws-studio-starter-projects](https://github.com/drmatt13/aws-studio-starter-projects) Task Board starter, synthesized
offline with a placeholder account `111111111111`: 13 production stacks, 279 resources, 50 resource types. Golden
tests run against them.

`fixtures/corner-shop` is a small hand-written assembly (3 stacks, 49 resources) for what the Task Board lacks:
DynamoDB tables (keys, indexes, TTL, stream, a GlobalTable), FIFO queues, a WebSocket API with a request authorizer,
a bucket notification that calls a function, hooks of both kinds, and state machines the runner can and cannot run.
`fixtures/runtime` holds the small handlers the runner tests call.

## Status

Phase 5 (AWS-signed WebSocket management requests and their limits) is described in `docs/REPORT-0.5.md`. Phase 4 is described in `docs/REPORT-0.4.md`. Phase 3 (hooks, state machines,
`apply --dry-run`) is covered in `docs/REPORT-0.3.md`; `docs/REPORT-0.2.md` covers adapter descriptions.

## Experimental local run

`terraformation run fixtures/local` starts the local fixture on loopback and prints a table. Add `--json` for a
single JSON line. Stop it with Ctrl-C or SIGTERM. With `--watch`, a change of the
assembly (say, from `cdk watch` or a new `cdk synth`) starts a second run beside the first, and the same addresses lead to
it once it works; if it does not start, the old one goes on. See `docs/WATCH.md`. `--config file.json` accepts a JSON object such as
`{"AWS_ENDPOINT_URL":"http://127.0.0.1:4566","ports":{"local-api":8080}}`; omitted ports are chosen by the OS.
The endpoint is passed to functions; the local run also provides selected service endpoints described below. Service-use reports
identify their environment, IAM policy, and SDK bundle signals; they are heuristic. Function code and dependencies
must already be present in `asset.<hash>` folders. Assets are checked and copied for each run; supported Node versions
restrict child filesystem reads to those copies. This is not a security boundary for untrusted code. This command is experimental:
see [the 0.7 report](docs/REPORT-0.7.md) for the verified behavior and important gaps before using it. A small signed-in app is in [examples/notes](examples/notes/README.md).

With `"provision": true` and `AWS_ENDPOINT_URL` in the `--config` file, `run` first creates the app's tables, queues, buckets,
topics, secrets, parameters and Cognito user pools, clients and domains on a local AWS stand-in such as moto, then lets queue messages and table changes start its
functions. It refuses AWS addresses and never reads your AWS credentials. [`examples/orders`](examples/orders/README.md) is a small app to try;
[REPORT-0.8](docs/REPORT-0.8.md) and [REPORT-0.10](docs/REPORT-0.10.md) list what is covered and what is not.

A bigger app can also need parts Terraformation does not run, such as a database. Run those yourself and
name them in the `--config` file; the first run lists everything it is missing in one error:

| Setting | What it does |
|---|---|
| `values` | the address or name of a part you run: `{"Stack/Database.Endpoint.Address": "127.0.0.1", "Stack/UserPool": "local_pool"}` |
| `hooksDone` | custom resources you did by hand, with the attributes they would have answered: `{"Stack/Hook": {"Answer": "x"}}`. Their functions are not called |
| `environment` | variables to change for every function (`"*"`) or one (`"Stack/Function"`); `null` removes one |
| `sdk` | a `node_modules` folder that holds `@aws-sdk`. AWS's Node runtimes come with it, so CDK leaves it out of the bundles |
| `schedules` | `false` turns EventBridge off: no rule or schedule starts anything. Otherwise they run as on AWS, by the real clock |
| `issuers` | where a token issuer runs locally. Both the route check and a function's own `fetch` for its keys go there; provisioned pools are configured automatically |
| `users` | confirmed users to seed in a pool, for example `{"Stack/UserPool": [{"email": "user@example.test", "password": "example-password", "attributes": {}}]}`. Existing users are left alone |

Sign-up and sign-in triggers of a user pool are called: see [`docs/POOL-TRIGGERS.md`](docs/POOL-TRIGGERS.md). [`examples/task-board`](examples/task-board/README.md) uses these settings to run a 13-stack production app without AWS.

Task and machine TimeoutSeconds are enforced locally; a Task timeout can be caught as States.Timeout. HeartbeatSeconds is accepted for synchronous Lambda tasks but does not start a heartbeat timer: plain Lambda calls cannot send heartbeats. Cancellation stops local state transitions and aborts the HTTP request, but cannot stop a Lambda invocation already running.

The corner-shop fixture includes a shelf summary machine that runs inline Map, Parallel, ResultSelector, States.Format and States.MathAdd locally; see [REPORT-0.12](docs/REPORT-0.12.md).

Mapped Step Functions state machines also run locally. Optimized SNS publish tasks use a static topic in the assembly; dynamic or unknown topics and waitForTaskToken are not supported. SNS errors use the `SNS.` prefix for Retry and Catch, and non-string Message data is sent as JSON text. Without a configured `AWS_ENDPOINT_URL` or `AWS_ENDPOINT_URL_SNS`, the local SNS endpoint handles topics and sends notifications to local functions and queues. Functions receive its address in `AWS_ENDPOINT_URL_SNS`. Queue delivery needs a queue URL supplied under `values` (or provisioned by a stand-in). Attribute filters and raw SQS delivery are supported; FIFO topics, message-body filters and other subscription protocols are listed as unavailable. Failed deliveries are attempted four times and reported without the message. Optimized DynamoDB tasks use the configured `AWS_ENDPOINT_URL` and require a statically named mapped table; service errors use the `DynamoDB.` prefix for Retry and Catch. The runner limits JSON input and each intermediate result to 256 KiB, nested Map and Parallel graphs to 32 levels, history to 25,000 state entries, and transitions to 1,000 by default. Data that exceeds the size limit fails with States.DataLimitExceeded; nesting and history limits fail with States.Runtime. Inline Map runs at most 40 items concurrently, including when MaxConcurrency is 0 or greater than 40. On a branch failure the runner stops sibling state transitions and cancels outstanding HTTP requests; a Lambda invocation already running may continue. Functions use the SDK's service-specific `AWS_ENDPOINT_URL_SFN`
setting to reach the loopback JSON endpoint; other services keep their configured endpoint. Executions and their limited
state-entry history last only for the run. See [REPORT-0.11](docs/REPORT-0.11.md)
for the supported calls and limits.

EventBridge runs locally too: rules and schedules start functions, state machines and provisioned queues, by the clock or by
events that functions send with `PutEvents`. See [SCHEDULES](docs/SCHEDULES.md). Functions can call each
other, and the filters of queue and stream mappings work: [INVOKE](docs/INVOKE.md).

Local distribution support is experimental and incomplete; see [SITES](docs/SITES.md).

### Deploying the topic service

`runtime/topic-service.mjs` runs supported standard topics. A plan with supported subscriptions creates one topic service workload, includes its description in `TFM_TOPICS_JSON`, and sets `AWS_ENDPOINT_URL_SNS` on referring Lambda workloads and machine descriptions unless an explicit value exists. The plan uses the configured SQS endpoint mapping and references a Secret named `<workload>-auth` with `access-key-id` and `secret-access-key` keys; supply that Secret with credentials accepted by the service and SQS adapter. For standalone use with Node 22 or 24 and the repository's `runtime` and `src` directories available, set `TFM_TOPICS_JSON`, mount the plan file at `/tfm/topics.json`, or set `TFM_TOPICS` to its path. `TFM_TOPICS_JSON` takes precedence. An explicit function SNS endpoint is preserved in local runs, and the standalone state-machine runner uses its SNS-specific endpoint before `AWS_ENDPOINT_URL`. The standalone runner accepts explicitly configured non-AWS endpoint hosts. FIFO topics and subscriptions marked with a reason in the plan are not served. Topic policies are not enforced.

Set `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_REGION`, or mount a JSON file containing `accessKeyId`, `secretAccessKey`, and `region` and set `TFM_TOPIC_CREDENTIALS_FILE` to its path. The same credentials sign SQS requests. Set `AWS_ENDPOINT_URL_SQS` (or `AWS_ENDPOINT_URL`) to the SQS-compatible service; queue URLs are formed from this endpoint and the account and queue name in the subscription ARN. Set `TFM_WORKLOAD_URL` to the Lambda invocation URL template, defaulting to `http://{workload}:8080/invoke`. `PORT` defaults to 8080. `/healthz` reports readiness without authentication.

Accepted messages and pending deliveries live **only in memory** and are lost on restart. The service accepts at most 1,000 pending subscription deliveries by default; set `TFM_TOPIC_MAX_PENDING` to change the limit. Requests that would exceed it receive `Throttled`. Failed deliveries are attempted four times with growing delays. On SIGTERM the service stops accepting requests and drains deliveries for up to 30 seconds; `TFM_TOPIC_SHUTDOWN_MS` changes that limit. Deliveries still running at the deadline are abandoned. No message contents or credentials are included in delivery failure logs.

Mapped state machines have `sfn-` workloads that accept signed Step Functions JSON requests. Plans give functions that refer to mapped machine ARNs an `AWS_ENDPOINT_URL_SFN` unless they already set one. All such functions use the first machine workload, which serves all mapped machines, so a function can start several machines through one SDK endpoint. The workload and callers use its `<workload>-auth` Secret, with `access-key-id` and `secret-access-key` keys; supply this Secret. Existing function credentials are preserved and must match it. The SDK supports StartExecution, DescribeExecution, StopExecution and express StartSyncExecution; see [REPORT-0.18](docs/REPORT-0.18.md) for limits. Scheduled EventBridge rules and Scheduler schedules can start mapped machines in deployment; pattern-based delivery remains local. See [REPORT-0.19](docs/REPORT-0.19.md). The legacy POST `/executions` endpoint waits for a result and has no authentication; restrict it to trusted callers. Lambda tasks call workload services; DynamoDB, SQS and SNS tasks need non-AWS endpoint mappings (`--endpoint`) or the planned topic service. AWS endpoints are rejected by the runner.
