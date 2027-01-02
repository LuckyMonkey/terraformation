# Topics in plans and reports

Plans containing SNS topics include `topics.json`. It records each topic's stable name and ARN, FIFO setting, and inline and standalone subscriptions, including their protocol, endpoint, mapped queue or Lambda workload, attribute filter and raw delivery setting. Topic references and TopicName attributes use the same deployment record in function environments and stack outputs. The output is deterministic.

Standard topics with supported subscriptions are mapped to a topic service workload in the plan and are also available in the local run. Queue delivery in a local run requires a supplied or provisioned queue URL, and Lambda delivery requires an available local function. Topic policies are not enforced by the local endpoint and are not deployed. The local run can instead provision topics and SQS subscriptions on a configured local AWS stand-in.

FIFO topics, protocols other than SQS and Lambda, message-body filters, invalid attribute filters, targets without mapped queues or functions, and references to topics outside the assembly have individual reasons. Unsupported subscriptions are included in their topic's description with their reason. A topic with an unsupported subscription reports the reason as well. A served topic is mapped even if some subscriptions are unsupported; its report names the unserved reasons. Unsupported subscriptions remain not mapped.

The existing topic-free golden fixtures remain byte-identical; no golden machines changed.

`node --test` (Node 22.23.2): 416 tests, 0 suites, 416 passed, 0 failed, 0 cancelled, 0 skipped, 0 todo.
