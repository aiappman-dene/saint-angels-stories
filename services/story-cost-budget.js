import { STORY_BUDGET_ENV, STORY_MODEL_PRICES, STORY_INPUT_TOKEN_CEILING, STORY_MAX_GBP, STORY_CALL_LIMITS, MONTHLY_STORY_MAX_NANO_GBP } from "../config/story-budget.js";
import { addSpend } from "../middleware/budget-guard.js";
import { assertUid } from "./security-contracts.js";

const NANO = 1e9;
const POLICY = "warning_only";
const fail = code => { throw Object.assign(new Error(code), { code }); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const liability = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const month = value => typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value);
const nanoGbp = (tokens, rate, fx) => Math.ceil(tokens * rate * fx * 1000);
const checkedSum = (a, b) => { const sum = a + b; if (!integer(sum)) fail("STORY_BUDGET_STATE_INVALID"); return sum; };

/** Conservative UTF-8 software input bound, not a tokenizer/invoice guarantee.
 * Includes system/schema/contents and 1024 framing tokens. Structural limits
 * remain hard: text only, one candidate, no tools/cache/grounding/media.
 */
export function boundRequestInput(request) {
  const c = request.config || {};
  if (c.tools?.length || c.cachedContent || c.candidateCount > 1 || c.responseModalities?.some(v => v !== "TEXT")) fail("STORY_BUDGET_UNSUPPORTED_REQUEST");
  if (typeof request.contents !== "string" || (c.systemInstruction && typeof c.systemInstruction !== "string")) fail("STORY_BUDGET_UNSUPPORTED_REQUEST");
  const serialized = JSON.stringify({ contents: request.contents, systemInstruction: c.systemInstruction || "", responseSchema: c.responseSchema || c.responseJsonSchema || {}, responseMimeType: c.responseMimeType || "" });
  const bound = Buffer.byteLength(serialized, "utf8") + 1024;
  if (bound > STORY_INPUT_TOKEN_CEILING) fail("STORY_INPUT_TOKEN_LIMIT");
  return bound;
}

/** Every transport attempt reserves BEFORE network. Unknown/crashed attempts
 * retain their full allocation. Targets NEVER reject a story or refund spend.
 * Security, request shape, configuration review and durable CAS still fail closed.
 */
export function createStoryBudget({ env = process.env, now = Date.now, state = {}, reserve = async () => {}, logger = record => console.log(JSON.stringify(record)) } = {}) {
  const cap = Number(env.AI_STORY_MAX_GBP ?? STORY_BUDGET_ENV.AI_STORY_MAX_GBP);
  const fx = Number(env.AI_GBP_PER_USD ?? STORY_BUDGET_ENV.AI_GBP_PER_USD);
  const validUntil = Date.parse(`${env.AI_PRICE_VALID_UNTIL || STORY_BUDGET_ENV.AI_PRICE_VALID_UNTIL}T00:00:00Z`);
  if ((env.AI_STORY_BUDGET_POLICY ?? STORY_BUDGET_ENV.AI_STORY_BUDGET_POLICY) !== POLICY || !(cap > 0 && cap <= STORY_MAX_GBP) || !(fx >= 0.85 && fx <= 10) || !Number.isFinite(validUntil) || validUntil > Date.parse('2027-01-26T00:00:00Z')) fail("STORY_BUDGET_CONFIG_INVALID");
  const limit = Math.floor(cap * NANO);
  let allocated = state.allocatedNanoGbp ?? 0;
  let overrun = state.usageOverrunNanoGbp ?? 0;
  // Old cost-only blocked flags are ignored, never job status/security/leases.
  let attempts = state.attempts ?? 0;
  let unknown = state.unknownUsageAttempts ?? 0;
  let actual = state.actualEstimatedNanoGbp ?? (state.actualEstimatedGbpCost === undefined ? 0 : Math.round(state.actualEstimatedGbpCost * NANO));
  let input = state.inputTokens ?? 0, thinking = state.thinkingTokens ?? 0, output = state.outputTokens ?? 0;
  if (!integer(allocated) || !liability(overrun) || !liability(actual) || [attempts, unknown, input, thinking, output].some(v => !integer(v)) || unknown > attempts) fail("STORY_BUDGET_STATE_INVALID");
  let busy = false, loggerFailures = 0, selected = 0;
  const priceFor = model => {
    if (now() >= validUntil) fail("STORY_PRICING_REVIEW_REQUIRED");
    if ((env.GOOGLE_CLOUD_LOCATION || "global") !== "global") fail("STORY_PRICING_REGION_UNREVIEWED");
    const price = typeof model === "string" && Object.hasOwn(STORY_MODEL_PRICES, model) ? STORY_MODEL_PRICES[model] : null;
    if (!price) fail("STORY_MODEL_UNPRICED");
    return price;
  };
  const snapshot = () => ({ version: 2, policy: POLICY, allocatedNanoGbp: allocated, estimatedGbpCost: allocated / NANO,
    ceilingGbp: cap, targetGbp: cap, gbpPerUsdAssumption: fx, blocked: false,
    usageOverrunNanoGbp: overrun, estimatedLiabilityGbp: (allocated + overrun) / NANO,
    actualEstimatedNanoGbp: actual, actualEstimatedGbpCost: actual / NANO,
    inputTokens: input, thinkingTokens: thinking, outputTokens: output,
    unknownUsageAttempts: unknown, attempts, targetExceeded: allocated + overrun > limit,
    selectedEnvelopeNanoGbp: selected, transportAttempts: 3, selectedRetryEnvelopeNanoGbp: selected * 3,
    envelopeTargetExceeded: selected * 3 + allocated + overrun > limit, loggerFailures });
  const log = record => {
    // Observability is never allowed to discard a provider result/saved story.
    try { Promise.resolve(logger(record)).catch(() => { loggerFailures++; }); } catch { loggerFailures++; }
  };
  const warn = reason => log({ event: "story.cost_warning", severity: "WARNING", policy: POLICY, reason,
    targetNanoGbp: limit, allocatedNanoGbp: allocated, actualEstimatedNanoGbp: actual,
    usageOverrunNanoGbp: overrun, estimatedLiabilityNanoGbp: allocated + overrun,
    selectedEnvelopeNanoGbp: selected, selectedRetryEnvelopeNanoGbp: selected * 3,
    transportAttempts: 3, attempts, unknownUsageAttempts: unknown });
  return {
    snapshot,
    preflightWriter(model) {
      const p = priceFor(model);
      if (p.tier !== "flash") fail("STORY_WRITER_FLASH_REQUIRED");
      const outputOnlyNanoGbp = nanoGbp(STORY_CALL_LIMITS.writer.maxOutputTokens, p.output, fx);
      return { policy: POLICY, outputOnlyNanoGbp, targetExceeded: allocated + overrun + outputOnlyNanoGbp > limit };
    },
    preflightPipeline(writerModel, helperModel = env.GEMINI_HELPER_MODEL ?? STORY_BUDGET_ENV.GEMINI_HELPER_MODEL) {
      if (busy) fail("STORY_BUDGET_CONCURRENT_CALL");
      const writer = priceFor(writerModel);
      if (writer.tier !== "flash") fail("STORY_WRITER_FLASH_REQUIRED");
      const helper = priceFor(helperModel);
      if (helper.tier !== "helper") fail("STORY_HELPER_LITE_REQUIRED");
      // Complete selected planning/writer/critic/polish/recritic envelope and
      // THREE independent transport attempts per stage, with full input/caps.
      // At FX .85: £.12776996 selected / £.38330988 retries, NOT a 10p ceiling.
      selected = ["planning", "writer", "critic", "polish", "critic"].reduce((sum, stage) => {
        const p = stage === "writer" ? writer : helper;
        return checkedSum(sum, nanoGbp(STORY_INPUT_TOKEN_CEILING, p.input, fx) + nanoGbp(STORY_CALL_LIMITS[stage].maxOutputTokens, p.output, fx));
      }, 0);
      const report = { event: "story_budget_preflight", severity: selected * 3 + allocated + overrun > limit ? "warning" : "info", ...snapshot() };
      if (report.envelopeTargetExceeded) warn("selected_transport_envelope_above_target");
      return report;
    },
    async beforeAttempt(request, stage) {
      if (busy) fail("STORY_BUDGET_CONCURRENT_CALL");
      busy = true;
      try {
        const p = priceFor(request.model);
        const bound = boundRequestInput(request);
        const maxOutput = request.config?.maxOutputTokens;
        if (!integer(maxOutput) || maxOutput < 1 || !Object.hasOwn(STORY_CALL_LIMITS, stage) || maxOutput > STORY_CALL_LIMITS[stage].maxOutputTokens) fail("STORY_OUTPUT_TOKEN_LIMIT");
        if (stage === "writer" ? p.tier !== "flash" : p.tier !== "helper") fail(stage === "writer" ? "STORY_WRITER_FLASH_REQUIRED" : "STORY_HELPER_LITE_REQUIRED");
        if (request.config?.thinkingConfig?.thinkingLevel !== p.thinkingLevel || request.config?.thinkingConfig?.thinkingBudget !== undefined) fail("STORY_BUDGET_UNSUPPORTED_REQUEST");
        const cost = nanoGbp(bound, p.input, fx) + nanoGbp(maxOutput, p.output, fx);
        if (!integer(cost)) fail("STORY_BUDGET_STATE_INVALID");
        const next = checkedSum(allocated, cost);
        // Failed/uncertain writes abort BEFORE provider dispatch, never skip CAS.
        const receipt = await reserve({ previousNanoGbp: allocated, allocatedNanoGbp: next, ceilingNanoGbp: limit, stage });
        allocated = next; attempts++; unknown++;
        if (allocated + overrun > limit) warn("story_target_exceeded");
        const call = { usageKnown: false, usageExceededEnvelope: false };
        let observed = false, reconciled = false, finishing;
        return {
          async finish(response) {
            if (finishing) return finishing;
            finishing = (async () => {
              if (!observed) {
                observed = true;
                const u = response?.usageMetadata;
                const prompt = u?.promptTokenCount, thoughts = u?.thoughtsTokenCount, candidates = u?.candidatesTokenCount;
                if (integer(prompt) && integer(thoughts) && integer(candidates) && integer(thoughts + candidates)
                    && integer(input + prompt) && integer(thinking + thoughts) && integer(output + candidates)) {
                  Object.assign(call, { inputTokens: prompt, thinkingTokens: thoughts, outputTokens: candidates, usageKnown: true,
                    actualEstimatedNanoGbp: nanoGbp(prompt, p.input, fx) + nanoGbp(thoughts + candidates, p.output, fx) });
                  unknown--; input += prompt; thinking += thoughts; output += candidates; actual += call.actualEstimatedNanoGbp;
                  call.usageExceededEnvelope = prompt > bound || thoughts + candidates > maxOutput;
                  if (call.usageExceededEnvelope) overrun += Math.max(0, call.actualEstimatedNanoGbp - cost);
                }
                // Never release reservations, including missing usage/cancellation.
                addSpend(cost / NANO / fx);
                // Detailed token telemetry is informational; warning events above
                // contain only costs/counts, never tokens/identity/request text.
                log({ event: "story_token_cost", severity: "INFO",
                  stage, model: request.model, ...snapshot(), usageKnown: call.usageKnown,
                  inputTokenUpperBound: bound, combinedOutputTokenCap: maxOutput, usageExceededEnvelope: call.usageExceededEnvelope });
                if (call.usageExceededEnvelope || allocated + overrun > limit) warn(call.usageExceededEnvelope ? "provider_usage_envelope_exceeded" : "story_target_exceeded");
              }
              if (!reconciled) {
                // Settlement is idempotent and uses the ORIGINAL trusted receipt.
                // Only persistence/security conflicts can throw, never cost targets.
                if (reserve.reconcileUsage) await reserve.reconcileUsage(receipt, call);
                else if (call.usageExceededEnvelope) await reserve.reconcileBreach?.(receipt, { actualEstimatedNanoGbp: call.actualEstimatedNanoGbp });
                reconciled = true;
              }
            })();
            try { return await finishing; } finally { finishing = undefined; }
          },
        };
      } finally { busy = false; }
    },
  };
}

// Finite jobs straddle at most one UTC month boundary. Reject corrupt maps;
// never move historical spend into a new month or reset a resumed allocation.
function monthAllocations(budget, currentMonth) {
  if (budget.monthKey !== undefined && !month(budget.monthKey)) fail("STORY_BUDGET_STATE_INVALID");
  const amounts = { ...(budget.monthAllocationsNanoGbp || (budget.allocatedNanoGbp ? { [budget.monthKey]: budget.allocatedNanoGbp } : {})) };
  if (Object.keys(amounts).length > 2 || Object.entries(amounts).some(([key, value]) => !month(key) || !integer(value))
    || Object.values(amounts).reduce((sum, value) => sum + value, 0) !== (budget.allocatedNanoGbp ?? 0)) fail("STORY_BUDGET_STATE_INVALID");
  if (!Object.hasOwn(amounts, currentMonth) && Object.keys(amounts).length >= 2) fail("STORY_BUDGET_STATE_INVALID");
  return amounts;
}

/** Cost flags are migrated ONLY inside private cost ledgers. Lease/status,
 * owner/environment fences and account-deletion tombstones remain mandatory.
 */
export function createJobCostReservation({ db, jobId, workerId, environment, now = Date.now, logger = record => console.log(JSON.stringify(record)) }) {
  const receipts = new WeakSet();
  const monthlyWarning = record => {
    try { Promise.resolve(logger({ event: "story.cost_warning", severity: "WARNING", policy: POLICY,
      reason: "utc_month_target_exceeded", ...record })).catch(() => {}); } catch { /* Logging cannot undo committed accounting. */ }
  };
  const reserve = async ({ previousNanoGbp, allocatedNanoGbp, ceilingNanoGbp, stage }) => {
    const receipt = await db.runTransaction(async tx => {
      const ref = db.collection("jobs").doc(jobId); const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() : null;
      if (!d || (d.environment || "production") !== environment || d.status !== "running" || d.workerId !== workerId || Number(d.leaseUntil || 0) <= now()) fail("JOB_LEASE_LOST");
      const budget = d.storyCostBudget || {};
      if (!integer(previousNanoGbp) || !integer(allocatedNanoGbp) || !integer(ceilingNanoGbp) || ceilingNanoGbp < 1 || ceilingNanoGbp > Math.floor(STORY_MAX_GBP * NANO)
        || (budget.allocatedNanoGbp ?? 0) !== previousNanoGbp || allocatedNanoGbp <= previousNanoGbp) fail("STORY_BUDGET_STATE_CONFLICT");
      assertUid(d.uid);
      const monthKey = new Date(now()).toISOString().slice(0, 7);
      const amounts = monthAllocations(budget, monthKey);
      if ((await tx.get(db.collection("accountDeletions").doc(d.uid))).exists) fail("ACCOUNT_DELETING");
      const monthlyRef = db.collection("users").doc(d.uid).collection("aiCostBudgets").doc(`${environment}-${monthKey}`);
      const monthly = await tx.get(monthlyRef); const monthlyBudget = monthly.exists ? monthly.data() : {};
      const previousMonthly = monthly.exists ? monthlyBudget.allocatedNanoGbp : 0;
      const delta = allocatedNanoGbp - previousNanoGbp;
      if (!integer(previousMonthly) || !integer(delta)) fail("STORY_BUDGET_STATE_INVALID");
      const nextMonthly = checkedSum(previousMonthly, delta);
      if (!liability(budget.usageOverrunNanoGbp ?? 0) || !liability(monthlyBudget.usageOverrunNanoGbp ?? 0)) fail("STORY_BUDGET_STATE_INVALID");
      amounts[monthKey] = checkedSum(amounts[monthKey] || 0, delta);
      const attempt = String(allocatedNanoGbp);
      const attemptUsage = { ...(budget.attemptUsage || {}) };
      if (Object.hasOwn(attemptUsage, attempt)) fail("STORY_BUDGET_STATE_CONFLICT");
      attemptUsage[attempt] = { monthKey, stage: stage || "unknown", reservedNanoGbp: delta, usageKnown: false, settled: false };
      const counters = ledgerCounters(budget, monthlyBudget);
      // Failed/refunded stories do NOT refund allocations. Crossing £.10/£3
      // persists warning state and honest liability, never a blocked flag.
      tx.set(monthlyRef, { version: 2, policy: POLICY, blocked: false, monthKey, environment,
        allocatedNanoGbp: nextMonthly, ceilingNanoGbp: MONTHLY_STORY_MAX_NANO_GBP,
        estimatedLiabilityNanoGbp: nextMonthly + (monthlyBudget.usageOverrunNanoGbp || 0),
        targetExceeded: nextMonthly + (monthlyBudget.usageOverrunNanoGbp || 0) > MONTHLY_STORY_MAX_NANO_GBP,
        ...counters.monthly, attempts: counters.monthly.attempts + 1, unknownUsageAttempts: counters.monthly.unknownUsageAttempts + 1, updatedAt: now() }, { merge: true });
      tx.update(ref, { storyCostBudget: { ...budget, version: 2, policy: POLICY, blocked: false,
        monthKey: budget.monthKey || monthKey, monthAllocationsNanoGbp: amounts, allocatedNanoGbp, ceilingNanoGbp,
        estimatedLiabilityNanoGbp: allocatedNanoGbp + (budget.usageOverrunNanoGbp || 0), targetExceeded: allocatedNanoGbp + (budget.usageOverrunNanoGbp || 0) > ceilingNanoGbp,
        ...counters.job, attempts: counters.job.attempts + 1, unknownUsageAttempts: counters.job.unknownUsageAttempts + 1, attemptUsage }, updatedAt: now() });
      return { receipt: Object.freeze({ uid: d.uid, monthKey, attempt, reservedNanoGbp: delta, allocatedNanoGbp }),
        monthlyLiabilityNanoGbp: nextMonthly + (monthlyBudget.usageOverrunNanoGbp || 0) };
    }, { maxAttempts: 3 });
    receipts.add(receipt.receipt);
    if (receipt.monthlyLiabilityNanoGbp > MONTHLY_STORY_MAX_NANO_GBP) monthlyWarning({ targetNanoGbp: MONTHLY_STORY_MAX_NANO_GBP,
      estimatedLiabilityNanoGbp: receipt.monthlyLiabilityNanoGbp });
    return receipt.receipt;
  };
  const settle = async (receipt, usage, breachOnly = false) => {
    if (!receipt || !receipts.has(receipt) || (usage.usageKnown && !liability(usage.actualEstimatedNanoGbp))) fail("STORY_BUDGET_STATE_INVALID");
    return db.runTransaction(async tx => {
      const ref = db.collection("jobs").doc(jobId); const snap = await tx.get(ref);
      if (!snap.exists) return; // Deletion must never recreate personal data.
      const d = snap.data();
      if (d.uid !== receipt.uid || (d.environment || "production") !== environment) fail("STORY_BUDGET_STATE_CONFLICT");
      if ((await tx.get(db.collection("accountDeletions").doc(receipt.uid))).exists) return;
      const budget = d.storyCostBudget || {}; const amounts = monthAllocations(budget, receipt.monthKey);
      if ((budget.allocatedNanoGbp ?? 0) < receipt.allocatedNanoGbp || (amounts[receipt.monthKey] || 0) < receipt.reservedNanoGbp) fail("STORY_BUDGET_STATE_CONFLICT");
      const monthlyRef = db.collection("users").doc(receipt.uid).collection("aiCostBudgets").doc(`${environment}-${receipt.monthKey}`);
      const monthly = await tx.get(monthlyRef); if (!monthly.exists) fail("STORY_BUDGET_STATE_CONFLICT");
      const monthlyBudget = monthly.data();
      if (!integer(monthlyBudget.allocatedNanoGbp) || monthlyBudget.allocatedNanoGbp < amounts[receipt.monthKey]
        || !liability(budget.usageOverrunNanoGbp ?? 0) || !liability(monthlyBudget.usageOverrunNanoGbp ?? 0)) fail("STORY_BUDGET_STATE_INVALID");
      const breaches = budget.usageBreaches || {};
      const attemptUsage = { ...(budget.attemptUsage || {}) }; const previous = attemptUsage[receipt.attempt];
      if (!previous || previous.reservedNanoGbp !== receipt.reservedNanoGbp || previous.monthKey !== receipt.monthKey) fail("STORY_BUDGET_STATE_CONFLICT");
      const record = { ...previous, settled: true, usageKnown: usage.usageKnown === true, usageExceededEnvelope: usage.usageExceededEnvelope === true };
      if (record.usageKnown) record.actualEstimatedNanoGbp = usage.actualEstimatedNanoGbp;
      if (!breachOnly && record.usageKnown) for (const key of ["inputTokens", "thinkingTokens", "outputTokens"]) {
        if (!integer(usage[key])) fail("STORY_BUDGET_STATE_INVALID"); record[key] = usage[key];
      }
      if (previous.settled) {
        if (JSON.stringify(previous) !== JSON.stringify(record)) fail("STORY_BUDGET_STATE_CONFLICT");
        return; // Idempotent after an ambiguous successful commit.
      }
      const extra = record.usageExceededEnvelope ? Math.max(0, usage.actualEstimatedNanoGbp - receipt.reservedNanoGbp) : 0;
      const jobOverrun = (budget.usageOverrunNanoGbp || 0) + extra;
      const monthlyOverrun = (monthlyBudget.usageOverrunNanoGbp || 0) + extra;
      const counters = ledgerCounters(budget, monthlyBudget);
      for (const row of [counters.job, counters.monthly]) if (record.usageKnown) {
        if (row.unknownUsageAttempts < 1) fail("STORY_BUDGET_STATE_CONFLICT");
        row.unknownUsageAttempts--; row.actualEstimatedNanoGbp += usage.actualEstimatedNanoGbp;
        for (const key of ["inputTokens", "thinkingTokens", "outputTokens"]) row[key] = checkedSum(row[key], record[key] || 0);
      }
      attemptUsage[receipt.attempt] = record;
      // Settlement is independent of terminal status/current worker lease:
      // a dispatched provider result may arrive after cancellation/replacement.
      tx.update(monthlyRef, { policy: POLICY, blocked: false, usageOverrunNanoGbp: monthlyOverrun, ...counters.monthly,
        estimatedLiabilityNanoGbp: monthlyBudget.allocatedNanoGbp + monthlyOverrun,
        targetExceeded: monthlyBudget.allocatedNanoGbp + monthlyOverrun > MONTHLY_STORY_MAX_NANO_GBP, updatedAt: now() });
      tx.update(ref, { storyCostBudget: { ...budget, policy: POLICY, blocked: false, usageOverrunNanoGbp: jobOverrun, ...counters.job,
        estimatedLiabilityNanoGbp: budget.allocatedNanoGbp + jobOverrun,
        targetExceeded: budget.allocatedNanoGbp + jobOverrun > (budget.ceilingNanoGbp || Math.floor(STORY_MAX_GBP * NANO)), attemptUsage,
        ...(record.usageExceededEnvelope ? { usageBreaches: { ...breaches, [receipt.attempt]: { monthKey: receipt.monthKey, reservedNanoGbp: receipt.reservedNanoGbp, actualEstimatedNanoGbp: usage.actualEstimatedNanoGbp } } } : {}) }, updatedAt: now() });
      return monthlyBudget.allocatedNanoGbp + monthlyOverrun;
    }, { maxAttempts: 3 }).then(monthlyLiabilityNanoGbp => {
      if (monthlyLiabilityNanoGbp > MONTHLY_STORY_MAX_NANO_GBP) monthlyWarning({ targetNanoGbp: MONTHLY_STORY_MAX_NANO_GBP,
        estimatedLiabilityNanoGbp: monthlyLiabilityNanoGbp });
    });
  };
  reserve.reconcileUsage = (receipt, usage) => settle(receipt, usage);
  // Compatibility with callers holding the original trusted per-attempt receipt.
  reserve.reconcileBreach = (receipt, { actualEstimatedNanoGbp }) => settle(receipt,
    { usageKnown: true, usageExceededEnvelope: true, actualEstimatedNanoGbp }, true);
  return reserve;
}

function ledgerCounters(job, monthly) {
  const counters = budget => {
    const row = Object.fromEntries(["attempts", "unknownUsageAttempts", "inputTokens", "thinkingTokens", "outputTokens", "actualEstimatedNanoGbp"].map(key => [key, budget[key] ?? 0]));
    if ([row.attempts, row.unknownUsageAttempts, row.inputTokens, row.thinkingTokens, row.outputTokens].some(v => !integer(v))
      || row.unknownUsageAttempts > row.attempts || !liability(row.actualEstimatedNanoGbp)) fail("STORY_BUDGET_STATE_INVALID");
    return row;
  };
  return { job: counters(job), monthly: counters(monthly) };
}
