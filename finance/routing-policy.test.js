import assert from "node:assert/strict";
import { calculatePaymentAllocation, getRoutingConfig } from "./routing-policy.js";

const allocation = calculatePaymentAllocation({
  grossMinor: 599,
  processorFeeMinor: 30,
  currency: "GBP",
  taxReserveRate: 0.20,
  operatingReserveRate: 0.10,
  refundReserveRate: 0.05,
});

assert.equal(allocation.status, "calculated");
assert.equal(allocation.netAfterProcessorFeeMinor, 569);
assert.equal(allocation.taxReserveMinor, 114);
assert.equal(allocation.operatingReserveMinor, 57);
assert.equal(allocation.refundReserveMinor, 28);
assert.equal(allocation.distributableProfitMinor, 370);
assert.equal(allocation.execution, "disabled");

const pending = calculatePaymentAllocation({ grossMinor: 599, currency: "GBP" });
assert.equal(pending.status, "pending_processor_fee");
assert.equal(pending.distributableProfitMinor, null);

assert.deepEqual(getRoutingConfig({ FINANCE_ROUTING_ENABLED: "true", FINANCE_TAX_RESERVE_RATE: "0.2" }), {
  enabled: true,
  taxReserveRate: "0.2",
  operatingReserveRate: "",
  refundReserveRate: "",
});

console.log("[Test] Financial routing policy tests passed.");
