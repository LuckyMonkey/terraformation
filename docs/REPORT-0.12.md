# Terraformation 0.12: corner shop shelf summary

The corner-shop fixture adds ShelfSummary, an express machine that maps over shelves. An ItemSelector supplies each value and index to a Parallel state. Its two Pass branches format a label and add one to the index using States.Format and States.MathAdd; a ResultSelector combines the branch outputs and another wraps the Map output. The local integration test starts this fixture through the signed Step Functions endpoint and checks the ordered result and an empty list. The fixture uses no Lambda tasks.

The generated corner-shop REPORT.md, machines.json and stacks.json change for the new mapped ShelfSummary resource. No previously existing machine changes mapping status. NightlyReport remains not mapped because Store uses the DynamoDB service integration. The phase 1 and phase 2 goldens are unchanged.

The runner checks JSON data against 256 KiB, defaults to 1,000 transitions, caps history at 25,000 state entries and allows 32 levels of nested graphs. Inline Map runs at most 40 items concurrently, including when MaxConcurrency is zero or above 40. Parallel starts a worker for each branch; there is no separate Parallel branch concurrency cap. A failing branch cancels sibling transitions and requests, but an already running Lambda may continue. Intrinsic nesting is limited to ten calls. Task and machine timeouts are enforced; HeartbeatSeconds does not start a heartbeat timer for synchronous Lambda tasks.

Only the reference-path subset is supported, including array indexes and quoted names; filters, wildcards and slices are not mapped. Distributed Map, JSONata, activities, callbacks and service integrations other than Lambda are not mapped. The local endpoint and history have the limitations described in [REPORT-0.11](REPORT-0.11.md).

## Verification

The full suite was run on Node 22.23.2 with `node --test`. Its closing lines:

```text
# tests 400
# pass 400
# fail 0
# cancelled 0
# skipped 0
# todo 0
```
