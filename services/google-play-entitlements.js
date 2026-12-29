import crypto from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { GOOGLE_PLAY_SKUS, assertBillingEnvironment, billingEnvironment, billingRecoveryShard } from "./google-play-billing.js";
import { executeGooglePlayProviderAction, recordFailedRtdnEvent, executeGooglePlayRtdnEvent } from "./billing-recovery.js";

const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_ROOT = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const ACTIVE_SUBSCRIPTION_STATES = new Set([
  "SUBSCRIPTION_STATE_ACTIVE", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED",
]);
const REVOKED_SUBSCRIPTION_STATES = new Set([
  "SUBSCRIPTION_STATE_EXPIRED", "SUBSCRIPTION_STATE_ON_HOLD", "SUBSCRIPTION_STATE_PAUSED",
]);

export function purchaseTokenHash(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

// The frontend supplies SHA-256(authenticated UID) to Play, never a raw UID.
// Enable required first-claim binding only at a separately approved cutover.
export function googlePlayAccountId(uid) { return purchaseTokenHash(uid); }

export function entitlementEventKey({ purchaseToken, orderId = "", period = "", action = "grant" }) {
  return crypto.createHash("sha256")
    .update(`${purchaseTokenHash(purchaseToken)}:${String(orderId)}:${String(period)}:${String(action)}`)
    .digest("hex");
}

export function createGooglePlayClient({ fetchImpl = globalThis.fetch, auth = null } = {}) {
  const googleAuth = auth || new GoogleAuth({ scopes: [PLAY_SCOPE] });
  async function request(path, options = {}) {
    if (options.signal?.aborted) throw new Error("GOOGLE_PLAY_PROVIDER_ABORTED");
    const client = await googleAuth.getClient();
    const token = await client.getAccessToken();
    if (options.signal?.aborted) throw new Error("GOOGLE_PLAY_PROVIDER_ABORTED");
    const response = await fetchImpl(`${PLAY_ROOT}${path}`, {
      ...options,
      headers: {
        Authorization: `Bearer ${typeof token === "string" ? token : token?.token}`,
        "Content-Type": "application/json", ...(options.headers || {}),
      },
    });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!response.ok) {
      const error = new Error(`Google Play API ${response.status}`);
      error.status = response.status; error.body = body;
      throw error;
    }
    return body;
  }
  return {
    getSubscription: (pkg, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`, options),
    getOrder: async (pkg, orderId, options = {}) => {
      const raw = await request(`/applications/${encodeURIComponent(pkg)}/orders/${encodeURIComponent(orderId)}`, options);
      // Explicit financial allowlist: discard buyerAddress and all other PII.
      return { orderId: raw.orderId, purchaseToken: raw.purchaseToken, state: raw.state, total: raw.total,
        lineItems: raw.lineItems?.map(item => ({ productId: item.productId })),
        orderHistory: raw.orderHistory ? { partialRefundEvents: raw.orderHistory.partialRefundEvents?.map(event => ({
          createTime: event.createTime, processTime: event.processTime, state: event.state, refundDetails: { total: event.refundDetails?.total } })),
          ...(raw.orderHistory.refundEvent ? { refundEvent: { eventTime: raw.orderHistory.refundEvent.eventTime,
            refundReason: raw.orderHistory.refundEvent.refundReason, refundDetails: { total: raw.orderHistory.refundEvent.refundDetails?.total } } } : {}) } : undefined };
    },
    getProduct: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`, options),
    acknowledgeSubscription: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, { ...options, method: "POST", body: "{}" }),
    consumeProduct: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:consume`, { ...options, method: "POST", body: "{}" }),
    listVoidedPurchases: (pkg, params = {}, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/voidedpurchases?${new URLSearchParams({ ...params, type: "1", includeQuantityBasedPartialRefund: "true" })}`, options),
    reviewRefund: (pkg, orderId, body, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/orders/${encodeURIComponent(orderId)}:reviewrefund`, { ...options, method: "POST", body: JSON.stringify(body) }),
    cancelSubscription: (pkg, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}:cancel`, { ...options, method: "POST", body: JSON.stringify({ cancellationContext: { cancellationType: "USER_REQUESTED_STOP_RENEWALS" } }) }),
  };
}

export function subscriptionDetails(raw) {
  const items = raw?.lineItems;
  // This app supports one subscription SKU, not mixed/bundled entitlements.
  if (!Array.isArray(items) || !items.length || items.some(item => item.productId !== GOOGLE_PLAY_SKUS.subscription)) {
    throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  }
  if (items.length !== 1) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_LINE_ITEMS_INVALID");
  const item = items[0];
  const expiryMillis = Date.parse(item.expiryTime);
  if (typeof item.expiryTime !== "string" || !Number.isFinite(expiryMillis)) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_EXPIRY_INVALID");
  return {
    productId: item.productId, orderId: item.latestSuccessfulOrderId || null,
    expiryTime: item.expiryTime, expiryMillis, state: String(raw.subscriptionState || ""),
    acknowledged: raw.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
    accountId: raw.externalAccountIdentifiers?.obfuscatedExternalAccountId || null,
    linkedToken: raw.linkedPurchaseToken || null,
    testPurchase: !!raw.testPurchase && typeof raw.testPurchase === "object",
    autoRenewEnabled: item.autoRenewingPlan?.autoRenewEnabled,
  };
}

export function productDetails(raw, productId) {
  if (raw?.productId && raw.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  const quantity = raw?.quantity ?? 1;
  const refundableQuantity = raw?.refundableQuantity ?? quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 1000 || !Number.isInteger(refundableQuantity) || refundableQuantity < 0 || refundableQuantity > quantity) throw new Error("GOOGLE_PLAY_PRODUCT_QUANTITY_INVALID");
  if (!Number.isInteger(raw?.purchaseState) || ![0, 1, 2].includes(raw.purchaseState) || !Number.isInteger(raw?.consumptionState) || ![0, 1].includes(raw.consumptionState)) throw new Error("GOOGLE_PLAY_PRODUCT_STATE_INVALID");
  return {
    productId, quantity, refundableQuantity, orderId: raw?.orderId || null, purchaseState: Number(raw?.purchaseState),
    consumptionState: Number(raw?.consumptionState), accountId: raw?.obfuscatedExternalAccountId || null,
    testPurchase: raw?.purchaseType === 0,
  };
}

function balanceFrom(data = {}, ledger = {}) {
  const amount = value => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
  return {
    monthlyRemaining: amount(ledger.monthlyRemaining ?? data.monthlyRemaining ?? data.storiesRemaining ?? 0),
    bonusCredits: amount(ledger.bonusCredits ?? data.bonusCredits ?? data.extraStoryCredits ?? 0),
    starterCredits: amount(ledger.starterCredits ?? data.starterCredits ?? 0),
  };
}

// Money is never converted through a floating-point currency value. Persist
// only these normalized, PII-free fields from the official Orders resource.
export function googlePlayMoneyNanos(money, currency = null) {
  if (!money || !/^[A-Z]{3}$/.test(money.currencyCode || "") || (currency && money.currencyCode !== currency)
    || (money.units != null && (typeof money.units !== "string" || !/^-?\d{1,19}$/.test(money.units)))
    || (money.nanos != null && (!Number.isInteger(money.nanos) || Math.abs(money.nanos) > 999999999))) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  const units = BigInt(money.units ?? "0"), nanos = BigInt(money.nanos ?? 0);
  if (units > 9223372036854775807n || units < -9223372036854775808n) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  if ((units > 0n && nanos < 0n) || (units < 0n && nanos > 0n)) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  const value = units * 1000000000n + nanos;
  if (value < 0n) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  return value;
}
export function googlePlayOrderRefundDetails(raw, { orderId, purchaseToken, productId }) {
  if (!raw || raw.orderId !== orderId || raw.purchaseToken !== purchaseToken
    || !Array.isArray(raw.lineItems) || raw.lineItems.length !== 1 || raw.lineItems[0].productId !== productId) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
  if (!["STATE_UNSPECIFIED", "PENDING", "PROCESSED", "CANCELED", "PENDING_REFUND", "PARTIALLY_REFUNDED", "REFUNDED"].includes(raw.state)) throw new Error("GOOGLE_PLAY_ORDER_STATE_INVALID");
  const total = googlePlayMoneyNanos(raw.total), currency = raw.total.currencyCode;
  if (total <= 0n) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  const events = raw.orderHistory?.partialRefundEvents || [];
  if (!Array.isArray(events) || events.length > 1000) throw new Error("GOOGLE_PLAY_REFUND_EVENTS_INVALID");
  let refunded = 0n;
  const seen = new Set();
  for (const event of events) {
    if (!["STATE_UNSPECIFIED", "PENDING", "PROCESSED_SUCCESSFULLY"].includes(event.state)) throw new Error("GOOGLE_PLAY_REFUND_STATE_INVALID");
    if (event.state !== "PROCESSED_SUCCESSFULLY") continue;
    if (!Number.isFinite(Date.parse(event.createTime)) || !Number.isFinite(Date.parse(event.processTime))) throw new Error("GOOGLE_PLAY_REFUND_TIME_INVALID");
    const amount = googlePlayMoneyNanos(event.refundDetails?.total, currency);
    const key = JSON.stringify([event.createTime, event.processTime, amount.toString()]);
    if (!seen.has(key)) { refunded += amount; seen.add(key); }
  }
  const full = raw.orderHistory?.refundEvent;
  if (full) {
    if (!Number.isFinite(Date.parse(full.eventTime)) || !["OTHER", "CHARGEBACK", "REFUND_REASON_UNSPECIFIED"].includes(full.refundReason)) throw new Error("GOOGLE_PLAY_REFUND_EVENT_INVALID");
    googlePlayMoneyNanos(full.refundDetails?.total, currency);
    refunded = total;
  }
  return { numerator: (refunded > total ? total : refunded).toString(), denominator: total.toString(), currency,
    moneyTotal: total.toString(), full: !!full || refunded >= total, chargeback: full?.refundReason === "CHARGEBACK", source: "orders" };
}
const creditInteger = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
export function googlePlayRefundUnitRevoked(order, ordinal) {
  if (!order?.refundNumerator || !order?.refundDenominator) return false;
  if (!Number.isSafeInteger(ordinal) || ordinal < 1) throw new Error("GOOGLE_PLAY_CREDIT_PROVENANCE_INVALID");
  const n = BigInt(order.refundNumerator), d = BigInt(order.refundDenominator), i = BigInt(ordinal);
  return d > 0n && i * n / d > (i - 1n) * n / d;
}
export function googlePlayStarterAllocations(ledger = {}) {
  const rows = ledger.starterAllocations || [];
  if (!Array.isArray(rows) || rows.length > 100 || rows.some(r => !r || typeof r.orderId !== "string" || !r.orderId || typeof r.tokenHash !== "string"
    || !Number.isSafeInteger(r.originalGrant) || r.originalGrant < 1 || r.originalGrant > 3000 || !Number.isSafeInteger(r.remaining) || r.remaining < 0 || r.remaining > r.originalGrant)) throw new Error("GOOGLE_PLAY_STARTER_PROVENANCE_INVALID");
  if (new Set(rows.map(r => r.orderId)).size !== rows.length) throw new Error("GOOGLE_PLAY_STARTER_PROVENANCE_INVALID");
  return rows.map(r => ({ ...r }));
}
// Existing pooled balance is apportioned to known paid receipts, not presented
// as historical per-story usage. Protect all already-recorded allocations and
// leave any unassociated excess untouched. One owner-scoped page, <=101 reads.
async function legacyStarterAllocationPlan(tx, db, uid, environment, packageName, ledger, pooled) {
  const allocations = googlePlayStarterAllocations(ledger);
  if (ledger.starterAllocationMigration?.version === 1) return { allocations, receipts: [] };
  const query = db.collection("googlePlayPurchaseTokens").where("uid", "==", uid).limit(101);
  const page = await tx.get(query);
  if (page.docs.length > 100) throw new Error("GOOGLE_PLAY_STARTER_MIGRATION_PAGE_LIMIT");
  const candidates = []; let unresolved = 0;
  for (const snap of page.docs) {
    const token = snap.data();
    if ((token.environment ?? "production") !== environment || token.packageName !== packageName || token.productId !== GOOGLE_PLAY_SKUS.topup || token.purchaseType !== "topup" || token.accountDeleted) continue;
    if (!token.lastSuccessfulOrderId || (token.tokenHash != null && token.tokenHash !== snap.id)) { unresolved++; continue; }
    if (allocations.some(r => r.orderId === token.lastSuccessfulOrderId)) continue;
    const ref = googlePlayOrderRef(db, environment, packageName, token.lastSuccessfulOrderId), order = await tx.get(ref);
    assertGooglePlayOrder(order.data(), { uid, environment, packageName, productId: GOOGLE_PLAY_SKUS.topup, orderId: token.lastSuccessfulOrderId });
    const originalGrant = token.originalGrant ?? order.data()?.originalGrant ?? 3;
    if (!Number.isSafeInteger(originalGrant) || originalGrant < 1 || originalGrant > 3000) throw new Error("GOOGLE_PLAY_STARTER_PROVENANCE_INVALID");
    if (order.data()?.state === "revoked" || token.revoked) continue;
    candidates.push({ orderId: token.lastSuccessfulOrderId, tokenHash: snap.id, originalGrant, remaining: 0, ref, order: order.data() || {} });
  }
  candidates.sort((a, b) => a.orderId.localeCompare(b.orderId));
  if (allocations.length + candidates.length > 100) throw new Error("GOOGLE_PLAY_STARTER_MIGRATION_PAGE_LIMIT");
  const capacity = candidates.reduce((n, r) => n + r.originalGrant, 0);
  const available = Math.min(capacity, Math.max(0, creditInteger(pooled) - allocations.reduce((n, r) => n + r.remaining, 0)));
  let assigned = 0;
  for (const r of candidates) { r.remaining = capacity ? Number(BigInt(available) * BigInt(r.originalGrant) / BigInt(capacity)) : 0; assigned += r.remaining; }
  const remainder = [...candidates].sort((a, b) => {
    const ar = BigInt(available) * BigInt(a.originalGrant) % BigInt(capacity || 1), br = BigInt(available) * BigInt(b.originalGrant) % BigInt(capacity || 1);
    return ar === br ? a.orderId.localeCompare(b.orderId) : ar > br ? -1 : 1;
  });
  for (const r of remainder) { if (assigned >= available) break; if (r.remaining < r.originalGrant) { r.remaining++; assigned++; } }
  return { allocations: [...allocations, ...candidates.map(({ ref, order, ...r }) => r)], receipts: candidates,
    migration: { ...(unresolved ? { pendingVersion: 1, unresolvedReceipts: unresolved } : { version: 1 }), policy: "known_paid_grants_proportional_largest_remainder", allocatedCredits: available, historicalUsageInferred: false, recordedAt: Date.now() } };
}

const expiryMillis = value => typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value) ? Number(value) : Date.parse(value);

export function googlePlayBillingRefs(db, uid, environment = billingEnvironment()) {
  environment = billingEnvironment(environment);
  const root = db.collection("users").doc(uid);
  return environment === "staging"
    ? { userRef: root.collection("stagingBilling").doc("profile"), ledgerRef: root.collection("stagingBilling").doc("ledger") }
    : { userRef: root, ledgerRef: root.collection("billing").doc("ledger") };
}

function refs(db, uid, token, eventKey, environment) {
  return {
    ...googlePlayBillingRefs(db, uid, environment),
    tokenRef: db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(token)),
    eventRef: db.collection("googlePlayEntitlements").doc(eventKey),
  };
}
// A subscription token can span renewals. The order, not the token alone,
// is the durable financial barrier. These collections are denied by client Rules.
export function googlePlayOrderKey(environment, packageName, orderId) {
  return purchaseTokenHash(JSON.stringify([billingEnvironment(environment), packageName, orderId]));
}
export function googlePlayOrderRef(db, environment, packageName, orderId) {
  return db.collection("googlePlayOrders").doc(googlePlayOrderKey(environment, packageName, orderId));
}
export function assertGooglePlayOrder(order, { uid, environment, packageName, productId, orderId }) {
  if (!order) return;
  assertBillingEnvironment(order, environment);
  if (order.packageName !== packageName || order.orderId !== orderId) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
  if (order.productId && order.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  if (order.uid && uid && order.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
}
const blockedOrder = order => order && ["revoked", "expired", "partial_review", "unresolved_void"].includes(order.state);

function providerActionKey(token, kind) { return `${purchaseTokenHash(token)}-${kind}`; }
export function assertOwner(tokenData, uid, packageName, productId) {
  if (tokenData?.uid != null && tokenData.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
  if (tokenData?.packageName && tokenData.packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
  if (tokenData?.productId && tokenData.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
}
export function assertBinding(details, tokenData, uid, expectedAccountId) {
  const expected = expectedAccountId || tokenData?.accountId || (details.accountId ? googlePlayAccountId(uid) : null);
  if (details.accountId && expected && details.accountId !== expected) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_MISMATCH");
  // An already claimed legacy token may restore without a Play binding. New
  // unbound first claims fail closed when binding is required. Never migrate
  // an unknown unbound token to an arbitrary account automatically.
  if (!details.accountId && expected && (!tokenData || tokenData.accountId)) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_MISSING");
}

async function grantPurchase({ db, uid, token, packageName, details, fieldValue, source, kind, expectedAccountId, environment, transactionGuard = null }) {
  const tokenHash = purchaseTokenHash(token);
  // A successful subscription order is unique per paid cycle, even across a
  // linked token replacement. Expiry and latestOrderId are not paid evidence.
  const baseKey = kind === "subscription"
    ? purchaseTokenHash(`subscription-grant:${details.productId}:${details.orderId}`)
    : entitlementEventKey({ purchaseToken: token, action: "topup-grant" });
  const key = environment === "production" ? baseKey : purchaseTokenHash(`${environment}:${baseKey}`);
  const { userRef, ledgerRef, tokenRef, eventRef } = refs(db, uid, token, key, environment);
  const actionKind = kind === "subscription" ? "acknowledge" : "consume";
  const actionKey = providerActionKey(token, actionKind);
  const actionRef = db.collection("googlePlayProviderActions").doc(actionKey);
  const orderRef = details.orderId ? googlePlayOrderRef(db, environment, packageName, details.orderId) : null;
  const linkedRef = details.linkedToken && details.linkedToken !== token
    ? db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(details.linkedToken)) : null;
  return db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const [userSnap, ledgerSnap, tokenSnap, eventSnap, actionSnap, linkedSnap, deletionSnap, orderSnap] = await Promise.all([
      tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(eventRef), tx.get(actionRef), linkedRef ? tx.get(linkedRef) : null, tx.get(db.collection("accountDeletions").doc(uid)), orderRef ? tx.get(orderRef) : null,
    ]);
    if (deletionSnap.exists) throw new Error("ACCOUNT_DELETING");
    for (const snap of [userSnap, ledgerSnap, tokenSnap, eventSnap, actionSnap, linkedSnap]) {
      if (snap?.exists) assertBillingEnvironment(snap.data(), environment);
    }
    const user = userSnap.exists ? userSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    const tokenData = tokenSnap.exists ? tokenSnap.data() : null;
    if (tokenData?.accountDeleted || orderSnap?.data()?.accountDeleted) throw new Error("GOOGLE_PLAY_PURCHASE_REVOKED");
    assertOwner(tokenData, uid, packageName, details.productId);
    const order = orderSnap?.data();
    assertGooglePlayOrder(order, { uid, environment, packageName, productId: details.productId, orderId: details.orderId });
    if (blockedOrder(order) || tokenData?.revoked || tokenData?.refundReviewRequired || tokenData?.refundOrderUnknown) throw new Error("GOOGLE_PLAY_PURCHASE_REVOKED");
    assertBinding(details, tokenData, uid, expectedAccountId);
    if (linkedSnap?.exists) assertOwner(linkedSnap.data(), uid, packageName, details.productId);
    if (tokenData?.supersededBy) throw new Error("GOOGLE_PLAY_PURCHASE_TOKEN_STALE");
    if (actionSnap.exists) assertOwner(actionSnap.data(), uid, packageName, details.productId);
    if (eventSnap.exists && eventSnap.data()?.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    if (eventSnap.exists && eventSnap.data()?.productId && eventSnap.data().productId !== details.productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
    const current = balanceFrom(user, ledger);
    const grantedMonthly = order?.refundNumerator ? 30 - Number(30n * BigInt(order.refundNumerator) / BigInt(order.refundDenominator)) : 30;
    let grant = !eventSnap.exists || (kind === "subscription" && eventSnap.data()?.action === "grant_deferred");
    // The old implementation persisted purchaseType only in the same durable
    // transaction as its consumable grant. Treat that as a migration receipt
    // even when its event key included an absent or subsequently changed order.
    if (kind === "topup" && tokenData?.purchaseType === "topup") grant = false;
    if (kind === "subscription") {
      const currentHash = ledger.googlePlayPurchaseTokenHash || user.googlePlayPurchaseTokenHash;
      const linkedHash = linkedRef ? purchaseTokenHash(details.linkedToken) : null;
      if (currentHash && currentHash !== tokenHash && currentHash !== linkedHash && expiryMillis(ledger.billingCycleEnd || user.subscriptionExpiryTime) > Date.now()) {
        throw new Error("GOOGLE_PLAY_SUBSCRIPTION_REPLACEMENT_REQUIRED");
      }
      const currentOrder = ledger.subscriptionOrderId || user.subscriptionOrderId;
      const currentExpiry = expiryMillis(ledger.billingCycleEnd || user.subscriptionExpiryTime);
      const oldSequence = /^(.*)\.\.(\d+)$/.exec(String(currentOrder || ""));
      const newSequence = /^(.*)\.\.(\d+)$/.exec(String(details.orderId || ""));
      const olderOrder = oldSequence && newSequence && oldSequence[1] === newSequence[1] && BigInt(newSequence[2]) < BigInt(oldSequence[2]);
      if ((currentHash === tokenHash || currentHash === linkedHash) && ((currentOrder && currentOrder !== details.orderId && eventSnap.exists) || olderOrder || (Number.isFinite(currentExpiry) && details.expiryMillis < currentExpiry))) {
        // A delayed API snapshot for an already-granted older cycle must not
        // roll back the current order/access expiry or reset spent credits.
        return { ...current, actionKey: null };
      }
      // Grace is access continuity, never proof of another paid cycle.
      if (details.state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") grant = false;
      // Preserve spent balances when upgrading the old expiry-keyed ledger.
      if (user.subscriptionOrderId === details.orderId && eventSnap.data()?.action !== "grant_deferred" && (!currentHash || currentHash === tokenHash || currentHash === linkedHash)) grant = false;
      const suspended = ledger.monthlyCreditState === "suspended" && currentOrder === details.orderId
        && (currentHash === tokenHash || currentHash === linkedHash);
      const restored = suspended ? Math.max(0, Math.min(30, Number(ledger.monthlySuspendedRemaining) || 0)) : current.monthlyRemaining;
      // No grant on same-cycle recovery: restore only its parked unused balance.
      if (suspended) { grant = false; current.monthlyRemaining = restored; }
      if (linkedRef) tx.set(linkedRef, {
        uid, environment, tokenHash: linkedHash, packageName, productId: details.productId,
        purchaseType: "subscription", supersededBy: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(userRef, {
        environment, isSubscribed: true, isPremium: true,
        monthlyRemaining: grant ? grantedMonthly : current.monthlyRemaining, storiesRemaining: grant ? grantedMonthly : current.monthlyRemaining,
        ...(grant ? { subscriptionStartDate: Date.now() } : {}),
        subscriptionExpiryTime: details.expiryTime, subscriptionOrderId: details.orderId,
        subscriptionState: details.state, googlePlayProductId: details.productId,
        googlePlayPurchaseTokenHash: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(ledgerRef, {
        uid, environment, monthlyRemaining: grant ? grantedMonthly : current.monthlyRemaining, bonusCredits: current.bonusCredits,
        monthlyCreditState: "active", monthlySuspendedRemaining: 0,
        monthlyCreditOrderId: grant ? details.orderId : ledger.monthlyCreditOrderId || currentOrder || details.orderId,
        monthlyCreditTokenHash: tokenHash,
        billingCycleEnd: details.expiryTime, subscriptionOrderId: details.orderId,
        googlePlayPurchaseTokenHash: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      // Private document: denied to ALL client SDK reads/writes by Rules. Raw
      // provider reference is required to stop renewal before deleting an
      // account; a hash cannot be used at Google's cancellation endpoint.
      tx.set(db.collection("users").doc(uid)
        .collection(environment === "staging" ? "stagingBilling" : "billing").doc("subscription"), {
        uid, environment, tokenHash, purchaseToken: token, packageName,
        productId: details.productId, subscriptionState: details.state,
        expiryTime: details.expiryTime, updatedAt: Date.now(),
      });
    } else if (grant) {
      const allocations = googlePlayStarterAllocations(ledger);
      if (details.orderId && allocations.length >= 100) throw new Error("GOOGLE_PLAY_STARTER_ALLOCATION_LIMIT");
      const monetaryAllowed = order?.refundNumerator ? 3 * details.quantity - Number(BigInt(3 * details.quantity) * BigInt(order.refundNumerator) / BigInt(order.refundDenominator)) : 3 * details.quantity;
      const credits = Math.min(3 * details.refundableQuantity, monetaryAllowed);
      if (details.orderId) allocations.push({ orderId: details.orderId, tokenHash, originalGrant: 3 * details.quantity, remaining: credits });
      tx.set(userRef, { environment, starterCredits: current.starterCredits + credits, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, environment, starterCredits: current.starterCredits + credits, starterAllocations: allocations, updatedAt: Date.now() }, { merge: true });
    }
    const event = {
      uid, environment, tokenHash, orderId: details.orderId, productId: details.productId, source,
      action: kind === "subscription" && details.state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" ? "grant_deferred" : "grant",
      credits: grant ? (kind === "subscription" ? grantedMonthly : Math.min(3 * details.refundableQuantity, order?.refundNumerator ? 3 * details.quantity - Number(BigInt(3 * details.quantity) * BigInt(order.refundNumerator) / BigInt(order.refundDenominator)) : 3 * details.quantity)) : 0, createdAt: Date.now(),
    };
    if (!eventSnap.exists) tx.create(eventRef, event);
    else if (eventSnap.data()?.action === "grant_deferred" && details.state !== "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") tx.set(eventRef, event, { merge: true });
    if (orderRef) tx.set(orderRef, {
      uid, environment, packageName, productId: details.productId, orderId: details.orderId,
      tokenHash, purchaseType: kind, refundCheckState: "active", refundCheckAt: order?.refundCheckAt ?? 0, state: order?.state === "partially_refunded" ? "partially_refunded" : "paid",
      ...(kind === "topup" ? { originalGrant: order?.originalGrant ?? 3 * details.quantity, quantity: order?.quantity ?? details.quantity } : { originalGrant: 30 }), updatedAt: Date.now(),
    }, { merge: true });
    tx.set(tokenRef, {
      uid, environment, tokenHash, packageName, productId: details.productId, purchaseType: kind,
      testPurchase: details.testPurchase,
      ...(kind === "topup" ? { originalGrant: tokenData?.originalGrant ?? 3 * details.quantity, quantity: tokenData?.quantity ?? details.quantity } : {}),
      ...(details.accountId ? { accountId: details.accountId } : {}),
      lastSuccessfulOrderId: details.orderId, updatedAt: Date.now(),
    }, { merge: true });
    const needsAction = kind === "subscription" ? !details.acknowledged : details.consumptionState !== 1;
    if (needsAction && (!actionSnap.exists || actionSnap.data()?.state === "pending")) {
      // Raw token is server-private and retained only for provider retry. Never
      // expose the outbox to client Firestore access or logs.
      tx.set(actionRef, {
        uid, environment, recoveryShard: billingRecoveryShard(actionKey), tokenHash, purchaseToken: token, packageName, productId: details.productId,
        kind: actionKind, orderId: details.orderId, grantEventKey: key, state: "pending",
        ...(!actionSnap.exists ? { attempts: 0, nextAttemptAt: 0, recoveryAt: 0, leaseUntil: 0, createdAt: Date.now() } : {}), updatedAt: Date.now(),
      }, { merge: true });
    }
    return {
      ...current, ...(kind === "subscription" ? { monthlyRemaining: grant ? grantedMonthly : current.monthlyRemaining } : { starterCredits: current.starterCredits + (grant ? event.credits : 0) }),
      actionKey: needsAction ? actionKey : null,
    };
  });
}

// Compatibility low-level entry point for already-authorized direct callers.
// The unattended executor uses respectSchedule=true and its own disabled guard.
export async function retryGooglePlayProviderAction(options) {
  return executeGooglePlayProviderAction({ respectSchedule: false, ...options });
}

// Legacy explicit compatibility drain: scans <=64 shards until limit reached.
// Parent unattended route must use recoverGooglePlayProviderActions for one
// shard, due schedule/backoff, deadline and bounded concurrency instead.
export async function retryPendingGooglePlayProviderActions({ db, playApi, limit = 20, now = Date.now(), environment = billingEnvironment() }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("GOOGLE_PLAY_RETRY_LIMIT_INVALID");
  environment = billingEnvironment(environment);
  const collection = db.collection("googlePlayProviderActions");
  const results = [];
  for (let shard = 0; shard < 64 && results.length < limit; shard++) {
    const base = collection.where("environment", "==", environment).where("recoveryShard", "==", shard);
    const [pending, expired] = await Promise.all([
      base.where("state", "==", "pending").limit(limit - results.length).get(),
      base.where("state", "==", "in_flight").where("recoveryAt", "<=", now).limit(limit - results.length).get(),
    ]);
    const ids = [...new Set([...pending.docs, ...expired.docs].map(doc => doc.id))].slice(0, limit - results.length);
    for (const actionKey of ids) {
      try { results.push({ actionKey, ...await retryGooglePlayProviderAction({ db, actionKey, playApi, now, environment }) }); }
      catch (error) { results.push({ actionKey, providerActionPending: true, error: String(error.status || error.code || "PROVIDER_ACTION_FAILED") }); }
    }
  }
  return results;
}

export async function verifyAndGrantPurchase({ db, uid, productId, purchaseToken, packageName, purchaseType, playApi, fieldValue, source = "direct", environment = billingEnvironment(), transactionGuard = null, signal = null, expectedAccountId = process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED === "true" ? googlePlayAccountId(uid) : null }) {
  if (typeof uid !== "string" || !uid || uid.includes("/") || typeof purchaseToken !== "string" || !purchaseToken || purchaseToken.length > 4096 || typeof packageName !== "string" || !packageName) throw new Error("GOOGLE_PLAY_PURCHASE_INVALID");
  environment = billingEnvironment(environment);
  if ((await db.collection("accountDeletions").doc(uid).get()).exists) throw new Error("ACCOUNT_DELETING");
  let kind, details;
  if (productId === GOOGLE_PLAY_SKUS.subscription && purchaseType === "subscription") {
    kind = "subscription";
    details = subscriptionDetails(await playApi.getSubscription(packageName, purchaseToken, { signal }));
    if (!ACTIVE_SUBSCRIPTION_STATES.has(details.state) || details.expiryMillis <= Date.now()) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_NOT_ACTIVE");
    if (typeof details.orderId !== "string" || !details.orderId.trim()) throw new Error("GOOGLE_PLAY_SUCCESSFUL_ORDER_MISSING");
  } else if (productId === GOOGLE_PLAY_SKUS.topup && ["topup", "pack"].includes(purchaseType)) {
    kind = "topup";
    details = productDetails(await playApi.getProduct(packageName, productId, purchaseToken, { signal }), productId);
    if (details.purchaseState !== 0) throw new Error("GOOGLE_PLAY_PRODUCT_NOT_PURCHASED");
  } else throw new Error("GOOGLE_PLAY_PRODUCT_TYPE_MISMATCH");
  if (environment === "staging" && !details.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_REQUIRED");
  const { actionKey, ...balance } = await grantPurchase({ db, uid, token: purchaseToken, packageName, details, fieldValue, source, kind, expectedAccountId, environment, transactionGuard });
  const action = actionKey ? await retryGooglePlayProviderAction({ db, actionKey, playApi, environment }) : { providerActionPending: false };
  return { kind, productId, purchaseToken, ...balance, ...action };
}

export async function reconcileGooglePlayVoidedPurchase({ db, classified, packageName, uid = null, environment = billingEnvironment(), transactionGuard = null, now = Date.now(), playApi = null, signal = null, voidedEvent = null, confirmedEvidence = null }) {
  environment = billingEnvironment(environment);
  if (!classified || typeof classified.purchaseToken !== "string" || !classified.purchaseToken || classified.purchaseToken.length > 4096
    || (classified.orderId != null && (typeof classified.orderId !== "string" || classified.orderId.length > 512))
    || ![1, 2].includes(classified.productType) || ![1, 2].includes(classified.refundType)) throw new Error("GOOGLE_PLAY_VOID_INVALID");
  const tokenHash = purchaseTokenHash(classified.purchaseToken);
  const productId = classified.productType === 1 ? GOOGLE_PLAY_SKUS.subscription : GOOGLE_PLAY_SKUS.topup;
  if (!classified.orderId) {
    // No arbitrary current-cycle clawback when the provider order is absent.
    // Quarantine the token so stale restore cannot turn missing data into grant.
    const tokenRef = db.collection("googlePlayPurchaseTokens").doc(tokenHash);
    const auditRef = db.collection("googlePlayReconciliation").doc(purchaseTokenHash(JSON.stringify([environment, packageName, tokenHash, "void_order_unknown"])));
    await db.runTransaction(async tx => {
      if (transactionGuard) await transactionGuard(tx);
      const [tokenSnap, audit] = await Promise.all([tx.get(tokenRef), tx.get(auditRef)]);
      const token = tokenSnap.data();
      if (token) { assertBillingEnvironment(token, environment); if (token.packageName && token.packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH"); if (token.productId && token.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH"); }
      if (uid && token?.uid && uid !== token.uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
      const owner = token?.uid || uid;
      if (owner && (await tx.get(db.collection("accountDeletions").doc(owner))).exists) throw new Error("ACCOUNT_DELETING");
      if (audit.exists || token?.accountDeleted) return;
      tx.set(tokenRef, { uid: owner || null, environment, tokenHash, packageName, productId, refundOrderUnknown: true, updatedAt: now }, { merge: true });
      tx.create(auditRef, { uid: owner || null, environment, tokenHash, packageName, productId, kind: "voided", state: "review_required", reason: "order_unresolved", revokedCredits: 0, createdAt: now });
    });
    return { kind: "voided", granted: false, state: "review_required", reason: "order_unresolved", revokedCredits: 0, reconciliationRequired: true };
  }
  const orderRef = googlePlayOrderRef(db, environment, packageName, classified.orderId);
  const tokenRef = db.collection("googlePlayPurchaseTokens").doc(tokenHash);
  const [preToken, preOrder] = classified.refundType === 1 ? [{ exists: false, data: () => undefined }, { data: () => undefined }]
    : await Promise.all([tokenRef.get(), orderRef.get()]);
  if (preToken.exists) { assertBillingEnvironment(preToken.data(), environment); if (uid) assertOwner(preToken.data(), uid, packageName, productId); }
  assertGooglePlayOrder(preOrder.data(), { uid: uid || preToken.data()?.uid, environment, packageName, productId, orderId: classified.orderId });
  if (preToken.data()?.packageName && preToken.data().packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
  if (preToken.data()?.productId && preToken.data().productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  let evidence = confirmedEvidence;
  if (classified.refundType === 1) evidence = { ...(confirmedEvidence || {}), numerator: "1", denominator: "1", full: true, source: confirmedEvidence?.source || "confirmed_void" };
  if (!evidence && classified.productType === 2 && playApi?.getProduct) {
    const product = productDetails(await playApi.getProduct(packageName, productId, classified.purchaseToken, { signal }), productId);
    if (product.orderId !== classified.orderId) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
    assertBinding(product, preToken.data(), preToken.data()?.uid || uid);
    if (environment === "staging" && !product.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_REQUIRED");
    evidence = { numerator: String(product.quantity - product.refundableQuantity), denominator: String(product.quantity), full: product.refundableQuantity === 0, quantity: product.quantity, source: "product_refundable_quantity" };
  }
  if ((!evidence || evidence.numerator === "0") && playApi?.getOrder) {
    evidence = googlePlayOrderRefundDetails(await playApi.getOrder(packageName, classified.orderId, { signal }), { orderId: classified.orderId, purchaseToken: classified.purchaseToken, productId });
  }
  if (!evidence && (!voidedEvent || classified.productType !== 2)) throw new Error("GOOGLE_PLAY_REFUND_EVIDENCE_PENDING");
  if (evidence && (BigInt(evidence.denominator) <= 0n || BigInt(evidence.numerator) < 0n)) throw new Error("GOOGLE_PLAY_REFUND_MONEY_INVALID");
  const auditKey = purchaseTokenHash(JSON.stringify([environment, packageName, classified.orderId, classified.refundType,
    voidedEvent ? [voidedEvent.voidedTimeMillis, voidedEvent.voidedQuantity] : evidence ? [evidence.numerator, evidence.denominator, evidence.source, evidence.currency || null] : null, "confirmed_void"]));
  const auditRef = db.collection("googlePlayReconciliation").doc(auditKey);
  return db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const [auditSnap, tokenSnap, orderSnap] = await Promise.all([tx.get(auditRef), tx.get(tokenRef), tx.get(orderRef)]);
    const token = tokenSnap.data(), order = orderSnap.data() || {};
    if (token?.accountDeleted || order.accountDeleted) return { kind: "voided", granted: false, revokedCredits: 0, state: "canceled", reason: "account_deleted" };
    if (token) { assertBillingEnvironment(token, environment); if (uid) assertOwner(token, uid, packageName, productId); }
    const owner = token?.uid || order.uid || uid;
    if (token?.uid && order.uid && token.uid !== order.uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    if (owner && (typeof owner !== "string" || owner.includes("/"))) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    if (token?.packageName && token.packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
    if (token?.productId && token.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
    assertGooglePlayOrder(orderSnap.data(), { uid: owner, environment, packageName, productId, orderId: classified.orderId });
    if (classified.productType === 2 && order.tokenHash && order.tokenHash !== tokenHash) throw new Error("GOOGLE_PLAY_TOKEN_MISMATCH");
    const binding = owner ? googlePlayBillingRefs(db, owner, environment) : null;
    const actionRef = db.collection("googlePlayProviderActions").doc(providerActionKey(classified.purchaseToken, classified.productType === 1 ? "acknowledge" : "consume"));
    const [deletion, userSnap, ledgerSnap, actionSnap] = await Promise.all([
      owner ? tx.get(db.collection("accountDeletions").doc(owner)) : null,
      binding ? tx.get(binding.userRef) : null, binding ? tx.get(binding.ledgerRef) : null, tx.get(actionRef),
    ]);
    if (deletion?.exists) throw new Error("ACCOUNT_DELETING");
    for (const snap of [auditSnap, userSnap, ledgerSnap, actionSnap]) if (snap?.exists) assertBillingEnvironment(snap.data(), environment);
    if (actionSnap.exists) assertOwner(actionSnap.data(), owner, packageName, productId);
    if (auditSnap.exists) return { kind: "voided", granted: false, duplicate: true, revokedCredits: 0, state: auditSnap.data().state };
    const user = userSnap?.data() || {}, ledger = ledgerSnap?.data() || {}, balances = balanceFrom(user, ledger);
    if (ledger.uid && ledger.uid !== owner) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    let quantityVoided = creditInteger(order.quantityVoided);
    if (voidedEvent) {
      if (!Number.isSafeInteger(voidedEvent.voidedQuantity) || voidedEvent.voidedQuantity < 1 || !/^\d+$/.test(String(voidedEvent.voidedTimeMillis))) throw new Error("GOOGLE_PLAY_VOID_INVALID");
      quantityVoided += voidedEvent.voidedQuantity;
    }
    const quantity = order.quantity ?? token?.quantity ?? evidence?.quantity ?? 1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1000) throw new Error("GOOGLE_PLAY_PRODUCT_QUANTITY_INVALID");
    if (!evidence) evidence = { numerator: String(Math.min(quantity, quantityVoided)), denominator: String(quantity), full: quantityVoided >= quantity, source: "voided_quantity_delta" };
    let n = BigInt(evidence.numerator), d = BigInt(evidence.denominator);
    if (voidedEvent && BigInt(quantityVoided) * d > n * BigInt(quantity)) { n = BigInt(Math.min(quantity, quantityVoided)); d = BigInt(quantity); }
    if (n > d) n = d;
    if (evidence.source === "orders" && order.refundCurrency && (order.refundCurrency !== evidence.currency || order.refundMoneyTotal !== (evidence.moneyTotal || evidence.denominator))) throw new Error("GOOGLE_PLAY_REFUND_MONEY_MISMATCH");
    const oldN = BigInt(order.refundNumerator || "0"), oldD = BigInt(order.refundDenominator || "1");
    if (oldN * d > n * oldD) { n = oldN; d = oldD; }
    const full = classified.refundType === 1 || order.state === "revoked" || n >= d;
    if (full) { n = 1n; d = 1n; }
    if (!full && n === 0n) throw new Error("GOOGLE_PLAY_REFUND_EVIDENCE_PENDING");
    const currentHash = ledger.monthlyCreditTokenHash || ledger.googlePlayPurchaseTokenHash || user.googlePlayPurchaseTokenHash;
    const currentOrder = ledger.monthlyCreditOrderId || ledger.subscriptionOrderId || user.subscriptionOrderId;
    const matches = classified.productType === 1 && currentHash === tokenHash && currentOrder === classified.orderId;
    let allocations = classified.productType === 2 ? googlePlayStarterAllocations(ledger) : [], migration = null;
    if (classified.productType === 2 && owner && userSnap?.exists && !allocations.some(r => r.orderId === classified.orderId)) {
      migration = await legacyStarterAllocationPlan(tx, db, owner, environment, packageName, ledger, balances.starterCredits);
      allocations = migration.allocations;
    }
    const allocation = allocations.find(r => r.orderId === classified.orderId && r.tokenHash === tokenHash);
    const unused = matches ? balances.monthlyRemaining + (ledger.monthlyCreditState === "suspended" ? creditInteger(ledger.monthlySuspendedRemaining) : 0)
      : allocation ? Math.min(allocation.remaining, balances.starterCredits) : 0;
    const basis = order.refundUnusedBasis ?? unused;
    const target = full ? basis : Number(BigInt(creditInteger(basis)) * n / d);
    const previousTarget = creditInteger(order.refundCumulativeTarget);
    const amount = full ? unused : Math.min(unused, Math.max(0, target - previousTarget));
    const state = full ? "revoked" : "partially_refunded";
    if (matches) {
      const held = ledger.monthlyCreditState === "suspended";
      const remaining = Math.max(0, unused - amount);
      tx.set(binding.userRef, { environment, monthlyRemaining: held ? 0 : remaining, storiesRemaining: held ? 0 : remaining,
        ...(full ? { isSubscribed: false, isPremium: false, subscriptionState: "SUBSCRIPTION_STATE_REVOKED" } : {}), updatedAt: now }, { merge: true });
      tx.set(binding.ledgerRef, { uid: owner, environment, monthlyRemaining: held ? 0 : remaining,
        monthlySuspendedRemaining: held && !full ? remaining : 0, ...(full ? { monthlyCreditState: "revoked" } : {}), updatedAt: now }, { merge: true });
    }
    if (classified.productType === 2 && binding && userSnap?.exists) {
      if (allocation) allocation.remaining = Math.max(0, allocation.remaining - amount);
      tx.set(binding.userRef, { environment, starterCredits: Math.max(0, balances.starterCredits - amount), updatedAt: now }, { merge: true });
      tx.set(binding.ledgerRef, { uid: owner, environment, starterCredits: Math.max(0, balances.starterCredits - amount), starterAllocations: allocations,
        ...(migration?.migration ? { starterAllocationMigration: migration.migration } : {}), updatedAt: now }, { merge: true });
      for (const receipt of migration?.receipts || []) tx.set(receipt.ref, { ...receipt.order, uid: owner, environment, packageName, productId,
        orderId: receipt.orderId, tokenHash: receipt.tokenHash, purchaseType: "topup", state: receipt.order.state || "paid", originalGrant: receipt.originalGrant,
        legacyAllocation: { version: 1, remainingAtAllocation: receipt.remaining, policy: "proportional_known_grants", historicalUsageInferred: false } }, { merge: true });
    }
    tx.set(orderRef, { uid: owner || null, environment, packageName, productId, orderId: classified.orderId, tokenHash,
      purchaseType: classified.productType === 1 ? "subscription" : "topup", state, refundCheckState: full ? "complete" : "active", refundCheckAt: order.refundCheckAt ?? 0, refundNumerator: n.toString(), refundDenominator: d.toString(),
      refundUnusedBasis: basis, refundCumulativeTarget: Math.max(previousTarget, target), refundedCredits: creditInteger(order.refundedCredits) + amount,
      quantity, quantityVoided, ...(evidence.currency ? { refundCurrency: evidence.currency, refundMoneyTotal: evidence.moneyTotal || evidence.denominator } : {}), updatedAt: now }, { merge: true });
    tx.set(tokenRef, { ...(token || {}), uid: owner || null, environment, packageName, productId, tokenHash,
      ...(classified.productType === 2 ? { revoked: full, refundReviewRequired: false } : {}), lastVoidedOrderId: classified.orderId, updatedAt: now }, { merge: true });
    const actionOrder = actionSnap.data()?.orderId;
    if (full && actionSnap.exists && !["complete", "canceled"].includes(actionSnap.data().state) && (actionOrder === classified.orderId || (!actionOrder && (classified.productType === 2 || token?.lastSuccessfulOrderId === classified.orderId)))) {
      tx.set(actionRef, { state: "canceled", reason: "confirmed_void", purchaseToken: null, leaseId: null, leaseUntil: 0, recoveryAt: 0, updatedAt: now }, { merge: true });
    }
    tx.create(auditRef, { uid: owner || null, environment, tokenHash, packageName, productId, kind: "voided", action: classified.voidedReason === 7 || evidence.chargeback ? "chargeback" : "refund",
      orderId: classified.orderId, refundType: classified.refundType, state, revokedCredits: amount, currentCycleMatched: matches,
      refundNumerator: n.toString(), refundDenominator: d.toString(), unusedBasis: basis, cumulativeTarget: Math.max(previousTarget, target), evidenceSource: evidence.source,
      ...(classified.productType === 2 ? { consumableClawback: allocation ? "allocated_matching_unused" : "no_matching_known_grant" } : {}), createdAt: now });
    return { kind: "voided", granted: false, revokedCredits: amount, state, reconciliationRequired: !owner || (classified.productType === 2 && !allocation && !full), financialPolicyPending: false };
  });
}

async function recordReconciliation({ db, classified, packageName, uid = null, environment, transactionGuard = null }) {
  const tokenHash = classified.purchaseToken ? purchaseTokenHash(classified.purchaseToken) : null;
  const key = purchaseTokenHash(JSON.stringify([environment, packageName, tokenHash, classified.orderId || null, classified.action]));
  await db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const ref = db.collection("googlePlayReconciliation").doc(key);
    const [snap, deletion] = await Promise.all([tx.get(ref), uid ? tx.get(db.collection("accountDeletions").doc(uid)) : null]);
    if (deletion?.exists) throw new Error("ACCOUNT_DELETING");
    if (!snap.exists) tx.create(ref, { uid, environment, tokenHash, packageName, kind: classified.kind, action: classified.action,
      orderId: classified.orderId || null, state: "policy_review_required", createdAt: Date.now() });
  });
  return { kind: classified.kind, granted: false, reconciliationRequired: true, financialPolicyPending: true };
}

async function processRefundReview({ db, classified, packageName, environment, playApi, transactionGuard, signal }) {
  const orderRef = googlePlayOrderRef(db, environment, packageName, classified.orderId);
  const auditRef = db.collection("googlePlayReconciliation").doc(purchaseTokenHash(JSON.stringify([environment, packageName, classified.orderId, classified.pendingRefundToken, "review"])));
  const fence = () => db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const [orderSnap, audit] = await Promise.all([tx.get(orderRef), tx.get(auditRef)]);
    const order = orderSnap.data();
    if (order?.accountDeleted) throw new Error("ACCOUNT_DELETING");
    if (!order?.uid) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    assertGooglePlayOrder(order, { uid: order.uid, environment, packageName, productId: order.productId, orderId: classified.orderId });
    if (classified.obfuscatedAccountId && classified.obfuscatedAccountId !== googlePlayAccountId(order.uid)) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_MISMATCH");
    if ((await tx.get(db.collection("accountDeletions").doc(order.uid))).exists) throw new Error("ACCOUNT_DELETING");
    if (!audit.exists) tx.create(auditRef, { uid: order.uid, environment, packageName, orderId: classified.orderId, kind: "refund_review", state: "review_pending", refundPreference: "NEUTRAL", sampleContentProvided: false, createdAt: Date.now() });
    return audit.data()?.state === "review_submitted";
  });
  if (await fence()) return { kind: "refund_review", granted: false, reviewSubmitted: true, duplicate: true };
  if (signal?.aborted) throw new Error("GOOGLE_PLAY_PROVIDER_ABORTED");
  await playApi.reviewRefund(packageName, classified.orderId, { pendingRefundToken: classified.pendingRefundToken, sampleContentProvided: false, refundPreference: "NEUTRAL" }, { signal });
  await db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const [audit, order] = await Promise.all([tx.get(auditRef), tx.get(orderRef)]);
    if (!order.data()?.uid) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
    assertGooglePlayOrder(order.data(), { uid: order.data().uid, environment, packageName, productId: order.data().productId, orderId: classified.orderId });
    if (order.data().accountDeleted) throw new Error("ACCOUNT_DELETING");
    if ((await tx.get(db.collection("accountDeletions").doc(order.data().uid))).exists) throw new Error("ACCOUNT_DELETING");
    if (audit.exists) tx.set(auditRef, { state: "review_submitted", updatedAt: Date.now() }, { merge: true });
  });
  return { kind: "refund_review", granted: false, reviewSubmitted: true };
}

export async function processRtdnPurchase({ db, packageName, classified, playApi, fieldValue, environment = billingEnvironment(), transactionGuard = null, signal = null, reviewLease = false }) {
  environment = billingEnvironment(environment);
  if (classified?.kind === "test") return { kind: "test", granted: false, accepted: true };
  if (classified?.kind === "voided") return reconcileGooglePlayVoidedPurchase({ db, classified, packageName, environment, transactionGuard, playApi, signal });
  if (classified?.kind === "refund_review") {
    if (reviewLease) return processRefundReview({ db, classified, packageName, environment, playApi, transactionGuard, signal });
    const eventId = purchaseTokenHash(JSON.stringify([packageName, classified.orderId, classified.pendingRefundToken, "review"]));
    const recorded = await recordFailedRtdnEvent({ db, eventId, classified, packageName, environment });
    const result = await executeGooglePlayRtdnEvent({ db, eventKey: recorded.eventKey, playApi, fieldValue, environment });
    return { kind: "refund_review", granted: false, reviewSubmitted: result.state === "complete", state: result.state };
  }
  if (!["subscription", "topup"].includes(classified?.kind) || classified.action === "unknown") return { kind: classified?.kind || "unknown", granted: false, ignored: true };
  if (!classified.purchaseToken) throw new Error("RTDN_PURCHASE_TOKEN_MISSING");
  const tokenRef = db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(classified.purchaseToken));
  const tokenSnap = await tokenRef.get();
  if (!tokenSnap.exists || !tokenSnap.data()?.uid) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
  const tokenData = tokenSnap.data();
  const uid = tokenData.uid;
  if (typeof uid !== "string" || !uid || uid.includes("/")) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
  assertBillingEnvironment(tokenData, environment);
  if ((await db.collection("accountDeletions").doc(uid).get()).exists) throw new Error("ACCOUNT_DELETING");
  if (classified.kind === "subscription") {
    const raw = await playApi.getSubscription(packageName, classified.purchaseToken, { signal });
    const details = subscriptionDetails(raw);
    if (environment === "staging" && !details.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_REQUIRED");
    if (classified.productId && details.productId !== classified.productId) throw new Error("RTDN_PRODUCT_MISMATCH");
    assertOwner(tokenData, uid, packageName, details.productId);
    if (tokenData.supersededBy) return { kind: "subscription", granted: false, ignored: true, staleToken: true };
    if (ACTIVE_SUBSCRIPTION_STATES.has(details.state) && details.expiryMillis > Date.now()) {
      return verifyAndGrantPurchase({ db, uid, productId: details.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "subscription", playApi: { ...playApi, getSubscription: async () => raw }, fieldValue, source: "rtdn", environment, transactionGuard, signal });
    }
    if (!REVOKED_SUBSCRIPTION_STATES.has(details.state) && !(ACTIVE_SUBSCRIPTION_STATES.has(details.state) && details.expiryMillis <= Date.now())) {
      return { kind: "subscription", state: details.state, granted: false, ignored: true };
    }
    const { userRef, ledgerRef } = refs(db, uid, classified.purchaseToken, "unused", environment);
    const revoked = await db.runTransaction(async tx => {
      if (transactionGuard) await transactionGuard(tx);
      const [userSnap, ledgerSnap, currentTokenSnap, deletion] = await Promise.all([tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(db.collection("accountDeletions").doc(uid))]);
      if (deletion.exists) throw new Error("ACCOUNT_DELETING");
      if (!currentTokenSnap.exists) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
      for (const snap of [userSnap, ledgerSnap, currentTokenSnap]) if (snap.exists) assertBillingEnvironment(snap.data(), environment);
      assertBinding(details, currentTokenSnap.data(), uid);
      assertOwner(currentTokenSnap.exists ? currentTokenSnap.data() : null, uid, packageName, details.productId);
      const user = userSnap.data() || {}, ledger = ledgerSnap.data() || {};
      const currentHash = ledger.googlePlayPurchaseTokenHash || user.googlePlayPurchaseTokenHash;
      if (currentTokenSnap.data()?.supersededBy || currentHash !== purchaseTokenHash(classified.purchaseToken)) return false;
      const currentOrder = ledger.subscriptionOrderId || user.subscriptionOrderId;
      if (currentOrder && currentOrder !== details.orderId) return false;
      const suspended = ["SUBSCRIPTION_STATE_ON_HOLD", "SUBSCRIPTION_STATE_PAUSED"].includes(details.state);
      const parked = ledger.monthlyCreditState === "suspended" ? Math.max(0, Number(ledger.monthlySuspendedRemaining) || 0) : balanceFrom(user, ledger).monthlyRemaining;
      const cycleRef = currentOrder ? googlePlayOrderRef(db, environment, packageName, currentOrder) : null;
      const cycle = cycleRef ? await tx.get(cycleRef) : null;
      if (cycle?.exists) assertGooglePlayOrder(cycle.data(), { uid, environment, packageName, productId: details.productId, orderId: currentOrder });
      if (cycle?.data()?.state === "revoked") return false;
      tx.set(userRef, { environment, isSubscribed: false, isPremium: false, monthlyRemaining: 0, storiesRemaining: 0, subscriptionState: details.state, subscriptionExpiryTime: details.expiryTime, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, environment, monthlyRemaining: 0, monthlyCreditState: suspended ? "suspended" : "expired", monthlySuspendedRemaining: suspended ? parked : 0, updatedAt: Date.now() }, { merge: true });
      if (!suspended && cycleRef) tx.set(cycleRef, { uid, environment, packageName, productId: details.productId, orderId: currentOrder, tokenHash: currentHash, state: "expired", refundCheckState: "complete", updatedAt: Date.now() }, { merge: true });
      if (details.state === "SUBSCRIPTION_STATE_EXPIRED") tx.set(db.collection("users").doc(uid)
        .collection(environment === "staging" ? "stagingBilling" : "billing").doc("subscription"), {
        uid, environment, tokenHash: purchaseTokenHash(classified.purchaseToken), purchaseToken: null,
        packageName, productId: details.productId, subscriptionState: details.state,
        expiryTime: details.expiryTime, updatedAt: Date.now(),
      });
      return true;
    });
    return { kind: "subscription", productId: details.productId, state: details.state, granted: false, revoked, ...(revoked ? { monthlyRemaining: 0 } : { staleToken: true }) };
  }
  if (classified.productId !== GOOGLE_PLAY_SKUS.topup) throw new Error("RTDN_PRODUCT_MISMATCH");
  assertOwner(tokenData, uid, packageName, classified.productId);
  const raw = await playApi.getProduct(packageName, classified.productId, classified.purchaseToken, { signal });
  const details = productDetails(raw, classified.productId);
  if (environment === "staging" && !details.testPurchase) throw new Error("GOOGLE_PLAY_STAGING_TEST_PURCHASE_REQUIRED");
  if (details.purchaseState === 1 && details.orderId) {
    return reconcileGooglePlayVoidedPurchase({ db, classified: { kind: "voided", purchaseToken: classified.purchaseToken, orderId: details.orderId, productType: 2, refundType: 1 }, packageName, uid, environment, transactionGuard, playApi, signal });
  }
  if (details.purchaseState !== 0 || classified.action === "canceled") {
    // Pending/canceled notification alone is not a confirmed financial refund.
    throw new Error("GOOGLE_PLAY_REFUND_EVIDENCE_PENDING");
  }
  if (details.refundableQuantity < details.quantity && details.orderId) {
    await reconcileGooglePlayVoidedPurchase({ db, classified: { kind: "voided", purchaseToken: classified.purchaseToken, orderId: details.orderId, productType: 2, refundType: 2 }, packageName, uid, environment, transactionGuard, playApi: { ...playApi, getProduct: async () => raw }, signal });
  }
  // Rewards are not part of the configured paid-SKU offer; do not invent grants.
  if (classified.action === "rewarded") return recordReconciliation({ db, classified, packageName, uid, environment, transactionGuard });
  return verifyAndGrantPurchase({ db, uid, productId: classified.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "topup", playApi: { ...playApi, getProduct: async () => raw }, fieldValue, source: "rtdn", environment, transactionGuard, signal });
}

export { ACTIVE_SUBSCRIPTION_STATES, REVOKED_SUBSCRIPTION_STATES };
