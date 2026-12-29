/**
 * Budget Guard
 *
 * Tracks estimated monthly AI spend in memory and blocks generation
 * if the emergency threshold is reached. Resets on server restart —
 * set a proper billing alert in Google Gemini dashboard as the primary guard.
 *
 * addSpend(amount) records conservative attempted-call reservations from the
 * story-cost budget. Durable per-job/user limits live in story-cost-budget.js;
 * this process-local counter is telemetry/an optional emergency override only.
 */

let monthlySpend = 0;
let spendResetAt = startOfMonth();

function configuredEmergencyLimit() {
  const value = Number(process.env.AI_EMERGENCY_SHUTDOWN_SPEND_USD);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function startOfMonth() {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
}

/**
 * Add conservatively allocated spend (USD), including failed/unknown attempts.
 * @param {number} amount - Estimated cost in USD
 */
export function addSpend(amount) {
  // Auto-reset at month boundary
  if (Date.now() >= spendResetAt + 31 * 24 * 60 * 60 * 1000) {
    monthlySpend = 0;
    spendResetAt = startOfMonth();
  }
  monthlySpend += amount;
}

export function getMonthlySpend() {
  return monthlySpend;
}

/**
 * Express middleware. Normal access is controlled by authenticated
 * entitlements, atomic credit ledgers and route rate limits. A shutdown is
 * available only as an explicitly configured emergency override; spend is
 * otherwise telemetry for monitoring and alerting.
 */
export function budgetGuard(req, res, next) {
  const limit = configuredEmergencyLimit();
  if (limit !== null && monthlySpend >= limit) {
    console.error(`[BUDGET_GUARD] Emergency override reached: $${monthlySpend.toFixed(2)} / $${limit.toFixed(2)}`);
    return res.status(503).json({
      error: "Story generation temporarily unavailable. Please try again later.",
      reason: "budget_limit",
    });
  }
  next();
}

export default budgetGuard;
