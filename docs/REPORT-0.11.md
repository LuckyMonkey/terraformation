# Terraformation 0.11: state machines in a local run

Machines accepted by the existing mapping run in memory, and their tasks invoke the local functions. The endpoint accepts
signed Step Functions JSON requests for StartExecution, StartSyncExecution (express only), DescribeExecution,
StopExecution, GetExecutionHistory and ListExecutions. It enforces a 256 KB input and output limit. Execution names
are scoped to their machine; a running execution with the same name and input is returned again. Execution data is
lost when the run stops. Ref, Arn and Name resolve in function environments, with caller-provided values taking
precedence. Machines the mapping refuses are listed with its reason. EventBridge rules and schedules do not run.

The local run sets `AWS_ENDPOINT_URL_SFN` for functions. This is the SDK's service-specific endpoint setting, so
`AWS_ENDPOINT_URL` continues to direct other services to the caller's stand-in. The endpoint listens on loopback and
checks SigV4 with the local credentials. This does not redirect clients that explicitly configure their own endpoint
or ignore SDK endpoint settings. The endpoint implements only the operations above, and is not a general Step Functions
emulator. History contains the state names recorded by the runner, not the full AWS execution event stream. History and
list responses do not implement pagination. Execution state is local to one process. Waiting executions are stopped
when the run closes.

Express executions follow AWS: a name can be used again, each start has its own address, and describing, stopping, listing or
reading the history of one is refused with StateMachineTypeNotSupported.

## Verification

The new integration test uses manually signed requests because `@aws-sdk/client-sfn` is not installed. It covers a
function starting an express execution and getting its answer, Choice, Retry, Catch, Wait, a failed task, duplicate names, stopping
a wait, a refused machine and concurrent machines. The tests do not contact AWS.

After fixing an initial full-run failure that exposed a task error message in a hook failure, three consecutive runs of
`node --test test/*.test.mjs` on the available Node 22.23.2 each passed: 94 tests, 94 passed, 0 failed. Node 24 was not
available in this environment. The focused `test/run.test.mjs` and `test/local-machines.test.mjs` run also passed:
13 tests, 13 passed, 0 failed.
