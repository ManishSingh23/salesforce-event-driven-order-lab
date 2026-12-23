# Salesforce event-driven order lab

An architecture-first learning project demonstrating reliable event-driven order processing with synthetic data. The implementation is a runnable local Node.js simulation inspired by Salesforce Platform Events, **not deployed Salesforce metadata or a production service**. No Salesforce account, credentials, packages or customer data are required.

## The design question

A seller completes an order in CRM. Fulfilment should start asynchronously without making the seller wait on a downstream system. Duplicate deliveries must not create duplicate orders. A temporary outage should be retried; a permanent error must be visible and recoverable by an operator.

```mermaid
flowchart LR
  A[CRM commits order] --> B[OrderPlaced event]
  B --> C[Validate and normalize]
  C --> D{Business key exists?}
  D -- same payload --> E[Record duplicate; no side effect]
  D -- different payload --> Q[Quarantine and review]
  D -- no --> F[Process order]
  F -- temporary error --> R[Bounded retry policy]
  R -- retries remaining --> F
  R -- exhausted --> Q
  F -- permanent error --> Q
  F -- success --> G[Commit projection and dedup key]
  C -.-> O[Structured traces and metrics]
  G -.-> O
  Q -.-> O
```

## Run it

Requires Node.js 22+ (no dependencies).

```bash
node demo.mjs
node --test
```

The demo exercises a recoverable timeout, redelivery with a different transport identifier, exhausted retries and conflicting duplicate data. Expected result: one fulfillment-ready order, one duplicate, two quarantined outcomes and five processing attempts. The tests exercise eight scenarios. Validation on Node.js 24: 8 tests passed.

## Architecture decisions

| Decision | Why |
|---|---|
| Asynchronous event | Decouple the CRM transaction from fulfillment and allow independent consumers. |
| Business idempotency key | `OrderPlaced:orderId` identifies a single business operation even if an event is republished with a different event UUID. Matching canonical payload is a duplicate; changed payload is quarantined. |
| Bounded retries | Retry only transient failures. Stop on malformed data, permanent failures or exhausted attempts. |
| Correlation-based observability | Log event, order and correlation identifiers with outcome, attempt number and reason. Avoid recording payloads or secrets. |
| Atomic state change | The projection and processed marker are represented by one in-memory write; production requires a durable atomic transaction and concurrency controls. |

## Salesforce implementation blueprint

A productionized variant could define `Order_Placed__e` with order reference, business operation key, correlation ID and schema version. Publish after the CRM transaction commits when consumers depend on committed records. An Apex publisher should account for asynchronous publish callback results, not interpret the initial enqueue response as final delivery. Select an Apex event trigger, platform event-triggered flow, or external Pub/Sub API consumer based on complexity, control and ownership.

For Apex, processing should be bulkified and retry/checkpoint behavior designed for actual event-trigger semantics. For an external consumer, persist replay position after durable processing and use a unique business-operation key to guard duplicate effects. A replay ID identifies stream position; it is not a durable business idempotency key. A reconciliation mechanism is still needed for gaps outside the event retention window. See [architecture decisions](docs/architecture.md).

## Limitations and next steps

This lab is intentionally synchronous and in memory. It records retry delays but does not schedule real asynchronous work, implement concurrent workers, persist state between runs, connect to Salesforce, model the event bus retention/replay API, or execute a live order/payment. It demonstrates idempotent local projection, not a guarantee of exactly-once external side effects. Next steps: durable storage with a unique key, a transactional outbox, an asynchronous worker with backoff and jitter, an audited re-drive workflow and a personal sandbox implementation.

## Resources

- [Salesforce event-driven architecture decision guide](https://architect.salesforce.com/docs/architect/decision-guides/guide/event-driven)
- [Salesforce integration patterns](https://architect.salesforce.com/docs/architect/fundamentals/guide/integration-patterns)
- [Define a Platform Event](https://developer.salesforce.com/docs/platform/platform-events/guide/platform-events-define-ui.html)
- [Publish Platform Events using Apex](https://developer.salesforce.com/docs/platform/platform-events/guide/platform-events-publish-apex.html)
- [Subscribe with Apex triggers](https://developer.salesforce.com/docs/platform/platform-events/guide/platform-events-subscribe-apex.html)
