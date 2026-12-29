import crypto from "node:crypto";
import { GOOGLE_PLAY_SKUS, assertBillingEnvironment, billingEnvironment, billingRecoveryShard, classifyRtdnEvent, parseRtdnEnvelope } from "./google-play-billing.js";
import { purchaseTokenHash, subscriptionDetails, productDetails, assertOwner, assertBinding, processRtdnPurchase, googlePlayOrderRef, googlePlayOrderKey, assertGooglePlayOrder, reconcileGooglePlayVoidedPurchase } from "./google-play-entitlements.js";

export const BILLING_RECOVERY_DEFAULTS = Object.freeze({ limit: 20, concurrency: 4, maxAttempts: 8, leaseMs: 60000, baseRetryMs: 1000, maxRetryMs: 3600000, budgetMs: 25000, providerTimeoutMs: 15000 });
const TERMINAL = new Set(["complete", "canceled", "review_required"]);
const MAX_ATTEMPTS = BILLING_RECOVERY_DEFAULTS.maxAttempts;
const validId = value => typeof value === "string" && value.length > 0 && !value.includes("/");

export function classifyBillingProviderError(error) {
  const status = Number(error?.status || error?.response?.status || 0);
  const code = String(error?.code || error?.message || "PROVIDER_ACTION_FAILED");
  if (status === 409) return { retryable: true, code: "PROVIDER_CONFLICT" };
  if ([408, 425, 429].includes(status) || status >= 500) return { retryable: true, code: `HTTP_${status}` };
  if (status >= 400 && status < 500) return { retryable: false, code: `HTTP_${status}` };
  if (/MISMATCH|INVALID|DURABLE_GRANT_MISSING|BINDING_MISSING|NOT_PURCHASED|NOT_ACTIVE|OWNER_UNKNOWN|PURCHASE_REVOKED|REVIEW_DEADLINE/.test(code)) return { retryable: false, code: "INTEGRITY_OR_PURCHASE_INVALID" };
  // Never persist raw provider error messages: they may contain a token/URL.
  return { retryable: true, code: "PROVIDER_UNAVAILABLE" };
}

export function billingRetryDelay(attempt, actionKey) {
  const exponential = Math.min(BILLING_RECOVERY_DEFAULTS.maxRetryMs, BILLING_RECOVERY_DEFAULTS.baseRetryMs * 2 ** Math.max(0, Math.min(30, attempt - 1)));
  // Deterministic positive jitter, capped at the configured maximum.
  return Math.min(BILLING_RECOVERY_DEFAULTS.maxRetryMs, exponential + billingRecoveryShard(actionKey) * 10);
}

function validateReceipt(actionKey, data) {
  if (!validId(data.uid) || !validId(data.tokenHash) || !validId(data.grantEventKey) || typeof data.packageName !== "string" || !data.packageName) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
  if (!Number.isSafeInteger(Number(data.attempts || 0)) || Number(data.attempts || 0) < 0 || !Number.isFinite(Number(data.nextAttemptAt || 0)) || !Number.isFinite(Number(data.leaseUntil || 0))) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
  if (actionKey !== `${data.tokenHash}-${data.kind}`) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
  if (!((data.kind === "acknowledge" && data.productId === GOOGLE_PLAY_SKUS.subscription) || (data.kind === "consume" && data.productId === GOOGLE_PLAY_SKUS.topup))) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
}

async function receiptInTransaction(tx, db, data, environment) {
  const [token, grant, deletion] = await Promise.all([
    tx.get(db.collection("googlePlayPurchaseTokens").doc(data.tokenHash)),
    tx.get(db.collection("googlePlayEntitlements").doc(data.grantEventKey)),
    tx.get(db.collection("accountDeletions").doc(data.uid)),
  ]);
  if (deletion.exists) return { canceled: true, reason: "account_deleted" };
  if (token.exists) assertBillingEnvironment(token.data(), environment);
  if (token.data()?.accountDeleted) return { canceled: true, reason: "account_deleted" };
  if (!token.exists || !grant.exists || grant.data()?.uid !== data.uid) throw new Error("GOOGLE_PLAY_DURABLE_GRANT_MISSING");
  assertBillingEnvironment(token.data(), environment); assertBillingEnvironment(grant.data(), environment);
  assertOwner(token.data(), data.uid, data.packageName, data.productId);
  if (grant.data().tokenHash !== data.tokenHash && data.kind !== "acknowledge") throw new Error("GOOGLE_PLAY_GRANT_TOKEN_MISMATCH");
  if (grant.data().productId && grant.data().productId !== data.productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  if (token.data().supersededBy) return { canceled: true, reason: "superseded" };
  if (data.kind === "acknowledge" && data.orderId && token.data().lastSuccessfulOrderId && data.orderId !== token.data().lastSuccessfulOrderId) return { canceled: true, reason: "superseded_order" };
  const orderId = data.orderId || grant.data().orderId || token.data().lastSuccessfulOrderId;
  const order = orderId ? await tx.get(googlePlayOrderRef(db, environment, data.packageName, orderId)) : null;
  if (order?.data()?.accountDeleted) return { canceled: true, reason: "account_deleted" };
  if (order?.exists) assertGooglePlayOrder(order.data(), { uid: data.uid, environment, packageName: data.packageName, productId: data.productId, orderId });
  if (token.data().revoked || token.data().refundReviewRequired || token.data().refundOrderUnknown || ["revoked", "expired", "partial_review", "unresolved_void"].includes(order?.data()?.state)) return { canceled: true, reason: "purchase_revoked" };
  return { token: token.data() };
}

async function providerState(action, playApi, signal) {
  const options = { signal };
  if (action.kind === "acknowledge") {
    const details = subscriptionDetails(await playApi.getSubscription(action.packageName, action.purchaseToken, options));
    if (action.environment === "staging" && !details.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_INVALID");
    assertBinding(details, action.token, action.uid, action.token.accountId);
    if (action.orderId && action.orderId !== details.orderId) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
    if (details.acknowledged) return true;
    if (!["SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_CANCELED", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD"].includes(details.state) || details.expiryMillis <= Date.now()) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_NOT_ACTIVE");
    return false;
  }
  const details = productDetails(await playApi.getProduct(action.packageName, action.productId, action.purchaseToken, options), action.productId);
  if (action.environment === "staging" && !details.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_INVALID");
  assertBinding(details, action.token, action.uid, action.token.accountId);
  if (details.purchaseState !== 0) throw new Error("GOOGLE_PLAY_PRODUCT_NOT_PURCHASED");
  return details.consumptionState === 1;
}

// Low-level entry point for already-authorized direct verification or manual
// recovery. The unattended executor below enforces the disabled guard and due
// schedule. Immediate legacy retries remain bounded by the same attempt cap.
export async function executeGooglePlayProviderAction({ db, actionKey, playApi, environment = billingEnvironment(), now = Date.now(), respectSchedule = true, providerTimeoutMs = BILLING_RECOVERY_DEFAULTS.providerTimeoutMs }) {
  environment = billingEnvironment(environment);
  if (!validId(actionKey) || !Number.isFinite(now) || !Number.isInteger(providerTimeoutMs) || providerTimeoutMs < 1 || providerTimeoutMs > 15000) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
  const ref = db.collection("googlePlayProviderActions").doc(actionKey);
  const leaseId = crypto.randomUUID();
  const claimedAt = Date.now();
  const action = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const data = snap.data();
    assertBillingEnvironment(data, environment);
    if (TERMINAL.has(data.state)) return null;
    if (!["pending", "in_flight"].includes(data.state)) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
    if (data.state === "in_flight" && Number(data.leaseUntil) > now) return null;
    if (respectSchedule && data.state === "pending" && Number(data.nextAttemptAt || 0) > now) return null;
    let receipt;
    try {
      validateReceipt(actionKey, data);
      receipt = await receiptInTransaction(tx, db, data, environment);
      if (!receipt.canceled && (typeof data.purchaseToken !== "string" || !data.purchaseToken || purchaseTokenHash(data.purchaseToken) !== data.tokenHash)) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
    } catch (error) {
      if (classifyBillingProviderError(error).retryable) throw error;
      tx.set(ref, { state: "review_required", reason: "integrity_failure", lastError: classifyBillingProviderError(error).code, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true });
      return { validationError: error.message };
    }
    if (receipt.canceled) {
      tx.set(ref, { state: "canceled", reason: receipt.reason, purchaseToken: null, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true }); return null;
    }
    if (Number(data.attempts || 0) >= MAX_ATTEMPTS) {
      tx.set(ref, { state: "review_required", reason: "max_attempts", leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true }); return null;
    }
    const attempts = Number(data.attempts || 0) + 1;
    tx.set(ref, { environment, recoveryShard: billingRecoveryShard(actionKey), state: "in_flight", leaseId, leaseUntil: now + BILLING_RECOVERY_DEFAULTS.leaseMs, recoveryAt: now + BILLING_RECOVERY_DEFAULTS.leaseMs, attempts, updatedAt: now }, { merge: true });
    return { ...data, environment, attempts, token: receipt.token };
  });
  if (action?.validationError) throw new Error(action.validationError);
  if (!action) {
    const snap = await ref.get(); const data = snap.data();
    return { providerActionPending: !!data && !["complete", "canceled"].includes(data.state), state: data?.state || "missing" };
  }
  // Fence again after a slow read before issuing a provider mutation. Provider
  // requests cannot be atomic with account deletion; no local timer is assumed.
  const controller = new AbortController();
  const fence = async () => db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (controller.signal.aborted || !snap.exists || snap.data().leaseId !== leaseId || snap.data().state !== "in_flight" || Number(snap.data().leaseUntil) <= now + Date.now() - claimedAt) throw new Error("GOOGLE_PLAY_LEASE_LOST");
    assertBillingEnvironment(snap.data(), environment);
    const receipt = await receiptInTransaction(tx, db, action, environment);
    if (receipt.canceled) throw new Error("GOOGLE_PLAY_ACCOUNT_OR_TOKEN_DELETED");
  });
  let timer;
  const perform = async () => {
    if (await providerState(action, playApi, controller.signal)) return;
    await fence();
    if (controller.signal.aborted) throw new Error("GOOGLE_PLAY_PROVIDER_ABORTED");
    try {
      if (action.kind === "acknowledge") await playApi.acknowledgeSubscription(action.packageName, action.productId, action.purchaseToken, { signal: controller.signal });
      else await playApi.consumeProduct(action.packageName, action.productId, action.purchaseToken, { signal: controller.signal });
    } catch (error) {
      // A 409 or lost response is NOT success. Only an authoritative re-read of
      // the correct product/token/binding proves acknowledgement/consumption.
      try { if (await providerState(action, playApi, controller.signal)) return; } catch { /* Preserve the original provider failure. */ }
      throw error;
    }
  };
  try {
    await Promise.race([perform(), new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); const e = new Error("GOOGLE_PLAY_PROVIDER_TIMEOUT"); e.code = "PROVIDER_TIMEOUT"; reject(e); }, providerTimeoutMs); })]);
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().leaseId !== leaseId || snap.data().state !== "in_flight") return;
      assertBillingEnvironment(snap.data(), environment);
      const receipt = await receiptInTransaction(tx, db, action, environment);
      tx.set(ref, { state: receipt.canceled ? "canceled" : "complete", purchaseToken: null, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true });
    });
    const latest = (await ref.get()).data();
    return { providerActionPending: !["complete", "canceled"].includes(latest?.state), state: latest?.state || "missing" };
  } catch (error) {
    // On timeout leave the lease held: an ambiguous mutation may still finish.
    if (error.code !== "PROVIDER_TIMEOUT") {
      await db.runTransaction(async tx => {
        const snap = await tx.get(ref);
        if (!snap.exists || snap.data().leaseId !== leaseId || snap.data().state !== "in_flight") return;
        assertBillingEnvironment(snap.data(), environment);
        const classification = classifyBillingProviderError(error);
        const exhausted = action.attempts >= MAX_ATTEMPTS;
        const terminal = !classification.retryable || exhausted;
        const nextAttemptAt = terminal ? 0 : now + billingRetryDelay(action.attempts, actionKey);
        tx.set(ref, { state: terminal ? "review_required" : "pending", reason: exhausted ? "max_attempts" : terminal ? "permanent_failure" : "retry", lastError: classification.code, leaseId: null, leaseUntil: 0, nextAttemptAt, recoveryAt: nextAttemptAt, updatedAt: now }, { merge: true });
      });
    }
    throw error;
  } finally { clearTimeout(timer); }
}

// Parent-owned authenticated route calls this one finite bounded pass. This
// module does not install schedules, create clients, or change cloud settings.
export async function recoverGooglePlayProviderActions({ db, playApi, environment = billingEnvironment(), shard, limit = 20, concurrency = 4, budgetMs = 25000, now = Date.now(), enabled = process.env.GOOGLE_PLAY_BILLING_ENABLED === "true" } = {}) {
  environment = billingEnvironment(environment);
  if (!Number.isInteger(shard) || shard < 0 || shard > 63) throw new Error("GOOGLE_PLAY_RECOVERY_SHARD_INVALID");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8 || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 25000 || !Number.isFinite(now)) throw new Error("GOOGLE_PLAY_RECOVERY_LIMIT_INVALID");
  if (enabled !== true) return { disabled: true, scanned: 0, attempted: 0, results: [] };
  const started = Date.now();
  const collection = db.collection("googlePlayProviderActions");
  const queries = await Promise.all(["pending", "in_flight"].map(state => collection.where("environment", "==", environment).where("recoveryShard", "==", shard).where("state", "==", state).where("recoveryAt", "<=", now).orderBy("recoveryAt", "asc").limit(limit).get()));
  const docs = [...new Map(queries.flatMap(s => s.docs).map(doc => [doc.id, doc])).values()].sort((a, b) => a.data().recoveryAt - b.data().recoveryAt || a.id.localeCompare(b.id)).slice(0, limit);
  for (const doc of docs) {
    if (doc.data().environment !== environment || doc.data().recoveryShard !== shard || billingRecoveryShard(doc.id) !== shard) throw new Error("GOOGLE_PLAY_QUERY_ISOLATION_MISMATCH");
  }
  const results = []; let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, docs.length) }, async () => {
    while (cursor < docs.length && Date.now() - started < budgetMs) {
      const doc = docs[cursor++];
      try {
        const remaining = Math.max(1, Math.min(15000, budgetMs - (Date.now() - started)));
        results.push({ actionKey: doc.id, ...await executeGooglePlayProviderAction({ db, playApi, actionKey: doc.id, environment, now, respectSchedule: true, providerTimeoutMs: remaining }) });
      } catch (error) {
        const latest = await collection.doc(doc.id).get().catch(() => null);
        const state = latest?.data()?.state;
        results.push({ actionKey: doc.id, state, providerActionPending: !TERMINAL.has(state), error: classifyBillingProviderError(error).code });
      }
    }
  }));
  return { disabled: false, scanned: docs.length, attempted: results.length, deferred: docs.length - results.length, results };
}

// One finite admin-only migration page. Never call automatically from the hot
// path or accept request-provided enabled/environment without parent auth.
// No provider calls, credit mutations, schedule installation, or deletes.
const MIGRATION_VERSION = 1;
function validateMigrationPage({ limit, after, now, sourceCommit }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || (after !== null && (!validId(after) || after.length > 1024)) || !Number.isFinite(now)
    || (sourceCommit !== null && !/^[a-f0-9]{40}$/.test(sourceCommit))) throw new Error("GOOGLE_PLAY_MIGRATION_LIMIT_INVALID");
}
function migrationEvidence(status, reason, now, sourceCommit) {
  return { version: MIGRATION_VERSION, status, reason, recordedAt: now, ...(sourceCommit ? { sourceCommit } : {}) };
}
function migrationPage(page, limit, results) {
  return { disabled: false, scanned: page.docs.length, migrated: results.filter(r => r.outcome === "migrated").length,
    nextCursor: page.docs.length === limit ? page.docs.at(-1).id : null, results };
}
function durableMigrationEnvironment(owner, grant = null) {
  const environments = [owner?.environment, grant?.environment].filter(value => value !== undefined && value !== null);
  if (!environments.length) return null;
  if (environments.some(value => !["staging", "production"].includes(value) || value !== environments[0])) return null;
  return environments[0];
}

export async function migrateGooglePlayProviderActions({ db, environment = billingEnvironment(), packageName = null, limit = 100, after = null, now = Date.now(), enabled = false, sourceCommit = null } = {}) {
  environment = billingEnvironment(environment);
  validateMigrationPage({ limit, after, now, sourceCommit });
  if (enabled !== true) return { disabled: true, scanned: 0, migrated: 0, nextCursor: null, results: [] };
  if (packageName !== null && (typeof packageName !== "string" || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName))) throw new Error("GOOGLE_PLAY_MIGRATION_PACKAGE_INVALID");
  let query = db.collection("googlePlayProviderActions").orderBy("__name__").limit(limit);
  if (after) query = query.startAfter(after);
  const page = await query.get(); const results = [];
  for (const doc of page.docs) {
    const ref = db.collection("googlePlayProviderActions").doc(doc.id);
    const outcome = await db.runTransaction(async tx => {
      const snap = await tx.get(ref); if (!snap.exists) return "missing";
      const data = snap.data();
      if (data.environment != null && data.environment !== environment) return "foreign_environment";
      if (packageName !== null && data.packageName != null && data.packageName !== packageName) return "foreign_package";
      if (data.recoveryMigration?.version === MIGRATION_VERSION) return "already_migrated";
      const quarantine = reason => {
        // Keep the original token, retry count, due times and lease evidence.
        // An unresolved environment is deliberately NOT stamped from the CLI.
        tx.set(ref, { state: "review_required", reason, recoveryMigration: {
          ...migrationEvidence("review_required", reason, now, sourceCommit), originalState: data.state ?? null, originalReason: data.reason ?? null,
        } }, { merge: true }); return "review_required";
      };
      if (!validId(data.tokenHash) || !validId(data.grantEventKey)) return quarantine("migration_receipt_missing");
      const [ownerSnap, grantSnap] = await Promise.all([
        tx.get(db.collection("googlePlayPurchaseTokens").doc(data.tokenHash)),
        tx.get(db.collection("googlePlayEntitlements").doc(data.grantEventKey)),
      ]);
      const owner = ownerSnap.data(), grant = grantSnap.data();
      if (!ownerSnap.exists || !grantSnap.exists || !validId(owner?.uid) || grant?.uid !== owner.uid
        || (data.uid != null && data.uid !== owner.uid)) return quarantine("migration_owner_or_grant_unresolved");
      const provenance = durableMigrationEnvironment(owner, grant);
      if (!provenance) return quarantine("migration_environment_unresolved");
      if (data.environment != null && data.environment !== provenance) return quarantine("migration_environment_conflict");
      if (provenance !== environment) return "foreign_environment";
      // Runtime compatibility treats an untagged token as production. Do not
      // schedule staging against that ambiguous registry association.
      if (provenance === "staging" && (owner.environment !== "staging" || grant.environment !== "staging")) return quarantine("migration_environment_unresolved");
      if (!owner.packageName || owner.packageName !== data.packageName || !owner.productId || owner.productId !== data.productId
        || grant.productId !== data.productId || !validId(grant.tokenHash)
        || (owner.tokenHash != null && owner.tokenHash !== data.tokenHash)
        || (grant.tokenHash !== data.tokenHash && data.kind !== "acknowledge")) return quarantine("migration_association_unresolved");
      try {
        validateReceipt(doc.id, { ...data, uid: owner.uid });
        if (!TERMINAL.has(data.state) && (typeof data.purchaseToken !== "string" || !data.purchaseToken || purchaseTokenHash(data.purchaseToken) !== data.tokenHash)) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
        if (data.recoveryAt != null && (!Number.isFinite(data.recoveryAt) || data.recoveryAt < 0)) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
      } catch { return quarantine("migration_integrity_failure"); }
      const deletion = await tx.get(db.collection("accountDeletions").doc(owner.uid));
      const state = TERMINAL.has(data.state) ? data.state : deletion.exists || owner.supersededBy ? "canceled"
        : !["pending", "in_flight"].includes(data.state) || Number(data.attempts || 0) >= MAX_ATTEMPTS ? "review_required" : data.state;
      const due = data.state === "in_flight" ? Number(data.leaseUntil || 0) : Number(data.nextAttemptAt || 0);
      const outcome = state === "canceled" ? "canceled" : state === "review_required" ? "review_required" : "migrated";
      tx.set(ref, { uid: owner.uid, environment: provenance, recoveryShard: billingRecoveryShard(doc.id), state,
        recoveryAt: TERMINAL.has(state) ? 0 : data.recoveryAt ?? due,
        ...(data.attempts === undefined ? { attempts: 0 } : {}), ...(data.nextAttemptAt === undefined ? { nextAttemptAt: 0 } : {}),
        recoveryMigration: { ...migrationEvidence(outcome, state === "review_required" ? "migration_attempts_or_state" : "durable_receipt", now, sourceCommit), originalState: data.state ?? null },
      }, { merge: true }); return outcome;
    });
    results.push({ actionKey: doc.id, outcome });
  }
  return migrationPage(page, limit, results);
}

// Baseline server persisted only eventId/messageId/notification/error/updatedAt.
// No UID or environment may be inferred from a Pub/Sub notification or a flag.
// Unresolved sources stay intact with an admin-only review marker. Resolved
// sources and their durable retry are committed atomically; existing retries
// (including live leases and terminal reviews) are never rewritten.
export async function migrateGooglePlayRtdnFailedEvents({ db, environment = billingEnvironment(), packageName, limit = 100, after = null, now = Date.now(), enabled = false, sourceCommit = null } = {}) {
  environment = billingEnvironment(environment);
  validateMigrationPage({ limit, after, now, sourceCommit });
  if (enabled !== true) return { disabled: true, scanned: 0, migrated: 0, nextCursor: null, results: [] };
  if (typeof packageName !== "string" || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) throw new Error("GOOGLE_PLAY_MIGRATION_PACKAGE_INVALID");
  let query = db.collection("rtdnFailedEvents").orderBy("__name__").limit(limit);
  if (after) query = query.startAfter(after);
  const page = await query.get(), results = [];
  for (const doc of page.docs) {
    const ref = db.collection("rtdnFailedEvents").doc(doc.id);
    const outcome = await db.runTransaction(async tx => {
      const snap = await tx.get(ref); if (!snap.exists) return "missing";
      const source = snap.data();
      if (source.environment != null && source.environment !== environment) return "foreign_environment";
      if (source.recoveryMigration?.version === MIGRATION_VERSION && source.recoveryMigration.reason !== "financial_policy_pending") return "already_migrated";
      const mark = (status, reason) => {
        tx.set(ref, { recoveryMigration: migrationEvidence(status, reason, now, sourceCommit) }, { merge: true }); return status;
      };
      let classified;
      try {
        if (!/^[a-f0-9]{64}$/.test(doc.id) || source.eventId !== doc.id || typeof source.messageId !== "string") throw new Error("INVALID");
        const parsed = parseRtdnEnvelope({ message: { messageId: source.messageId,
          data: Buffer.from(JSON.stringify(source.notification)).toString("base64") } }, packageName);
        // Baseline IDs hash insertion-ordered JSON. Firestore maps may reorder
        // fields on round trip, so preserve the server-stored ID rather than
        // pretending a reconstructed JSON byte sequence is original evidence.
        classified = rtdnClassified(classifyRtdnEvent(parsed.notification));
        if (!classified.action || classified.action === "unknown") throw new Error("INVALID");
      } catch { return mark("review_required", "legacy_payload_invalid_or_unsupported"); }
      const tokenHash = purchaseTokenHash(classified.purchaseToken);
      const ownerSnap = await tx.get(db.collection("googlePlayPurchaseTokens").doc(tokenHash));
      const owner = ownerSnap.data();
      if (!ownerSnap.exists || !validId(owner?.uid) || (source.uid != null && source.uid !== owner.uid)) return mark("review_required", "legacy_owner_unresolved");
      // Unlike runtime compatibility checks, missing environment never means
      // production here. The registry must authoritatively associate the token.
      const provenance = durableMigrationEnvironment(owner);
      if (!provenance) return mark("review_required", "legacy_environment_unresolved");
      if (source.environment != null && source.environment !== provenance) return mark("review_required", "legacy_environment_conflict");
      if (provenance !== environment) return "foreign_environment";
      const productId = owner.productId;
      if (owner.packageName !== packageName || (owner.tokenHash != null && owner.tokenHash !== tokenHash)
        || !Object.values(GOOGLE_PLAY_SKUS).includes(productId)
        || (classified.kind === "subscription" && productId !== GOOGLE_PLAY_SKUS.subscription)
        || (classified.kind === "topup" && (productId !== GOOGLE_PLAY_SKUS.topup || classified.productId !== productId))
        || (classified.productId != null && classified.productId !== productId)
        || (classified.productType != null && classified.productType !== (productId === GOOGLE_PLAY_SKUS.subscription ? 1 : 2))) return mark("review_required", "legacy_association_unresolved");
      const id = `${provenance}-${source.eventId}`, retryRef = db.collection("googlePlayRtdnRetries").doc(id);
      const payloadHash = rtdnPayloadHash(packageName, classified);
      const [existing, deletion] = await Promise.all([tx.get(retryRef), tx.get(db.collection("accountDeletions").doc(owner.uid))]);
      if (existing.exists) {
        const retry = existing.data();
        if (retry.environment !== provenance || retry.eventId !== source.eventId || retry.tokenHash !== tokenHash || retry.packageName !== packageName
          || retry.kind !== classified.kind || retry.payloadHash !== payloadHash || (retry.uid != null && retry.uid !== owner.uid)) return mark("review_required", "legacy_retry_conflict");
        const supportedFinancial = classified.kind === "voided" && classified.orderId && [1, 2].includes(classified.productType) && [1, 2].includes(classified.refundType)
          || classified.kind === "topup" && classified.action === "canceled";
        if (supportedFinancial && retry.state === "review_required" && retry.reason === "financial_policy_pending" && Number.isSafeInteger(retry.attempts) && retry.attempts >= 0 && retry.attempts < MAX_ATTEMPTS && !retry.leaseId && !retry.leaseUntil) {
          tx.set(retryRef, { state: deletion.exists || owner.accountDeleted ? "canceled" : "pending", reason: "validated_financial_policy_migration",
            classified: deletion.exists || owner.accountDeleted ? null : classified, nextAttemptAt: 0, recoveryAt: 0, updatedAt: now }, { merge: true });
          return mark("migrated", "supported_financial_retry_resumed");
        }
        return mark("existing", "durable_retry_preserved");
      }
      const attempts = source.attempts ?? 0, nextAttemptAt = source.nextAttemptAt ?? 0, leaseUntil = source.leaseUntil ?? 0;
      if (!Number.isSafeInteger(attempts) || attempts < 0 || !Number.isFinite(nextAttemptAt) || nextAttemptAt < 0 || !Number.isFinite(leaseUntil) || leaseUntil < 0
        || (source.state != null && !["pending", "in_flight", "complete", "canceled", "review_required"].includes(source.state))
        || (source.leaseId != null && !validId(source.leaseId))
        || (source.recoveryAt != null && (!Number.isFinite(source.recoveryAt) || source.recoveryAt < 0))
        || (source.state === "in_flight" && (!validId(source.leaseId) || leaseUntil <= 0))
        || (!TERMINAL.has(source.state) && source.state !== "in_flight" && (leaseUntil > 0 || source.leaseId != null))) return mark("review_required", "legacy_retry_metadata_invalid");
      const financialReview = classified.kind === "refund_review" || (classified.kind === "topup" && classified.action === "rewarded");
      if (classified.kind === "voided" && (!classified.orderId || ![1, 2].includes(classified.productType) || ![1, 2].includes(classified.refundType))) return mark("review_required", "legacy_financial_identity_unresolved");
      const state = financialReview ? "review_required" : deletion.exists || owner.accountDeleted || (owner.supersededBy && classified.kind !== "voided") ? "canceled"
        : TERMINAL.has(source.state) ? source.state : attempts >= MAX_ATTEMPTS ? "review_required" : source.state || "pending";
      tx.create(retryRef, { eventId: source.eventId, payloadHash, uid: owner.uid, environment: provenance,
        recoveryShard: billingRecoveryShard(id), tokenHash, packageName, kind: classified.kind, classified,
        state, reason: financialReview ? "financial_policy_pending" : state === "review_required" ? "legacy_review_required" : "legacy_migration",
        attempts, nextAttemptAt, recoveryAt: TERMINAL.has(state) ? 0 : source.recoveryAt ?? (state === "in_flight" ? leaseUntil : nextAttemptAt),
        leaseUntil, leaseId: source.leaseId ?? null, lastError: "LEGACY_RTDN_FAILURE", createdAt: now, updatedAt: now,
        recoveryMigration: migrationEvidence("migrated", "authoritative_token_registry", now, sourceCommit),
      });
      return mark(state === "review_required" ? "review_required" : "migrated", financialReview ? "financial_policy_pending" : "durable_retry_created");
    });
    results.push({ sourceKey: purchaseTokenHash(doc.id), outcome });
  }
  return migrationPage(page, limit, results);
}

function rtdnClassified(classified) {
  if (!classified || !["subscription", "topup", "voided", "refund_review"].includes(classified.kind)) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
  if (classified.kind === "refund_review") {
    if (typeof classified.pendingRefundToken !== "string" || !classified.pendingRefundToken || classified.pendingRefundToken.length > 4096
      || typeof classified.orderId !== "string" || !classified.orderId || classified.orderId.length > 512
      || (classified.obfuscatedAccountId != null && (typeof classified.obfuscatedAccountId !== "string" || classified.obfuscatedAccountId.length > 256))) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
    return Object.fromEntries(["kind", "action", "orderId", "pendingRefundToken", "refundReason", "obfuscatedAccountId", "notificationTimeMillis"].filter(k => classified[k] !== undefined).map(k => [k, classified[k]]));
  }
  if (typeof classified.purchaseToken !== "string" || !classified.purchaseToken || classified.purchaseToken.length > 4096) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
  return Object.fromEntries(["kind", "action", "code", "purchaseToken", "productId", "orderId", "refundType", "productType", "voidedReason"].filter(k => classified[k] !== undefined).map(k => [k, classified[k]]));
}

function rtdnPayloadHash(packageName, classified) {
  // Redelivery timestamps do not change the identity or reset the first deadline.
  const payload = classified.kind === "refund_review" ? Object.fromEntries(Object.entries(classified).filter(([key]) => key !== "notificationTimeMillis")) : classified;
  return purchaseTokenHash(JSON.stringify({ packageName, classified: payload }));
}

// No hash-to-UID guessing or unbounded registry query: pending reviews bind via
// the private successful-order receipt written by the original grant.
async function rtdnOwner(tx, db, classified, packageName, environment) {
  const ref = classified.kind === "refund_review" ? googlePlayOrderRef(db, environment, packageName, classified.orderId)
    : db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(classified.purchaseToken));
  const owner = await tx.get(ref);
  if (owner.exists) {
    assertBillingEnvironment(owner.data(), environment);
    if (owner.data().packageName && owner.data().packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
    if (classified.kind === "refund_review" && !owner.data().accountDeleted) assertGooglePlayOrder(owner.data(), { uid: owner.data().uid, environment, packageName, productId: owner.data().productId, orderId: classified.orderId });
  }
  return owner;
}

export async function recordFailedRtdnEvent({ db, eventId, classified, packageName, environment = billingEnvironment(), now = Date.now(), error = null }) {
  environment = billingEnvironment(environment);
  if (!validId(eventId) || eventId.length > 128 || typeof packageName !== "string" || !packageName || !Number.isFinite(now)) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
  classified = rtdnClassified(classified);
  if (classified.kind === "refund_review") eventId = purchaseTokenHash(JSON.stringify([packageName, classified.orderId, classified.pendingRefundToken, "review"]));
  const id = `${environment}-${eventId}`, tokenHash = classified.purchaseToken ? purchaseTokenHash(classified.purchaseToken) : null;
  const payloadHash = rtdnPayloadHash(packageName, classified);
  const ref = db.collection("googlePlayRtdnRetries").doc(id);
  return db.runTransaction(async tx => {
    const [existing, owner] = await Promise.all([tx.get(ref), rtdnOwner(tx, db, classified, packageName, environment)]);
    if (existing.exists) {
      assertBillingEnvironment(existing.data(), environment);
      if (existing.data().tokenHash !== tokenHash || existing.data().packageName !== packageName || existing.data().kind !== classified.kind || existing.data().payloadHash !== payloadHash) throw new Error("GOOGLE_PLAY_RTDN_EVENT_MISMATCH");
      return { eventKey: id, state: existing.data().state, recorded: false };
    }
    if (owner.exists) assertBillingEnvironment(owner.data(), environment);
    const uid = owner.data()?.uid || null;
    if (uid !== null && !validId(uid)) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    const deletion = uid ? await tx.get(db.collection("accountDeletions").doc(uid)) : null;
    const canceled = !!deletion?.exists || !!owner.data()?.accountDeleted;
    tx.create(ref, {
      eventId, payloadHash, uid, environment, recoveryShard: billingRecoveryShard(id), tokenHash, packageName, kind: classified.kind,
      ...(classified.kind === "refund_review" ? { orderKey: googlePlayOrderKey(environment, packageName, classified.orderId),
        reviewDeadlineAt: (Number.isFinite(Number(classified.notificationTimeMillis)) && Number(classified.notificationTimeMillis) > 0 ? Math.min(now, Number(classified.notificationTimeMillis)) : now) + 86400000 } : {}),
      classified: canceled ? null : classified, state: canceled ? "canceled" : "pending", attempts: 0,
      nextAttemptAt: 0, recoveryAt: 0, leaseUntil: 0, leaseId: null,
      lastError: classifyBillingProviderError(error).code, createdAt: now, updatedAt: now,
    });
    return { eventKey: id, state: canceled ? "canceled" : "pending", recorded: true };
  });
}

async function replayRtdn({ db, ref, playApi, fieldValue, environment, now, timeoutMs, respectSchedule = true }) {
  const leaseId = crypto.randomUUID(), started = Date.now();
  const action = await db.runTransaction(async tx => {
    const snap = await tx.get(ref); if (!snap.exists) return null;
    const data = snap.data(); assertBillingEnvironment(data, environment);
    if (TERMINAL.has(data.state) || (data.state === "in_flight" && Number(data.leaseUntil) > now) || (respectSchedule && data.state === "pending" && Number(data.nextAttemptAt || 0) > now)) return null;
    if (!Number.isSafeInteger(data.attempts) || data.attempts < 0 || !["pending", "in_flight"].includes(data.state)) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
    const classified = rtdnClassified(data.classified);
    if (data.payloadHash !== rtdnPayloadHash(data.packageName, classified)) throw new Error("GOOGLE_PLAY_RTDN_EVENT_MISMATCH");
    const owner = await rtdnOwner(tx, db, classified, data.packageName, environment);
    if (classified.kind === "refund_review" && data.orderKey !== googlePlayOrderKey(environment, data.packageName, classified.orderId)) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
    if (owner.exists) assertBillingEnvironment(owner.data(), environment);
    const uid = owner.data()?.uid || data.uid;
    if (uid && !validId(uid)) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    const deletion = uid ? await tx.get(db.collection("accountDeletions").doc(uid)) : null;
    if (deletion?.exists || owner.data()?.accountDeleted || (owner.data()?.supersededBy && !["voided", "refund_review"].includes(data.kind))) {
      tx.set(ref, { state: "canceled", classified: null, uid, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true }); return null;
    }
    if (data.kind === "refund_review" && (!Number.isFinite(data.reviewDeadlineAt) || now >= data.reviewDeadlineAt)) {
      tx.set(ref, { state: "review_required", reason: "review_deadline", leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true }); return null;
    }
    if (data.attempts >= MAX_ATTEMPTS) {
      tx.set(ref, { state: "review_required", reason: "max_attempts", uid: uid || null, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true }); return null;
    }
    if (uid && data.uid && uid !== data.uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    const attempts = data.attempts + 1;
    tx.set(ref, { state: "in_flight", uid: uid || null, attempts, leaseId, leaseUntil: now + 60000, recoveryAt: now + 60000, updatedAt: now }, { merge: true });
    return { ...data, uid: uid || null, attempts };
  });
  if (!action) return { state: (await ref.get()).data()?.state || "missing" };
  const controller = new AbortController(); let timer;
  const transactionGuard = async tx => {
    const snap = await tx.get(ref);
    if (controller.signal.aborted || !snap.exists || snap.data().state !== "in_flight" || snap.data().leaseId !== leaseId || Number(snap.data().leaseUntil) <= now + Date.now() - started) throw new Error("GOOGLE_PLAY_RTDN_LEASE_LOST");
    assertBillingEnvironment(snap.data(), environment);
    if (action.kind === "refund_review" && now + Date.now() - started >= action.reviewDeadlineAt) throw new Error("GOOGLE_PLAY_REVIEW_DEADLINE");
  };
  try {
    const classified = rtdnClassified(action.classified);
    if (classified.kind !== "refund_review" && purchaseTokenHash(classified.purchaseToken) !== action.tokenHash) throw new Error("GOOGLE_PLAY_RTDN_TOKEN_MISMATCH");
    // Unknown token owners can become known when direct verification restores
    // the purchase; bounded retries must not fabricate ownership from RTDN.
    if (!action.uid && classified.kind !== "voided") throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    await Promise.race([
      processRtdnPurchase({ db, packageName: action.packageName, classified, playApi, fieldValue, environment, transactionGuard, signal: controller.signal, reviewLease: true }),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); const e = new Error("GOOGLE_PLAY_RTDN_TIMEOUT"); e.code = "PROVIDER_TIMEOUT"; reject(e); }, timeoutMs); }),
    ]);
    await db.runTransaction(async tx => {
      await transactionGuard(tx);
      tx.set(ref, { state: "complete", classified: null, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true });
    });
    return { state: "complete" };
  } catch (error) {
    if (error.code !== "PROVIDER_TIMEOUT") await db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists || snap.data().leaseId !== leaseId || snap.data().state !== "in_flight") return;
      assertBillingEnvironment(snap.data(), environment);
      const classification = classifyBillingProviderError(error);
      const ownerUnknown = error.message === "RTDN_PURCHASE_OWNER_UNKNOWN";
      const terminal = action.attempts >= MAX_ATTEMPTS || (!classification.retryable && !ownerUnknown);
      const next = terminal ? 0 : Math.min(now + billingRetryDelay(action.attempts, ref.id), action.kind === "refund_review" ? action.reviewDeadlineAt : Infinity);
      tx.set(ref, { state: terminal ? "review_required" : "pending", reason: action.attempts >= MAX_ATTEMPTS ? "max_attempts" : terminal ? "permanent_failure" : "retry", lastError: ownerUnknown ? "OWNER_UNRESOLVED" : classification.code, nextAttemptAt: next, recoveryAt: next, leaseId: null, leaseUntil: 0, updatedAt: now }, { merge: true });
    });
    return { state: (await ref.get()).data()?.state || "missing", error: error.message === "RTDN_PURCHASE_OWNER_UNKNOWN" ? "OWNER_UNRESOLVED" : classifyBillingProviderError(error).code };
  } finally { clearTimeout(timer); }
}

// Authorized direct RTDN processing also uses the durable lease, cap and timeout.
export async function executeGooglePlayRtdnEvent({ db, eventKey, playApi, fieldValue, environment = billingEnvironment(), now = Date.now(), timeoutMs = 15000 }) {
  environment = billingEnvironment(environment);
  if (!validId(eventKey) || !Number.isFinite(now) || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw new Error("GOOGLE_PLAY_RTDN_RETRY_INVALID");
  return replayRtdn({ db, ref: db.collection("googlePlayRtdnRetries").doc(eventKey), playApi, fieldValue, environment, now, timeoutMs, respectSchedule: true });
}

// One explicit private maintenance pass, never an arbitrary registry/global scan.
// Cursor carries its owner/package/environment/time-window fence across pages.
export async function reconcileGooglePlayVoidedPurchases({ db, playApi, packageName, environment = billingEnvironment(), uid = null, startTimeMillis, endTimeMillis,
  cursor = null, limit = 20, budgetMs = 25000, now = Date.now(), enabled = false } = {}) {
  environment = billingEnvironment(environment);
  if (enabled !== true) return { disabled: true, scanned: 0, reconciled: 0, nextCursor: null, results: [] };
  if (typeof packageName !== "string" || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)
    || (uid !== null && !validId(uid)) || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 25000
    || !Number.isSafeInteger(now) || !Number.isSafeInteger(startTimeMillis) || !Number.isSafeInteger(endTimeMillis)
    || startTimeMillis < now - 30 * 86400000 || endTimeMillis > now || startTimeMillis >= endTimeMillis) throw new Error("GOOGLE_PLAY_VOID_QUERY_INVALID");
  const scope = purchaseTokenHash(JSON.stringify([environment, packageName, uid, startTimeMillis, endTimeMillis]));
  if (cursor !== null && (cursor.scope !== scope || typeof cursor.token !== "string" || !cursor.token || cursor.token.length > 4096)) throw new Error("GOOGLE_PLAY_VOID_CURSOR_INVALID");
  const started = Date.now(), controller = new AbortController(); let timer;
  try {
    const page = await Promise.race([playApi.listVoidedPurchases(packageName, { startTime: String(startTimeMillis), endTime: String(endTimeMillis), maxResults: String(limit), ...(cursor ? { token: cursor.token } : {}) }, { signal: controller.signal }),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error("GOOGLE_PLAY_VOID_QUERY_TIMEOUT")); }, Math.min(15000, budgetMs)); })]);
    clearTimeout(timer);
    if (!Array.isArray(page.voidedPurchases || []) || (page.voidedPurchases || []).length > limit) throw new Error("GOOGLE_PLAY_VOID_QUERY_INVALID");
    const results = [];
    for (const item of page.voidedPurchases || []) {
      if (Date.now() - started >= budgetMs) return { disabled: false, scanned: results.length, reconciled: results.filter(r => ["revoked", "partially_refunded"].includes(r.state)).length, nextCursor: cursor, repeatPage: true, results };
      try {
        if (!Number.isFinite(Number(item.voidedTimeMillis)) || Number(item.voidedTimeMillis) < startTimeMillis || Number(item.voidedTimeMillis) > endTimeMillis
          || typeof item.purchaseToken !== "string" || !item.purchaseToken || item.purchaseToken.length > 4096) throw new Error("GOOGLE_PLAY_VOID_QUERY_INVALID");
        const owner = await db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(item.purchaseToken)).get();
        if (owner.exists) assertBillingEnvironment(owner.data(), environment);
        if (uid && owner.data()?.uid !== uid) { results.push({ state: "skipped", reason: "owner_scope" }); continue; }
        const productId = owner.data()?.productId;
        // API does not return productType: resolve only from durable SKU registry.
        if (!Object.values(GOOGLE_PLAY_SKUS).includes(productId)) {
          // Confirmed API void with unknown legacy product still needs an order
          // barrier; never let a later first claim resurrect it. No UID guessing.
          if (typeof item.orderId !== "string" || !item.orderId || item.orderId.length > 512) throw new Error("GOOGLE_PLAY_VOID_QUERY_INVALID");
          const orderRef = googlePlayOrderRef(db, environment, packageName, item.orderId);
          const auditRef = db.collection("googlePlayReconciliation").doc(purchaseTokenHash(JSON.stringify([environment, packageName, item.orderId, "unresolved_void"])));
          await db.runTransaction(async tx => {
            const [order, audit] = await Promise.all([tx.get(orderRef), tx.get(auditRef)]);
            if (order.exists && !order.data().accountDeleted) assertGooglePlayOrder(order.data(), { environment, packageName, productId: order.data().productId, orderId: item.orderId });
            if (audit.exists) return;
            if (!order.exists) tx.create(orderRef, { uid: null, environment, packageName, orderId: item.orderId, tokenHash: purchaseTokenHash(item.purchaseToken), state: "unresolved_void", updatedAt: now });
            else if (!order.data().accountDeleted && !["revoked", "expired", "partial_review", "unresolved_void"].includes(order.data().state)) tx.set(orderRef, { state: "unresolved_void", updatedAt: now }, { merge: true });
            tx.create(auditRef, { uid: null, environment, packageName, orderId: item.orderId, tokenHash: purchaseTokenHash(item.purchaseToken), kind: "voided", state: "review_required", reason: "product_unresolved", createdAt: now });
          });
          results.push({ state: "review_required", reason: "product_unresolved" }); continue;
        }
        const partial = item.voidedQuantity != null;
        results.push(await reconcileGooglePlayVoidedPurchase({ db, packageName, environment, uid, now, classified: {
          kind: "voided", action: "voided", purchaseToken: item.purchaseToken, orderId: item.orderId, productType: productId === GOOGLE_PLAY_SKUS.subscription ? 1 : 2,
          refundType: partial ? 2 : 1, voidedReason: item.voidedReason,
        }, playApi, voidedEvent: partial ? { voidedQuantity: item.voidedQuantity, voidedTimeMillis: item.voidedTimeMillis } : null }));
      } catch (error) { results.push({ state: "review_required", error: classifyBillingProviderError(error).code }); }
    }
    const token = page.tokenPagination?.nextPageToken;
    if (token != null && (typeof token !== "string" || token.length > 4096)) throw new Error("GOOGLE_PLAY_VOID_CURSOR_INVALID");
    return { disabled: false, scanned: results.length, reconciled: results.filter(r => ["revoked", "partially_refunded"].includes(r.state)).length, nextCursor: token ? { scope, token } : null, results };
  } finally { clearTimeout(timer); controller.abort(); }
}

export async function recoverGooglePlayRtdnEvents({ db, playApi, fieldValue, environment = billingEnvironment(), shard, enabled = process.env.GOOGLE_PLAY_BILLING_ENABLED === "true" && process.env.GOOGLE_PLAY_RTDN_ENABLED === "true", limit = 20, concurrency = 4, budgetMs = 25000, now = Date.now() } = {}) {
  environment = billingEnvironment(environment);
  if (!Number.isInteger(shard) || shard < 0 || shard > 63) throw new Error("GOOGLE_PLAY_RECOVERY_SHARD_INVALID");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8 || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 25000 || !Number.isFinite(now)) throw new Error("GOOGLE_PLAY_RECOVERY_LIMIT_INVALID");
  if (enabled !== true) return { disabled: true, scanned: 0, attempted: 0, results: [] };
  const started = Date.now(), collection = db.collection("googlePlayRtdnRetries");
  const pages = await Promise.all(["pending", "in_flight"].map(state => collection.where("environment", "==", environment).where("recoveryShard", "==", shard).where("state", "==", state).where("recoveryAt", "<=", now).orderBy("recoveryAt", "asc").limit(limit).get()));
  const docs = [...new Map(pages.flatMap(p => p.docs).map(d => [d.id, d])).values()].sort((a, b) => a.data().recoveryAt - b.data().recoveryAt || a.id.localeCompare(b.id)).slice(0, limit);
  for (const doc of docs) if (doc.data().environment !== environment || doc.data().recoveryShard !== shard || billingRecoveryShard(doc.id) !== shard) throw new Error("GOOGLE_PLAY_QUERY_ISOLATION_MISMATCH");
  const results = []; let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, docs.length) }, async () => {
    while (cursor < docs.length && Date.now() - started < budgetMs) {
      const doc = docs[cursor++];
      try { results.push({ eventKey: doc.id, ...await replayRtdn({ db, ref: collection.doc(doc.id), playApi, fieldValue, environment, now, timeoutMs: Math.max(1, Math.min(15000, budgetMs - (Date.now() - started))) }) }); }
      catch (error) { results.push({ eventKey: doc.id, error: classifyBillingProviderError(error).code }); }
    }
  }));
  return { disabled: false, scanned: docs.length, attempted: results.length, deferred: docs.length - results.length, results };
}

/** Both outboxes share one wall-clock budget; at most eight provider calls
 * (four per executor) can be active. Only server flags enable this operation.
 * Persisted review failures alert without endless task retries. */
export async function recoverGooglePlayBilling({ db, playApi, fieldValue, environment, shard, limit = 20,
  enabled = false, rtdnEnabled = false, budgetMs = 25000,
  emit = record => console.log(JSON.stringify(record)),
  providerRecovery = recoverGooglePlayProviderActions, rtdnRecovery = recoverGooglePlayRtdnEvents } = {}) {
  if (!Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 25000) throw new Error("GOOGLE_PLAY_RECOVERY_LIMIT_INVALID");
  const deadlineAt = Date.now() + budgetMs;
  const common = { db, playApi, fieldValue, environment, shard, limit };
  // Wrap invocation too: a synchronous failure must not strand the other
  // executor. Never return while a started executor is still mutating state.
  const settled = await Promise.allSettled([
    Promise.resolve().then(() => providerRecovery({ ...common, enabled: enabled === true, budgetMs })),
    Promise.resolve().then(() => rtdnRecovery({ ...common, enabled: enabled === true && rtdnEnabled === true,
      budgetMs: Math.max(1, deadlineAt - Date.now()) })),
  ]);
  if (settled.some(result => result.status === "rejected")) throw new Error("GOOGLE_PLAY_BILLING_RECOVERY_FAILED");
  const [actions, events] = settled.map(result => result.value);
  const results = [...actions.results, ...events.results];
  const reviewCount = results.filter(item => item.state === "review_required").length;
  const deferred = Number(actions.deferred || 0) + Number(events.deferred || 0);
  const retryable = deferred > 0 || results.some(item => !TERMINAL.has(item.state)
    && (item.providerActionPending === true || ["pending", "in_flight"].includes(item.state) || !!item.error));
  if (reviewCount) emit({ event: "billing.provider_review_required", severity: "ERROR", environment,
    recoveryShard: shard, reviewCount, timestamp: new Date().toISOString() });
  return { disabled: actions.disabled === true && events.disabled === true, deferred, retryable, reviewCount, results };
}

/** One explicit offline/local or separately authorized admin migration page.
 * Seeds per-order due checks only from a matching durable token owner receipt.
 * No provider calls, personal global cursor, balance changes or scheduler. */
export async function migrateGooglePlayKnownOrderRefundChecks({ db, environment = billingEnvironment(), packageName,
  limit = 100, after = null, now = Date.now(), enabled = false, sourceCommit = null } = {}) {
  environment = billingEnvironment(environment);
  validateMigrationPage({ limit, after, now, sourceCommit });
  if (enabled !== true) return { disabled: true, scanned: 0, migrated: 0, nextCursor: null, results: [] };
  if (typeof packageName !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) throw new Error('GOOGLE_PLAY_MIGRATION_PACKAGE_INVALID');
  let query = db.collection('googlePlayOrders').orderBy('__name__').limit(limit);
  if (after) query = query.startAfter(after);
  const page = await query.get(), results = [];
  for (const doc of page.docs) {
    const ref = db.collection('googlePlayOrders').doc(doc.id);
    const outcome = await db.runTransaction(async tx => {
      const snap = await tx.get(ref), order = snap.data(); if (!snap.exists) return 'missing';
      if (order.environment != null && order.environment !== environment) return 'foreign_environment';
      if (order.packageName !== packageName) return 'foreign_package';
      if (order.refundCheckMigration?.version === 1 || order.refundCheckState != null) return 'already_migrated';
      const unresolved = reason => { tx.set(ref, { refundCheckMigration: { version: 1, status: 'unresolved', reason, recordedAt: now, ...(sourceCommit ? { sourceCommit } : {}) } }, { merge: true }); return 'unresolved'; };
      if (!validId(order.uid) || !validId(order.tokenHash) || !validId(order.orderId) || !Object.values(GOOGLE_PLAY_SKUS).includes(order.productId)) return unresolved('order_identity_unresolved');
      const [tokenSnap, deletion] = await Promise.all([tx.get(db.collection('googlePlayPurchaseTokens').doc(order.tokenHash)), tx.get(db.collection('accountDeletions').doc(order.uid))]);
      const token = tokenSnap.data();
      if (!token || token.uid !== order.uid || token.packageName !== packageName || token.productId !== order.productId
        || (token.environment ?? 'production') !== environment || (order.environment ?? 'production') !== environment
        || (token.tokenHash != null && token.tokenHash !== order.tokenHash) || doc.id !== googlePlayOrderKey(environment, packageName, order.orderId)) return unresolved('durable_owner_association_unresolved');
      const active = !deletion.exists && !token.accountDeleted && !order.accountDeleted && ['paid', 'partially_refunded', 'partial_review'].includes(order.state);
      tx.set(ref, { environment, refundCheckState: active ? 'active' : 'complete', refundCheckAt: active ? 0 : now,
        refundCheckMigration: { version: 1, status: 'migrated', recordedAt: now, ...(sourceCommit ? { sourceCommit } : {}) } }, { merge: true }); return 'migrated';
    });
    results.push({ orderKey: doc.id, outcome });
  }
  return migrationPage(page, limit, results);
}
