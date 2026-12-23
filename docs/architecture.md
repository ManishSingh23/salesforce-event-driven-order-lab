# Architecture decisions and production considerations

## Context and assumptions

The synthetic domain handles one `OrderPlaced` operation for each order identifier. An update or amendment is a separate domain event with its own versioned operation key; it is not silently accepted as another placement. CRM remains the source of truth. Fulfillment consumes an event asynchronously and builds a minimal local projection. A user-facing order confirmation does not assert downstream fulfillment is finished.

## ADR-001: Publish after commit for domain events

**Decision:** Publish a platform event after successful CRM order commit, since subscribers may need the committed order. Choose Publish Immediately only for a separate telemetry event whose value is independent of that transaction. If the consumer needs a synchronous answer for a business decision, use an appropriate request/reply design instead.

**Trade-off:** Asynchronous processing improves decoupling and isolates some downstream failures, but local commit does not guarantee successful event publication or remote processing. Initial publish acceptance is not the final outcome. For higher assurance, combine asynchronous publish-result handling with a persistent outbox/reconciliation record and a documented recovery policy.

## ADR-002: Separate stream position, transport identity and domain identity

- Replay ID: opaque stream position for supported subscribers. Save a checkpoint only after processing is durable. Handle retention gaps by reconciling source-of-truth records rather than guessing missing replay IDs.
- Event UUID: identity of an individual Platform Event message. Useful for tracking and duplicate event delivery, but a republished business operation may have a new message UUID.
- Business operation key: `OrderPlaced:orderId` in this example. Atomically enforce uniqueness when committing local state. Reject conflicts when an existing key carries a different canonical payload.

**Trade-off:** Durable dedup records require storage, retention policies and concurrency coordination. Remote APIs must also accept a stable idempotency key, or a lost response after a successful remote operation can cause duplicate external effects. This lab intentionally avoids asserting exactly-once semantics.

## ADR-003: Bound failures and keep operator visibility

Validate shape, required identifiers and business data. Retry only transient conditions using backoff and jitter under a bounded budget. Do not retry validation/policy failures. Quarantine conflicts and exhausted failures, set an explicit owner, and require audited re-drive using the original business key after correction.

Apex event-trigger retries have native semantics, including rollback and configured execution limits, so the JavaScript loop is **illustrative**, not a model of native `EventBus.RetryableException` execution. If an Apex consumer is chosen, apply bulk-safe processing and use Salesforce's documented resume checkpoint and retry mechanisms appropriately. For an external Pub/Sub consumer, make the checkpoint and local commit recoverable after interruption. Keep a design-specific dedup retention window long enough for planned replay and operational recovery.

## Operational readiness checklist

| Failure scenario | Desired detection | Recovery plan |
|---|---|---|
| Publisher enqueue rejected or asynchronous publish failure | Publish failure metrics and logged operation key | Retry from persisted source/outbox, or reconcile committed source records |
| Duplicate message or republished operation | Duplicate counter and operation key | Suppress repeated effect; investigate abrupt increases |
| Outage / temporary dependency failure | Retry attempts, delay and oldest unprocessed event age | Bounded retries, durable worker queue and operator escalation |
| Conflicting payload or invalid event | Quarantine count, reason and correlation ID | Review authoritative record; correct or model it as a distinct amendment |
| Consumer restart or retention gap | Lag/checkpoint freshness and reconciliation discrepancy | Replay available events, then reconcile any gaps from the source of truth |
| Remote accepted request but local result lost | Timeout trace correlated with remote operation key | Use remote idempotency key and query/reconcile remote status before retry |

Security: minimize event payloads; use dedicated least-privilege identities and appropriate object/field access; validate schema and business rules; avoid sensitive values in logs; review how event recipients and subscription permissions are governed. A real design needs workload sizing based on peak volume, event allocations, consumer capacity, processing SLOs and backlog recovery objectives. Start alert thresholds from measured baselines, not invented production numbers.

## Suggested next iteration

Replace the in-memory projection with durable storage and a unique operation-key constraint. Add restart/concurrent delivery tests and a worker scheduler with capped backoff and jitter. Model an asynchronous publish callback and a reconciliation job. Then build and verify a matching Platform Event in a personal sandbox using synthetic records, with bulk, rollback and duplicate/recovery tests.

Sources: [Platform Event publish behavior and replay identifiers](https://developer.salesforce.com/docs/platform/platform-events/guide/platform-events-define-ui.html), [Apex event trigger retry behavior](https://developer.salesforce.com/docs/platform/platform-events/guide/platform-events-subscribe-apex-refire.html), [Salesforce integration patterns](https://architect.salesforce.com/docs/architect/fundamentals/guide/integration-patterns).
