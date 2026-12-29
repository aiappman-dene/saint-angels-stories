import { STORY_BUDGET_ENV, STORY_MODEL_PRICES, STORY_INPUT_TOKEN_CEILING, STORY_MAX_GBP, STORY_CALL_LIMITS, MONTHLY_STORY_MAX_NANO_GBP } from "../config/story-budget.js";
import { addSpend } from "../middleware/budget-guard.js";
import { assertUid } from "./security-contracts.js";

const NANO = 1e9;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const integer = value => Number.isSafeInteger(value) && value >= 0;
const liability = value => typeof value === "number" && Number.isFinite(value) && value >= 0;
const month = value => typeof value === "string" && /^\d{4}-(?:0[1-9]|1[0-2])$/u.test(value);
const nanoGbp = (tokens, rate, fx) => Math.ceil(tokens * rate * fx * 1000);

/** A conservative byte-based upper estimate, NEVER chars/4 or an English-only
 * heuristic. Includes system/schema/config/contents and 1024 framing tokens.
 * Text-only, one candidate, no tools/cache/grounding/media: reject extensions.
 * This is a software envelope, not a provider tokenizer or an invoice guarantee.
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

/** Durable callbacks reserve BEFORE network. Ambiguous/missing usage retains the
 * full reservation. Crashes can waste allocation but cannot replenish it. Each
 * retry needs its own reservation. State is trusted server data, never payload.
 */
export function createStoryBudget({ env = process.env, now = Date.now, state = {}, reserve = async () => {}, logger = record => console.log(JSON.stringify(record)) } = {}) {
  const cap = Number(env.AI_STORY_MAX_GBP ?? STORY_BUDGET_ENV.AI_STORY_MAX_GBP);
  const fx = Number(env.AI_GBP_PER_USD ?? STORY_BUDGET_ENV.AI_GBP_PER_USD);
  const validUntil = Date.parse(`${env.AI_PRICE_VALID_UNTIL || STORY_BUDGET_ENV.AI_PRICE_VALID_UNTIL}T00:00:00Z`);
  if (!(cap > 0 && cap <= STORY_MAX_GBP) || !(fx >= 0.85 && fx <= 10) || !Number.isFinite(validUntil) || validUntil > Date.parse('2027-01-26T00:00:00Z')) fail("STORY_BUDGET_CONFIG_INVALID");
  const limit = Math.floor(cap * NANO);
  let allocated = state.allocatedNanoGbp ?? 0;
  let overrun = state.usageOverrunNanoGbp ?? 0;
  let blocked = state.blocked === true;
  if (!integer(allocated) || allocated > limit || !liability(overrun)) fail("STORY_BUDGET_STATE_INVALID");
  const calls = []; let busy = false;
  const priceFor = model => {
    if (now() >= validUntil) fail("STORY_PRICING_REVIEW_REQUIRED");
    if ((env.GOOGLE_CLOUD_LOCATION || "global") !== "global") fail("STORY_PRICING_REGION_UNREVIEWED");
    const price = typeof model === "string" && Object.hasOwn(STORY_MODEL_PRICES, model) ? STORY_MODEL_PRICES[model] : null;
    if (!price) fail("STORY_MODEL_UNPRICED");
    return price;
  };
  const snapshot = () => ({ version: 1, allocatedNanoGbp: allocated, estimatedGbpCost: allocated / NANO, ceilingGbp: cap, gbpPerUsdAssumption: fx,
    blocked, usageOverrunNanoGbp: overrun, estimatedLiabilityGbp: (allocated + overrun) / NANO,
    actualEstimatedGbpCost: calls.reduce((sum, c) => sum + (c.actualEstimatedNanoGbp || 0), 0) / NANO,
    inputTokens: calls.reduce((sum, c) => sum + (c.inputTokens || 0), 0), thinkingTokens: calls.reduce((sum, c) => sum + (c.thinkingTokens || 0), 0), outputTokens: calls.reduce((sum, c) => sum + (c.outputTokens || 0), 0),
    unknownUsageAttempts: calls.filter(c => c.usageKnown !== true).length, attempts: calls.length });
  return {
    snapshot,
    preflightWriter(model) {
      if (blocked) fail("STORY_COST_BLOCKED");
      const p = priceFor(model);
      if (p.tier !== "flash") fail("STORY_WRITER_FLASH_REQUIRED");
      // Preserve the complete 750–1050-unit multilingual story contract. Do not
      // silently shrink it to fit a misleading successful budget simulation.
      if (nanoGbp(STORY_CALL_LIMITS.writer.maxOutputTokens, p.output, fx) > limit - allocated) fail("STORY_BUDGET_INFEASIBLE");
    },
    preflightPipeline(writerModel, helperModel = env.GEMINI_HELPER_MODEL ?? STORY_BUDGET_ENV.GEMINI_HELPER_MODEL) {
      if (blocked) fail("STORY_COST_BLOCKED");
      if (busy) fail("STORY_BUDGET_CONCURRENT_CALL");
      const writer = priceFor(writerModel);
      if (writer.tier !== "flash") fail("STORY_WRITER_FLASH_REQUIRED");
      const helper = priceFor(helperModel);
      if (helper.tier !== "helper") fail("STORY_HELPER_LITE_REQUIRED");
      // Screen BEFORE planning/provider/memory work: the writer-only check is
      // NOT a full-story affordability promise. Include the selected complete
      // planning/writer/critic + eligible one-polish/recritic branch and each
      // call's full input envelope. Recritic reuses the real critic cap. At
      // £0.055 mandatory/selected output-only (£0.0419509/£0.0525674) fit,
      // but mandatory/selected full-input (£0.10044178/£0.12776996) do not.
      // This is admission only, not a reservation or permission to skip gates.
      // Each actual attempt/retry still needs its own durable beforeAttempt.
      const stages = ["planning", "writer", "critic", "polish", "critic"];
      const complete = stages.reduce((sum, stage) => {
        const p = stage === "writer" ? writer : helper;
        return sum + nanoGbp(STORY_INPUT_TOKEN_CEILING, p.input, fx)
          + nanoGbp(STORY_CALL_LIMITS[stage].maxOutputTokens, p.output, fx);
      }, 0);
      if (!integer(complete) || complete > limit - allocated) fail("STORY_BUDGET_INFEASIBLE");
    },
    async beforeAttempt(request, stage) {
      if (blocked) fail("STORY_COST_BLOCKED");
      if (busy) fail("STORY_BUDGET_CONCURRENT_CALL");
      busy = true;
      try {
        const p = priceFor(request.model);
        const bound = boundRequestInput(request);
        const maxOutput = request.config?.maxOutputTokens;
        if (!integer(maxOutput) || maxOutput < 1 || !Object.hasOwn(STORY_CALL_LIMITS, stage) || maxOutput > STORY_CALL_LIMITS[stage].maxOutputTokens) fail("STORY_OUTPUT_TOKEN_LIMIT");
        const cost = nanoGbp(bound, p.input, fx) + nanoGbp(maxOutput, p.output, fx);
        if (!integer(cost) || allocated + cost > limit) fail("STORY_COST_LIMIT");
        const next = allocated + cost;
        // The callback must atomically compare the trusted persisted allocation.
        // Failed/uncertain writes abort before a provider request can be made.
        const receipt = await reserve({ previousNanoGbp: allocated, allocatedNanoGbp: next, ceilingNanoGbp: limit, stage });
        allocated = next;
        const call = { stage, model: request.model, bound, maxOutput, cost, usageKnown: false };
        calls.push(call);
        let observed = false; let reconciled = false; let finishing;
        return {
          async finish(response) {
            if (finishing) return finishing;
            finishing = (async () => {
              if (!observed) {
                observed = true;
                const u = response?.usageMetadata;
                const prompt = u?.promptTokenCount, thoughts = u?.thoughtsTokenCount, output = u?.candidatesTokenCount;
                if (integer(prompt) && integer(thoughts) && integer(output)) {
                  call.inputTokens = prompt; call.thinkingTokens = thoughts; call.outputTokens = output;
                  call.usageKnown = true;
                  call.actualEstimatedNanoGbp = nanoGbp(prompt, p.input, fx) + nanoGbp(thoughts + output, p.output, fx);
                  if (prompt > bound || thoughts + output > maxOutput) {
                    // Keep the allocation truthful; separately retain uncapped
                    // estimated liability and poison job/month before acceptance.
                    blocked = true; call.usageExceededEnvelope = true;
                    overrun += Math.max(0, call.actualEstimatedNanoGbp - cost);
                  }
                }
                // Never release reservations, even on death or unknown usage.
                addSpend(cost / NANO / fx);
                logger({ event: "story_token_cost", stage, model: request.model, ...snapshot(), usageKnown: call.usageKnown,
                  inputTokenUpperBound: bound, combinedOutputTokenCap: maxOutput, usageExceededEnvelope: call.usageExceededEnvelope === true });
              }
              if (call.usageExceededEnvelope) {
                // Failed persistence remains retryable with the ORIGINAL receipt
                // and usage, including finish() from an error/cancellation path.
                if (!reconciled) {
                  await reserve.reconcileBreach?.(receipt, { actualEstimatedNanoGbp: call.actualEstimatedNanoGbp });
                  reconciled = true;
                }
                fail("STORY_USAGE_ENVELOPE_EXCEEDED");
              }
            })();
            try { return await finishing; } finally { finishing = undefined; }
          },
        };
      } finally { busy = false; }
    },
  };
}

// A finite story job can straddle one UTC month boundary. Fail closed rather
// than grow its map indefinitely or move historical spend to a newer month.
function monthAllocations(budget, currentMonth) {
  if (budget.monthKey !== undefined && !month(budget.monthKey)) fail("STORY_BUDGET_STATE_INVALID");
  const amounts = { ...(budget.monthAllocationsNanoGbp || (budget.allocatedNanoGbp ? { [budget.monthKey]: budget.allocatedNanoGbp } : {})) };
  if (Object.keys(amounts).length > 2 || Object.entries(amounts).some(([key, value]) => !month(key) || !integer(value))
    || Object.values(amounts).reduce((sum, value) => sum + value, 0) !== (budget.allocatedNanoGbp ?? 0)) fail("STORY_BUDGET_STATE_INVALID");
  if (!Object.hasOwn(amounts, currentMonth) && Object.keys(amounts).length >= 2) fail("STORY_BUDGET_STATE_INVALID");
  return amounts;
}

/** Reservation tied to an active worker lease on the existing private job doc.
 * Full allocation survives worker crashes/redelivery; it is NOT reset at retry.
 * The returned receipt is trusted only by this factory, never by client input.
 */
export function createJobCostReservation({ db, jobId, workerId, environment, now = Date.now }) {
  const receipts = new WeakSet();
  const reserve = async ({ previousNanoGbp, allocatedNanoGbp, ceilingNanoGbp }) => {
    const receipt = await db.runTransaction(async tx => {
      const ref = db.collection("jobs").doc(jobId); const snap = await tx.get(ref);
      const d = snap.exists ? snap.data() : null;
      if (!d || (d.environment || "production") !== environment || d.status !== "running" || d.workerId !== workerId || Number(d.leaseUntil || 0) <= now()) fail("JOB_LEASE_LOST");
      const budget = d.storyCostBudget || {};
      if (budget.blocked === true) fail("STORY_COST_BLOCKED");
      if (!integer(previousNanoGbp) || !integer(allocatedNanoGbp) || !integer(ceilingNanoGbp) || ceilingNanoGbp > Math.floor(STORY_MAX_GBP * NANO)
        || (budget.allocatedNanoGbp ?? 0) !== previousNanoGbp || allocatedNanoGbp > ceilingNanoGbp) fail("STORY_BUDGET_STATE_CONFLICT");
      assertUid(d.uid);
      const monthKey = new Date(now()).toISOString().slice(0, 7);
      const amounts = monthAllocations(budget, monthKey);
      if ((await tx.get(db.collection("accountDeletions").doc(d.uid))).exists) fail("ACCOUNT_DELETING");
      const monthlyRef = db.collection("users").doc(d.uid).collection("aiCostBudgets").doc(`${environment}-${monthKey}`);
      const monthly = await tx.get(monthlyRef);
      const monthlyBudget = monthly.exists ? monthly.data() : {};
      if (monthlyBudget.blocked === true) fail("STORY_COST_BLOCKED");
      const previousMonthly = monthly.exists ? monthlyBudget.allocatedNanoGbp : 0;
      const delta = allocatedNanoGbp - previousNanoGbp;
      if (!integer(previousMonthly) || !integer(delta) || delta < 1 || previousMonthly + delta > MONTHLY_STORY_MAX_NANO_GBP) fail("STORY_MONTHLY_COST_LIMIT");
      amounts[monthKey] = (amounts[monthKey] || 0) + delta;
      // Failed stories/refunded credits do NOT refund provider allocation.
      tx.set(monthlyRef, { version: 1, monthKey, environment, allocatedNanoGbp: previousMonthly + delta, ceilingNanoGbp: MONTHLY_STORY_MAX_NANO_GBP, updatedAt: now() }, { merge: true });
      tx.update(ref, { storyCostBudget: { ...budget, version: 1, monthKey: budget.monthKey || monthKey, monthAllocationsNanoGbp: amounts, allocatedNanoGbp, ceilingNanoGbp }, updatedAt: now() });
      return Object.freeze({ uid: d.uid, monthKey, attempt: String(allocatedNanoGbp), reservedNanoGbp: delta, allocatedNanoGbp });
    }, { maxAttempts: 3 });
    receipts.add(receipt);
    return receipt;
  };
  reserve.reconcileBreach = async (receipt, { actualEstimatedNanoGbp }) => {
    if (!receipt || !receipts.has(receipt) || !liability(actualEstimatedNanoGbp)) fail("STORY_BUDGET_STATE_INVALID");
    return db.runTransaction(async tx => {
      const ref = db.collection("jobs").doc(jobId); const snap = await tx.get(ref);
      // Deletion must never recreate a job, monthly ledger or personal data.
      if (!snap.exists) return;
      const d = snap.data();
      if (d.uid !== receipt.uid || (d.environment || "production") !== environment) fail("STORY_BUDGET_STATE_CONFLICT");
      if ((await tx.get(db.collection("accountDeletions").doc(receipt.uid))).exists) return;
      const budget = d.storyCostBudget || {};
      const amounts = monthAllocations(budget, receipt.monthKey);
      if ((budget.allocatedNanoGbp ?? 0) < receipt.allocatedNanoGbp || (amounts[receipt.monthKey] || 0) < receipt.reservedNanoGbp) fail("STORY_BUDGET_STATE_CONFLICT");
      const monthlyRef = db.collection("users").doc(receipt.uid).collection("aiCostBudgets").doc(`${environment}-${receipt.monthKey}`);
      const monthly = await tx.get(monthlyRef);
      if (!monthly.exists) fail("STORY_BUDGET_STATE_CONFLICT");
      const monthlyBudget = monthly.data();
      if (!integer(monthlyBudget.allocatedNanoGbp) || monthlyBudget.allocatedNanoGbp < amounts[receipt.monthKey]
        || !liability(budget.usageOverrunNanoGbp ?? 0) || !liability(monthlyBudget.usageOverrunNanoGbp ?? 0)) fail("STORY_BUDGET_STATE_INVALID");
      const breaches = budget.usageBreaches || {};
      if (Object.hasOwn(breaches, receipt.attempt)) {
        if (breaches[receipt.attempt].actualEstimatedNanoGbp !== actualEstimatedNanoGbp || !budget.blocked || !monthlyBudget.blocked) fail("STORY_BUDGET_STATE_CONFLICT");
        return; // Idempotent even after an ambiguous successful commit.
      }
      const extra = Math.max(0, actualEstimatedNanoGbp - receipt.reservedNanoGbp);
      const jobOverrun = (budget.usageOverrunNanoGbp || 0) + extra;
      const monthlyOverrun = (monthlyBudget.usageOverrunNanoGbp || 0) + extra;
      // Deliberately independent of status, worker and lease: a reserved attempt
      // can settle after cancellation, terminalization or worker replacement.
      tx.update(monthlyRef, { blocked: true, usageOverrunNanoGbp: monthlyOverrun,
        estimatedLiabilityNanoGbp: monthlyBudget.allocatedNanoGbp + monthlyOverrun, updatedAt: now() });
      tx.update(ref, { storyCostBudget: { ...budget, blocked: true, usageOverrunNanoGbp: jobOverrun,
        estimatedLiabilityNanoGbp: budget.allocatedNanoGbp + jobOverrun,
        usageBreaches: { ...breaches, [receipt.attempt]: { monthKey: receipt.monthKey, reservedNanoGbp: receipt.reservedNanoGbp, actualEstimatedNanoGbp } } }, updatedAt: now() });
    }, { maxAttempts: 3 });
  };
  return reserve;
}
