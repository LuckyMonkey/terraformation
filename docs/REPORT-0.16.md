# SNS endpoint selection: incomplete deployment work

Local functions retain an explicitly configured `AWS_ENDPOINT_URL_SNS` instead of having it replaced by the local topic endpoint. The standalone state-machine runner selects `AWS_ENDPOINT_URL_SNS` before the general `AWS_ENDPOINT_URL` for SNS publish calls. Its existing endpoint validation still restricts destinations to loopback by default.

The requested platform topic deployment is not implemented. This checkout has no state-machine runner deployment manifests to copy, and its plan writer has no established mechanism to install the topic service's configuration, credentials and network policy. Plans still describe topics for local use and report them as not mapped; they do not inject a topic service address into platform workloads. Topic policies remain unenforced. FIFO topics, unsupported protocols and body filters remain unavailable. The service can handle supported subscriptions of a topic even when other subscriptions are unsupported, but the plan does not report that topic as partly mapped.

No golden files were changed.

`node --test` (Node 22.23.2): 419 tests, 0 suites, 419 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
