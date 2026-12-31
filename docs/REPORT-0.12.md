# Terraformation 0.12: worker generations and assembly comparison

The local runner has dispatch lookup points for workloads, APIs, trigger targets and state-machine definitions. A state-machine execution retains the definition selected when it starts.

`runLocal` returns an internal asynchronous `replaceFunction(logicalId, nextDefinition)` method. The identifier can be `Stack/LogicalId` or an unambiguous logical ID. The definition uses the runner's workload fields; omitted fields retain their previous values. The method copies the asset and starts the new worker before switching the current generation. It returns `{ ok: true }` on success or `{ ok: false, reason }` on failure. In-flight calls stay on their selected generation; retired workers stop after their last call, including failures and timeouts. A later replacement supersedes an earlier pending one. Closing the run stops all generations. Asset paths for replacements are relative to the original assembly directory.

`readAssembly` captures hashes of readable local Lambda asset directories. `diffAssemblies(before, after)` in `src/diff.mjs` compares those snapshots without filesystem access. It reports function additions and removals, code changes, changed property names, and changes to routes, triggers, state machines, authorizers and other resources. It does not include property values. Object key order is ignored. If an asset cannot be hashed, code comparison falls back to the template's Code property; therefore changes inside an unreadable or missing asset cannot be detected.

There is no watcher, watch flag, automatic assembly reload, or provisioning on reload. The replacement method and diff are internal building blocks; they do not change the public command line. Existing golden plans were not changed.

## Verification

`node --test test/*.test.mjs` in a container without a network, three times each on Node 24 and Node 22: 107 tests, no failures. On Node 24 the first version sent
the call after a timeout to the worker that had just been stopped, because it still looked connected; such a worker is now left at once.

## Known limits

The copy of an old generation stays in the temporary folder until the run is closed. If two replacements overlap and the later one fails, the earlier one is dropped too and the function keeps its old code.
