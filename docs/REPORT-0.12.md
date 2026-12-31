# Terraformation 0.12: work in progress

The local runner has dispatch lookup points for function workloads, HTTP and WebSocket APIs, trigger targets and state-machine definitions. A state-machine execution keeps the definition selected when it starts, and its type remains available for execution queries even if the definition is removed from the lookup. The machine lookup has a focused test for an in-flight execution and a subsequent execution after a definition change.

This is only part of the indirection work. There is no reload operation to replace the table, and some listener and trigger state is still captured at startup. Worker generations, assembly diffing, file watching, provisioning on reload, and the requested reload tests have not been implemented. Neither `run --watch` nor `watch: true` works. The runner must still be restarted after changes. No plans or golden files were changed.

## Verification

Node v22.23.2. Before the new focused test, `node --test test/*.test.mjs` passed 94 tests, with no failures (34094.924248 ms). After adding it, `node --test test/local-machines.test.mjs` passed 2 tests, with no failures (1963.19778 ms).

After the changes, three consecutive runs of `node --test test/*.test.mjs` completed:

| Run | Passed | Failed | Duration (ms) |
| --- | ---: | ---: | ---: |
| 1 | 95 | 0 | 34869.478967 |
| 2 | 95 | 0 | 39690.890499 |
| 3 | 95 | 0 | 41456.720133 |

The requested watch-specific cases have not been run because watch is not implemented.
