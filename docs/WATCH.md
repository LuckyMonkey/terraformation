# run --watch

`terraformation run <assembly-dir> --watch` keeps the local run up to date with the assembly folder.

When the folder changed and was then quiet for 300 ms, the assembly is read again. If anything is different, a complete second run is
made from it, by the same code as the first. Then the addresses lead to the new run, all at once, and the old one ends its calls and
state machine executions and closes. There is no separate way to apply a change, so everything a start can do, a reload can do: code,
settings, secrets, references, routes, authorizers, event sources, state machines, new APIs and new resources in the stand-in.

One line on stderr names each thing that changed, by stack and logical id, never with a value.

| What | At a reload |
|---|---|
| An assembly that cannot be read, or that does not start | nothing changes; one line says why, and the next change is tried |
| Addresses | stay the same, WebSocket APIs and the state machines included; those of new APIs are new |
| Requests | none is refused; a call in hand ends on the version that took it |
| WebSocket connections | closed, clients connect again |
| Queues | the batch in hand is finished first |
| Streams | reading goes on at the same place; a batch that was failing is given to the new version |
| Schedules | `rate` goes on counting; a time that passed during the change is done once |
| State machines | an execution ends on the definition it started with, but the new version does not know it (DescribeExecution) |
| Deploy-time hooks | new ones are done. One that was done is not done again; if its properties changed, a line says that you have to start again |
| Queues, topics, tables, buckets, secrets and user pools that left the template | kept, with what they hold |

The code is in `src/watch.mjs` (addresses and hand-over), with small openings in `src/run.mjs` (`seat`). The tests are in `test/watch.test.mjs`.
