import { OrderProcessor, TransientError } from "./src/processor.mjs";

const order = {
  type: "OrderPlaced", eventId: "evt-001", orderId: "ORD-101",
  correlationId: "COR-101", items: [{sku:"NOTEBOOK", quantity:2}]
};
const processor = new OrderProcessor({
  beforeCommit: (event, attempt) => {
    if (event.orderId === "ORD-101" && attempt === 1) throw new TransientError("simulated outage");
    if (event.orderId === "ORD-102") throw new TransientError("persistent outage");
  }
});
for (const event of [
  order,
  {...order, eventId:"evt-002"},
  {...order, eventId:"evt-003", orderId:"ORD-102", correlationId:"COR-102"},
  {...order, eventId:"evt-004", items:[{sku:"NOTEBOOK",quantity:4}]}
]) console.log(JSON.stringify(processor.handle(event)));
console.log("\nMetrics:", processor.metrics());
console.log("Orders:", processor.orders);
console.log("Quarantine:", processor.deadLetters);
console.log("Trace:", processor.logs);
