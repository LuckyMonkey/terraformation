# Schedules and events in a local run

`terraformation run` starts what EventBridge would start on AWS. No setting is needed; `"schedules": false` in the config turns it off.

- **Rules and Scheduler schedules with a time**: `rate(…)`, `cron(…)` and, for the Scheduler, `at(…)`, time zones, and start and end dates.
  They run by the real clock, so a job for 3 at night starts at 3 at night if the run is still there. `rate` counts from the start of the run.
  If the computer slept, a missed time is done once, late.
- **Rules with a pattern**: functions send events with `PutEvents`. They get the address in the SDK's own setting `AWS_ENDPOINT_URL_EVENTBRIDGE`; it is
  also listed as `EventBridge`, and takes signed requests with the keys `test-key` and `test-secret`. Buses of the app are kept apart. Events sent by
  deploy-time hooks wait until the run is ready.
- **Targets**: functions, state machines, and queues made by `provision`. `Input`, `InputPath`, `InputTransformer` and the Scheduler's context attributes
  work. Anything else is listed as unavailable, with the reason.
- With `--watch`, the address stays, `rate` goes on counting, and a time that passed during the change is done once.

| Different from AWS | |
|---|---|
| A target that fails | is reported and not tried again; dead-letter queues and retry policies are not used |
| Flexible time windows | the schedule starts at the beginning of the window |
| Other targets (topics, logs, other buses, API destinations, the Scheduler's universal targets) | not called |
| Events of AWS services themselves (`aws.s3`, …), archives, pipes | none |
| `L`, `W` and `#` inside a list, ranges that wrap (`FRI-MON`) | refused |

`src/schedule.mjs` (when) and `src/event-pattern.mjs` (whether) are pure functions that can be used alone; `src/schedules.mjs` connects them to the run.
