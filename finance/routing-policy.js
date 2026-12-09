const RATE_KEYS = [
  "taxReserveRate",
  "operatingReserveRate",
  "refundReserveRate",
];

function toMinorUnits(value, field) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${field} must be a non-negative integer in minor currency units`);
  }
  return value;
}

function toRate(value, field) {
  const rate = Number(value ?? 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error(`${field} must be between 0 and 1`);
  }
  return rate;
}

function allocateMinorUnits(base, rate) {
  return Math.round(base * rate);
}

export function calculatePaymentAllocation({
  grossMinor,
  processorFeeMinor = null,
  currency = "",
  taxReserveRate = 0,
  operatingReserveRate = 0,
  refundReserveRate = 0,
} = {}) {
  const gross = toMinorUnits(grossMinor, "grossMinor");
  const normalizedCurrency = String(currency || "").trim().toLowerCase();
  if (!/^[a-z]{3}$/.test(normalizedCurrency)) {
    throw new Error("currency must be a three-letter ISO currency code");
  }

  const rates = { taxReserveRate, operatingReserveRate, refundReserveRate };
  for (const key of RATE_KEYS) rates[key] = toRate(rates[key], key);

  if (processorFeeMinor === null || processorFeeMinor === undefined) {
    return {
      status: "pending_processor_fee",
      currency: normalizedCurrency,
      grossMinor: gross,
      processorFeeMinor: null,
      netAfterProcessorFeeMinor: null,
      taxReserveMinor: null,
      operatingReserveMinor: null,
      refundReserveMinor: null,
      distributableProfitMinor: null,
      rates,
      execution: "disabled",
    };
  }

  const fee = toMinorUnits(processorFeeMinor, "processorFeeMinor");
  if (fee > gross) throw new Error("processorFeeMinor cannot exceed grossMinor");

  const net = gross - fee;
  const taxReserve = allocateMinorUnits(net, rates.taxReserveRate);
  const operatingReserve = allocateMinorUnits(net, rates.operatingReserveRate);
  const refundReserve = allocateMinorUnits(net, rates.refundReserveRate);
  const distributableProfit = net - taxReserve - operatingReserve - refundReserve;

  return {
    status: "calculated",
    currency: normalizedCurrency,
    grossMinor: gross,
    processorFeeMinor: fee,
    netAfterProcessorFeeMinor: net,
    taxReserveMinor: taxReserve,
    operatingReserveMinor: operatingReserve,
    refundReserveMinor: refundReserve,
    distributableProfitMinor: distributableProfit,
    rates,
    execution: "disabled",
  };
}

export function getRoutingConfig(env = process.env) {
  return {
    enabled: env.FINANCE_ROUTING_ENABLED === "true",
    taxReserveRate: env.FINANCE_TAX_RESERVE_RATE || "",
    operatingReserveRate: env.FINANCE_OPERATING_RESERVE_RATE || "",
    refundReserveRate: env.FINANCE_REFUND_RESERVE_RATE || "",
  };
}
