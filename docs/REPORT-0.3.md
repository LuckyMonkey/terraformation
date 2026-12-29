# Terraformation 0.3 report

Phase 3 is what the README's table set aside for it (state machines, deploy-time hooks), plus the gaps the 0.2
report listed (no DynamoDB table in any fixture, FIFO queues and Lambda notifications never exercised) and a way to
see what a plan would configure without configuring anything. No AWS calls or credentials were used, and nothing was
deployed: every number below is about plans, not about a running platform.

| Fixture | 0.2 mapped / folded / not mapped | 0.3 mapped / folded / not mapped |
|---|---:|---:|
| task-board dev | 12 / 29 / 0 | 12 / 29 / 0 |
| task-board prod | 42 / 228 / 9 | 44 / 230 / 5 |
| corner-shop (new) | — | 22 / 23 / 4 |

## What moved in prod, and why

| Resource | 0.2 | 0.3 | Why |
|---|---|---|---|
| `Custom::DatabaseLogin` | not mapped | mapped | its work is done by `framework-database-login-handler`, a mapped workload; the hook is in `hooks.json` |
| `Custom::FrontendRouting` | not mapped | mapped | its work is done by `frontend-routing-handler`; one of its two entries comes from Bedrock AgentCore and is listed as `unbacked` |
| `Custom::VpcRestrictDefaultSG` | not mapped | folded | it empties the VPC's default security group; the platform has no VPC, so there is nothing to do |
| provider waiter `AWS::StepFunctions::StateMachine` | not mapped | folded | it is part of CDK's provider framework, like the framework functions 0.2 already folded; it shares the fate of the hook it waits for |

Five stay not mapped, and no honest mapping exists for them today: the four `AWS::BedrockAgentCore::*` resources
(the platform has no stand-in for that service) and the `AWS::CloudFormation::CustomResource` that records the
AgentCore runtime's metadata (every input it has comes from that runtime). The waiter machine above is folded into
that same custom resource, so it is not run either; folding says where it belongs, not that it works.

## Hooks

A custom resource is mapped only when the function that does its work is a mapped workload:

- `provider-framework`: the ServiceToken is CDK's provider framework, whose environment names the real handler
  (`USER_ON_EVENT_FUNCTION_ARN`, and `USER_IS_COMPLETE_FUNCTION_ARN` when the hook is polled). The framework
  functions stay folded; the runner plays the framework's part.
- `response-url`: the ServiceToken is itself a mapped function. The runner serves the ResponseURL it reports to.

Not mapped, with the reason in the report: a ServiceToken that is not a function in the assembly (an SNS topic, a
function elsewhere); a handler that is only provider code (CDK's single-function providers, such as
`AwsCustomResource`, are in this group: they make arbitrary AWS calls); a hook whose every input comes from a resource
with no stand-in. A hook with some such inputs is mapped and lists them in `unbacked`. Inputs that are placeholders
(an attribute no stand-in defines, or another hook's answer) are listed in `placeholders`.

`runtime/hook-runner.mjs` runs `hooks.json` in plan order with a Create event. It is tested against handlers in
this repository. It has not been run against the Task Board's real handlers, which call AWS APIs (a CloudFront
key-value store, Secrets Manager) that would have to be answered by the platform's AWS door. It does not feed one
hook's answer into the next hook's inputs, does not write answers back into the deployment record, and only sends
Create (Update and Delete are accepted as a request type but nothing drives them).

## State machines

A machine is mapped only when `runtime/state-machine-runner.mjs` has every state and field it uses: Pass, Task,
Choice, Wait (Seconds, SecondsPath), Succeed, Fail; InputPath, Parameters, ResultPath and OutputPath on plain `$.a.b`
paths; Retry and Catch; nine Choice comparisons with And/Or/Not. A Task must call a mapped Lambda workload, directly
or through `arn:aws:states:::lambda:invoke`. Anything else (Map, Parallel, other service integrations, intrinsic
functions, the context object, JSONata, ResultSelector, task tokens, timestamps) leaves the machine not mapped, and
the report names what is missing. The machine's `Ref` is now its ARN, as in CloudFormation.

The runner runs one execution per request and keeps no history. Nothing connects it to the Step Functions API yet:
an app that calls `StartExecution` reaches nothing. The Task Board has no machine of its own, so the only mapped
machine is the corner shop's.

## Fixture gaps closed

`fixtures/corner-shop` is hand-written. Its tests check, against values and not only goldens: three DynamoDB tables
(keys, attribute definitions, a global and a local index, TTL on and off, a stream, both billing modes, a GlobalTable
with a given name) and that outputs and function environments carry the same table names the adapter is told to
create; FIFO queues with redrive; a bucket notification with a filter that calls a function; a WebSocket API with
four routes, a request authorizer on `$connect`, a stage, and a callback URL that agrees with the URL the notify
function is given.

The WebSocket entry is still a description. No gateway workload exists, so `@connections` is not served and no
route is invoked. That was the 0.2 limitation and it stands.

## Other changes

- The database's `Endpoint.Address` and `Endpoint.Port` were placeholders in 0.2 (`endpoint-…`), also inside the
  connection strings given to workloads. They are now the Postgres workload's service name and port.
- An attribute name that contains a dot was cut at the first dot in `Fn::Sub` and in text-form `Fn::GetAtt`, and in
  the record's lookup. Fixed, with a test.
- Reasons no longer say "phase 2" or "phase 3"; they say what is missing.
- `golden-phase2/` was regenerated: `REPORT.md` reasons, `hooks.json` and `machines.json` are new, and prod's
  `stacks.json` and nine workload files changed because of the database address and the machine ARN.

## apply --dry-run

`terraformation apply <assembly> --dry-run` prints one JSON document: per mapped resource the stand-in, the plan
files and the configuration (a workload's Deployment and Service exactly as the plan writes them, an adapter entry, a
router entry, a hook, a machine), then the not-mapped resources with reasons, and the placeholders. A mapped resource
with no configuration is an error, and the tests check the list against the report row for row. It is deterministic
and writes no file.

## Verification

`node --test` in a `node:24-bookworm-slim` container with `--network none`: 35 tests, 35 pass (13 before).
