// Synthetic in-memory lab. No connection to Salesforce.
export class TransientError extends Error {}

function normalize(event) {
  if (!event || typeof event !== "object" || event.type !== "OrderPlaced") {
    throw new Error("Expected an OrderPlaced event");
  }
  for (const key of ["eventId", "orderId", "correlationId"]) {
    if (typeof event[key] !== "string" || !event[key].trim()) {
      throw new Error("Missing " + key);
    }
  }
  if (!Array.isArray(event.items) || event.items.length === 0) {
    throw new Error("Order requires at least one item");
  }
  const seen = new Set();
  const items = event.items.map((item) => {
    if (!item || typeof item.sku !== "string" || !item.sku.trim() ||
        !Number.isSafeInteger(item.quantity) || item.quantity < 1) {
      throw new Error("Each item needs a SKU and a positive integer quantity");
    }
    if (seen.has(item.sku)) throw new Error("Duplicate SKU");
    seen.add(item.sku);
    return { sku: item.sku, quantity: item.quantity };
  }).sort((a, b) => a.sku < b.sku ? -1 : a.sku > b.sku ? 1 : 0);
  return { ...event, items };
}

export class OrderProcessor {
  #orders = new Map();
  #deadLetters = [];
  #logs = [];

  constructor({ maxAttempts = 3, beforeCommit = () => {} } = {}) {
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10) {
      throw new RangeError("maxAttempts must be an integer from 1 to 10");
    }
    this.maxAttempts = maxAttempts;
    this.beforeCommit = beforeCommit;
  }

  get orders() { return structuredClone([...this.#orders.values()].map(x => x.order)); }
  get deadLetters() { return structuredClone(this.#deadLetters); }
  get logs() { return structuredClone(this.#logs); }

  #log(event, status, detail = {}) {
    this.#logs.push({
      eventId: typeof event?.eventId === "string" ? event.eventId : null,
      correlationId: typeof event?.correlationId === "string" ? event.correlationId : null,
      orderId: typeof event?.orderId === "string" ? event.orderId : null,
      status, ...detail
    });
  }

  #quarantine(event, reason, attempts) {
    // Retain a minimal diagnostic record, not the full payload or stack trace.
    const record = {
      eventId: typeof event?.eventId === "string" ? event.eventId : null,
      orderId: typeof event?.orderId === "string" ? event.orderId : null,
      reason, attempts
    };
    this.#deadLetters.push(record);
    this.#log(event, "QUARANTINED", { reason, attempts });
    return { status: "QUARANTINED", reason, attempts };
  }

  handle(rawEvent) {
    let event;
    try { event = normalize(rawEvent); }
    catch { return this.#quarantine(rawEvent, "INVALID_EVENT", 0); }

    // OrderPlaced is a once-per-order business operation. A new transport UUID
    // does not imply a new business event. The same key with a different payload
    // is a conflict, not a legitimate duplicate.
    const key = event.type + ":" + event.orderId;
    const fingerprint = JSON.stringify(event.items);
    const prior = this.#orders.get(key);
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        return this.#quarantine(event, "CONFLICTING_DUPLICATE", 0);
      }
      this.#log(event, "DUPLICATE", { attempts: 0 });
      return { status: "DUPLICATE", attempts: 0 };
    }

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      this.#log(event, "ATTEMPT", { attempt });
      try {
        // Inject deterministic failures before the commit for the demonstration.
        // Do not use a real external side effect in this hook.
        this.beforeCommit(structuredClone(event), attempt);
        const order = { orderId: event.orderId, items: event.items, state: "READY_FOR_FULFILLMENT" };
        // Single synchronous memory write models the projection + dedup record
        // committing together. A real service needs a durable DB transaction.
        this.#orders.set(key, { fingerprint, order });
        this.#log(event, "PROCESSED", { attempts: attempt });
        return { status: "PROCESSED", attempts: attempt };
      } catch (error) {
        if (error instanceof TransientError && attempt < this.maxAttempts) {
          // Recorded delay, not a blocking sleep; this lab does not run a scheduler.
          this.#log(event, "RETRY_SCHEDULED", { attempt, delayMs: 50 * 2 ** (attempt - 1) });
        } else {
          return this.#quarantine(event,
            error instanceof TransientError ? "RETRIES_EXHAUSTED" : "PERMANENT_FAILURE", attempt);
        }
      }
    }
  }

  metrics() {
    return this.#logs.reduce((counts, entry) => {
      counts[entry.status] = (counts[entry.status] ?? 0) + 1;
      return counts;
    }, {});
  }
}
