# Deployed schedules and state machines

A plan creates a scheduler workload for each supported target of an enabled EventBridge rule with a schedule expression or an EventBridge Scheduler schedule. Targets can be mapped functions or state machines. Each scheduler uses the same clock and input processing as a local run: EventBridge rules support Input, InputPath and InputTransformer; Scheduler supports Input and its schedule context attributes. The scheduler calls a function's `/invoke` endpoint or sends a signed StartExecution request to the target machine's workload. The latter uses that workload's existing `<workload>-auth` Secret and region; supply its `access-key-id` and `secret-access-key`. No new unauthenticated machine endpoint is added.

Pattern-only rules cannot deliver events in deployment and are reported. A rule with both a schedule and a pattern runs its schedule and reports that pattern delivery is local only. Unmapped targets, targets switched off by conditions, disabled schedules, invalid expressions and unsupported input paths are reported. A rule with some supported targets still runs those targets. Other target types are not deployed. Local event-pattern delivery is described in [SCHEDULES](SCHEDULES.md).

Schedules use one replica per target and keep clock state in memory. A restart resets rate schedules and does not recover times missed while the workload was down. Flexible windows start at their beginning; failed deliveries are logged and are not retried, and dead-letter queues are not used. Machine executions are held in the memory of the particular machine workload receiving the start, as described in [REPORT-0.18](REPORT-0.18.md).

No existing goldens changed: the phase 3 corner-shop fixture has no scheduled rules. The older test and phase 2 goldens remain byte identical.

`node --test` (Node 22.23.2): 431 tests, 431 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
