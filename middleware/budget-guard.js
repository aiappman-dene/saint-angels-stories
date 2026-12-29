/**
 * Process-local AI cost telemetry, not an admission or emergency shutdown gate.
 * The user-selected story/month targets are warning-only. Legacy emergency
 * threshold configuration also emits a warning and never rejects a request.
 * Durable, lease-fenced story accounting lives in story-cost-budget.js.
 * Deployment/live-cloud authorisation remains independently enforced.
 */

let monthlySpend = 0;
let spendResetAt = startOfMonth();

function configuredWarningLimit() {
  const value = Number(process.env.AI_COST_WARNING_SPEND_USD ?? process.env.AI_EMERGENCY_SHUTDOWN_SPEND_USD);
  return Number.isFinite(value) && value > 0 ? value : null;
}

function startOfMonth() {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
}

function refreshMonth() {
  const current = startOfMonth();
  if (current !== spendResetAt) {
    monthlySpend = 0;
    spendResetAt = current;
  }
}

/** Record conservative attempted spend, including failed/unknown attempts. */
export function addSpend(amount) {
  refreshMonth();
  if (typeof amount === "number" && Number.isFinite(amount) && amount >= 0) monthlySpend += amount;
}

export function getMonthlySpend() {
  refreshMonth();
  return monthlySpend;
}

/** Cost alone never rejects an authenticated, otherwise eligible request. */
export function budgetGuard(req, res, next) {
  refreshMonth();
  const limit = configuredWarningLimit();
  if (limit !== null && monthlySpend >= limit) {
    const environment = process.env.STORY_ENVIRONMENT === "staging" ? "staging" : "production";
    try {
      console.warn(JSON.stringify({ event: "story.cost_warning", severity: "WARNING", environment,
        scope: "process_month", policy: "warning_only", estimatedSpendUsd: monthlySpend,
        warningTargetUsd: limit, monthKey: new Date(spendResetAt).toISOString().slice(0, 7) }));
    } catch { /* A telemetry sink failure must not reject or lose a story. */ }
  }
  next();
}

export default budgetGuard;
