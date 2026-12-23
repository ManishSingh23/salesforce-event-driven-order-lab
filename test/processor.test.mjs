import test from "node:test";
import assert from "node:assert/strict";
import { OrderProcessor, TransientError } from "../src/processor.mjs";

const event = (overrides = {}) => ({
  type: "OrderPlaced", eventId: "evt-1", orderId: "order-1",
  correlationId: "corr-1", items: [{ sku: "SKU-A", quantity: 2 }],
  ...overrides
});

test("processes an order and records a traceable success", () => {
  const p = new OrderProcessor();
  assert.deepEqual(p.handle(event()), { status: "PROCESSED", attempts: 1 });
  assert.equal(p.orders[0].state, "READY_FOR_FULFILLMENT");
  assert.equal(p.orders.length, 1);
  assert.equal(p.logs.at(-1).correlationId, "corr-1");
  assert.equal(p.metrics().PROCESSED, 1);
});

test("redelivery and regenerated transport IDs are idempotent", () => {
  const p = new OrderProcessor();
  p.handle(event());
  assert.equal(p.handle(event()).status, "DUPLICATE");
  assert.equal(p.handle(event({eventId: "evt-republished"})).status, "DUPLICATE");
  assert.equal(p.orders.length, 1);
  assert.equal(p.metrics().DUPLICATE, 2);
});

test("normalizes item order before duplicate detection", () => {
  const p = new OrderProcessor();
  const items = [{sku:"B", quantity:1}, {sku:"A", quantity:2}];
  p.handle(event({items}));
  assert.equal(p.handle(event({eventId:"evt-2", items:[...items].reverse()})).status, "DUPLICATE");
});

test("conflicting payload is quarantined without overwriting the order", () => {
  const p = new OrderProcessor();
  p.handle(event());
  assert.equal(p.handle(event({eventId:"evt-2", items:[{sku:"SKU-A",quantity:3}]})).reason, "CONFLICTING_DUPLICATE");
  assert.equal(p.orders[0].items[0].quantity, 2);
});

test("recovers from transient failure with bounded retry and trace", () => {
  const p = new OrderProcessor({beforeCommit:(_, attempt) => {
    if (attempt === 1) throw new TransientError("simulated timeout");
  }});
  assert.deepEqual(p.handle(event()), {status:"PROCESSED", attempts:2});
  assert.equal(p.orders.length, 1);
  assert.equal(p.logs.find(x => x.status === "RETRY_SCHEDULED").delayMs, 50);
});

test("exhausted retries leave no order and produce one quarantine entry", () => {
  const p = new OrderProcessor({maxAttempts: 2, beforeCommit:() => {throw new TransientError("timeout");}});
  assert.deepEqual(p.handle(event()), {status:"QUARANTINED", reason:"RETRIES_EXHAUSTED", attempts:2});
  assert.equal(p.orders.length, 0);
  assert.equal(p.deadLetters.length, 1);
});

test("permanent error does not retry", () => {
  const p = new OrderProcessor({beforeCommit:() => {throw new Error("simulated policy rejection");}});
  assert.equal(p.handle(event()).reason, "PERMANENT_FAILURE");
  assert.equal(p.metrics().ATTEMPT, 1);
  assert.equal(p.metrics().RETRY_SCHEDULED, undefined);
});

test("invalid event or quantity is quarantined without attempting processing", () => {
  const p = new OrderProcessor();
  assert.equal(p.handle(null).reason,"INVALID_EVENT");
  assert.equal(p.handle(event({items:[{sku:"A",quantity:0}]})).reason, "INVALID_EVENT");
  assert.equal(p.orders.length, 0);
  assert.equal(p.metrics().ATTEMPT, undefined);
});
