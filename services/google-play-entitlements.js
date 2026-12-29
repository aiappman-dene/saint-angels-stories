import crypto from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { GOOGLE_PLAY_SKUS } from "./google-play-billing.js";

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
    const client = await googleAuth.getClient();
    const token = await client.getAccessToken();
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
    getSubscription: (pkg, token) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`),
    getProduct: (pkg, productId, token) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`),
    acknowledgeSubscription: (pkg, productId, token) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, { method: "POST", body: "{}" }),
    consumeProduct: (pkg, productId, token) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:consume`, { method: "POST", body: "{}" }),
  };
}

function subscriptionDetails(raw) {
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
  };
}

function productDetails(raw, productId) {
  if (raw?.productId && raw.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
  if (raw?.quantity != null && Number(raw.quantity) !== 1) throw new Error("GOOGLE_PLAY_PRODUCT_QUANTITY_UNSUPPORTED");
  return {
    productId, orderId: raw?.orderId || null, purchaseState: Number(raw?.purchaseState),
    consumptionState: Number(raw?.consumptionState), accountId: raw?.obfuscatedExternalAccountId || null,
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

function refs(db, uid, token, eventKey) {
  const userRef = db.collection("users").doc(uid);
  return {
    userRef, ledgerRef: userRef.collection("billing").doc("ledger"),
    tokenRef: db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(token)),
    eventRef: db.collection("googlePlayEntitlements").doc(eventKey),
  };
}
function providerActionKey(token, kind) { return `${purchaseTokenHash(token)}-${kind}`; }
function assertOwner(tokenData, uid, packageName, productId) {
  if (tokenData && tokenData.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
  if (tokenData?.packageName && tokenData.packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
  if (tokenData?.productId && tokenData.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
}
function assertBinding(details, tokenData, uid, expectedAccountId) {
  const expected = expectedAccountId || tokenData?.accountId || (details.accountId ? googlePlayAccountId(uid) : null);
  if (details.accountId && expected && details.accountId !== expected) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_MISMATCH");
  // An already claimed legacy token may restore without a Play binding. New
  // unbound first claims fail closed when binding is required. Never migrate
  // an unknown unbound token to an arbitrary account automatically.
  if (!details.accountId && expected && (!tokenData || tokenData.accountId)) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_MISSING");
}

async function grantPurchase({ db, uid, token, packageName, details, fieldValue, source, kind, expectedAccountId }) {
  const tokenHash = purchaseTokenHash(token);
  // A successful subscription order is unique per paid cycle, even across a
  // linked token replacement. Expiry and latestOrderId are not paid evidence.
  const key = kind === "subscription"
    ? purchaseTokenHash(`subscription-grant:${details.productId}:${details.orderId}`)
    : entitlementEventKey({ purchaseToken: token, action: "topup-grant" });
  const { userRef, ledgerRef, tokenRef, eventRef } = refs(db, uid, token, key);
  const actionKind = kind === "subscription" ? "acknowledge" : "consume";
  const actionKey = providerActionKey(token, actionKind);
  const actionRef = db.collection("googlePlayProviderActions").doc(actionKey);
  const linkedRef = details.linkedToken && details.linkedToken !== token
    ? db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(details.linkedToken)) : null;
  return db.runTransaction(async tx => {
    const [userSnap, ledgerSnap, tokenSnap, eventSnap, actionSnap, linkedSnap] = await Promise.all([
      tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(eventRef), tx.get(actionRef), linkedRef ? tx.get(linkedRef) : null,
    ]);
    const user = userSnap.exists ? userSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    const tokenData = tokenSnap.exists ? tokenSnap.data() : null;
    assertOwner(tokenData, uid, packageName, details.productId);
    assertBinding(details, tokenData, uid, expectedAccountId);
    if (linkedSnap?.exists) assertOwner(linkedSnap.data(), uid, packageName, details.productId);
    if (tokenData?.supersededBy) throw new Error("GOOGLE_PLAY_PURCHASE_TOKEN_STALE");
    if (eventSnap.exists && eventSnap.data()?.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    const current = balanceFrom(user, ledger);
    let grant = !eventSnap.exists;
    // The old implementation persisted purchaseType only in the same durable
    // transaction as its consumable grant. Treat that as a migration receipt
    // even when its event key included an absent or subsequently changed order.
    if (kind === "topup" && tokenData?.purchaseType === "topup") grant = false;
    if (kind === "subscription") {
      const currentHash = ledger.googlePlayPurchaseTokenHash || user.googlePlayPurchaseTokenHash;
      const linkedHash = linkedRef ? purchaseTokenHash(details.linkedToken) : null;
      if (currentHash && currentHash !== tokenHash && currentHash !== linkedHash && Date.parse(ledger.billingCycleEnd || user.subscriptionExpiryTime) > Date.now()) {
        throw new Error("GOOGLE_PLAY_SUBSCRIPTION_REPLACEMENT_REQUIRED");
      }
      const currentOrder = ledger.subscriptionOrderId || user.subscriptionOrderId;
      if (eventSnap.exists && currentHash === tokenHash && currentOrder && currentOrder !== details.orderId) {
        // A delayed API snapshot for an already-granted older cycle must not
        // roll back the current order/access expiry or reset spent credits.
        return { ...current, actionKey: null };
      }
      // Preserve spent balances when upgrading the old expiry-keyed ledger.
      if (user.subscriptionOrderId === details.orderId && (!currentHash || currentHash === tokenHash || currentHash === linkedHash)) grant = false;
      if (linkedRef) tx.set(linkedRef, {
        uid, tokenHash: linkedHash, packageName, productId: details.productId,
        purchaseType: "subscription", supersededBy: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(userRef, {
        isSubscribed: true, isPremium: true,
        monthlyRemaining: grant ? 30 : current.monthlyRemaining, storiesRemaining: grant ? 30 : current.monthlyRemaining,
        ...(grant ? { subscriptionStartDate: Date.now() } : {}),
        subscriptionExpiryTime: details.expiryTime, subscriptionOrderId: details.orderId,
        subscriptionState: details.state, googlePlayProductId: details.productId,
        googlePlayPurchaseTokenHash: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(ledgerRef, {
        uid, monthlyRemaining: grant ? 30 : current.monthlyRemaining, bonusCredits: current.bonusCredits,
        billingCycleEnd: details.expiryTime, subscriptionOrderId: details.orderId,
        googlePlayPurchaseTokenHash: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
    } else if (grant) {
      tx.set(userRef, { starterCredits: fieldValue.increment(3), updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, starterCredits: fieldValue.increment(3), updatedAt: Date.now() }, { merge: true });
    }
    if (!eventSnap.exists) tx.create(eventRef, {
      uid, tokenHash, orderId: details.orderId, productId: details.productId, source,
      action: "grant", credits: grant ? (kind === "subscription" ? 30 : 3) : 0, createdAt: Date.now(),
    });
    tx.set(tokenRef, {
      uid, tokenHash, packageName, productId: details.productId, purchaseType: kind,
      ...(details.accountId ? { accountId: details.accountId } : {}),
      lastSuccessfulOrderId: details.orderId, updatedAt: Date.now(),
    }, { merge: true });
    const needsAction = kind === "subscription" ? !details.acknowledged : details.consumptionState !== 1;
    if (needsAction && (!actionSnap.exists || actionSnap.data()?.state === "pending")) {
      // Raw token is server-private and retained only for provider retry. Never
      // expose the outbox to client Firestore access or logs.
      tx.set(actionRef, {
        uid, tokenHash, purchaseToken: token, packageName, productId: details.productId,
        kind: actionKind, grantEventKey: key, state: "pending", updatedAt: Date.now(),
      }, { merge: true });
    }
    return {
      ...current, ...(kind === "subscription" ? { monthlyRemaining: grant ? 30 : current.monthlyRemaining } : { starterCredits: current.starterCredits + (grant ? 3 : 0) }),
      actionKey: needsAction ? actionKey : null,
    };
  });
}

// Claims a persisted task with a bounded lease; failures return it to pending.
// A provider success followed by a process/commit crash is detected by reading
// Play on retry. No credit grant occurs here, and concurrent callers cannot
// invoke the same provider action while its lease is held.
export async function retryGooglePlayProviderAction({ db, actionKey, playApi, now = Date.now() }) {
  const actionRef = db.collection("googlePlayProviderActions").doc(actionKey);
  const leaseId = crypto.randomUUID();
  const action = await db.runTransaction(async tx => {
    const snap = await tx.get(actionRef);
    if (!snap.exists || ["complete", "canceled"].includes(snap.data()?.state)) return null;
    const data = snap.data();
    if (data.state === "in_flight" && data.leaseUntil > now) return null;
    if (!["acknowledge", "consume"].includes(data.kind)) throw new Error("GOOGLE_PLAY_PROVIDER_ACTION_INVALID");
    const tokenRef = db.collection("googlePlayPurchaseTokens").doc(data.tokenHash);
    const [tokenSnap, grantSnap] = await Promise.all([
      tx.get(tokenRef), tx.get(db.collection("googlePlayEntitlements").doc(data.grantEventKey)),
    ]);
    if (!tokenSnap.exists || !grantSnap.exists || grantSnap.data()?.uid !== data.uid) throw new Error("GOOGLE_PLAY_DURABLE_GRANT_MISSING");
    assertOwner(tokenSnap.data(), data.uid, data.packageName, data.productId);
    if (tokenSnap.data()?.supersededBy) {
      tx.set(actionRef, { state: "canceled", updatedAt: now }, { merge: true });
      return null;
    }
    tx.set(actionRef, { state: "in_flight", leaseId, leaseUntil: now + 60000, attempts: Number(data.attempts || 0) + 1, updatedAt: now }, { merge: true });
    return data;
  });
  if (!action) {
    const snap = await actionRef.get();
    return { providerActionPending: snap.exists && !["complete", "canceled"].includes(snap.data()?.state) };
  }
  try {
    if (action.kind === "acknowledge") {
      const raw = await playApi.getSubscription(action.packageName, action.purchaseToken);
      const details = subscriptionDetails(raw);
      if (!ACTIVE_SUBSCRIPTION_STATES.has(details.state) || details.expiryMillis <= Date.now()) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_NOT_ACTIVE");
      if (!details.acknowledged) await playApi.acknowledgeSubscription(action.packageName, action.productId, action.purchaseToken);
    } else {
      const raw = await playApi.getProduct(action.packageName, action.productId, action.purchaseToken);
      const details = productDetails(raw, action.productId);
      if (details.purchaseState !== 0) throw new Error("GOOGLE_PLAY_PRODUCT_NOT_PURCHASED");
      if (details.consumptionState !== 1) await playApi.consumeProduct(action.packageName, action.productId, action.purchaseToken);
    }
    await db.runTransaction(async tx => {
      const snap = await tx.get(actionRef);
      if (snap.data()?.leaseId === leaseId) tx.set(actionRef, { state: "complete", leaseUntil: 0, updatedAt: Date.now() }, { merge: true });
    });
    return { providerActionPending: false };
  } catch (error) {
    await db.runTransaction(async tx => {
      const snap = await tx.get(actionRef);
      if (snap.data()?.leaseId === leaseId) tx.set(actionRef, { state: "pending", leaseUntil: 0, lastError: String(error.status || error.code || "PROVIDER_ACTION_FAILED"), updatedAt: Date.now() }, { merge: true });
    });
    throw error;
  }
}

// Bounded, explicit outbox drain for a separately authorised server worker.
// Does not install any schedule, start a service, or enable billing/RTDN.
export async function retryPendingGooglePlayProviderActions({ db, playApi, limit = 20, now = Date.now() }) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error("GOOGLE_PLAY_RETRY_LIMIT_INVALID");
  const collection = db.collection("googlePlayProviderActions");
  const pending = await collection.where("state", "==", "pending").limit(limit).get();
  const expired = await collection.where("state", "==", "in_flight").where("leaseUntil", "<=", now).limit(limit).get();
  const ids = [...new Set([...pending.docs, ...expired.docs].map(doc => doc.id))].slice(0, limit);
  const results = [];
  for (const actionKey of ids) {
    try { results.push({ actionKey, ...await retryGooglePlayProviderAction({ db, actionKey, playApi, now }) }); }
    catch (error) { results.push({ actionKey, providerActionPending: true, error: String(error.status || error.code || "PROVIDER_ACTION_FAILED") }); }
  }
  return results;
}

export async function verifyAndGrantPurchase({ db, uid, productId, purchaseToken, packageName, purchaseType, playApi, fieldValue, source = "direct", expectedAccountId = process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED === "true" ? googlePlayAccountId(uid) : null }) {
  if (!uid || typeof purchaseToken !== "string" || !purchaseToken || !packageName) throw new Error("GOOGLE_PLAY_PURCHASE_INVALID");
  let kind, details;
  if (productId === GOOGLE_PLAY_SKUS.subscription && purchaseType === "subscription") {
    kind = "subscription";
    details = subscriptionDetails(await playApi.getSubscription(packageName, purchaseToken));
    if (!ACTIVE_SUBSCRIPTION_STATES.has(details.state) || details.expiryMillis <= Date.now()) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_NOT_ACTIVE");
    if (typeof details.orderId !== "string" || !details.orderId.trim()) throw new Error("GOOGLE_PLAY_SUCCESSFUL_ORDER_MISSING");
  } else if (productId === GOOGLE_PLAY_SKUS.topup && ["topup", "pack"].includes(purchaseType)) {
    kind = "topup";
    details = productDetails(await playApi.getProduct(packageName, productId, purchaseToken), productId);
    if (details.purchaseState !== 0) throw new Error("GOOGLE_PLAY_PRODUCT_NOT_PURCHASED");
  } else throw new Error("GOOGLE_PLAY_PRODUCT_TYPE_MISMATCH");
  const { actionKey, ...balance } = await grantPurchase({ db, uid, token: purchaseToken, packageName, details, fieldValue, source, kind, expectedAccountId });
  const action = actionKey ? await retryGooglePlayProviderAction({ db, actionKey, playApi }) : { providerActionPending: false };
  return { kind, productId, purchaseToken, ...balance, ...action };
}

async function recordReconciliation({ db, classified, packageName, uid = null }) {
  const tokenHash = classified.purchaseToken ? purchaseTokenHash(classified.purchaseToken) : null;
  const key = purchaseTokenHash(JSON.stringify({ packageName, ...classified }));
  await db.runTransaction(async tx => {
    const ref = db.collection("googlePlayReconciliation").doc(key);
    const snap = await tx.get(ref);
    if (!snap.exists) tx.create(ref, {
      uid, tokenHash, packageName, kind: classified.kind, action: classified.action,
      orderId: classified.orderId || null, refundType: classified.refundType || null,
      state: "policy_review_required", createdAt: Date.now(),
    });
  });
  return { kind: classified.kind, granted: false, reconciliationRequired: true, financialPolicyPending: true };
}

export async function processRtdnPurchase({ db, packageName, classified, playApi, fieldValue }) {
  if (classified?.kind === "test") return { kind: "test", granted: false, accepted: true };
  if (["voided", "refund_review"].includes(classified?.kind)) return recordReconciliation({ db, classified, packageName });
  if (!["subscription", "topup"].includes(classified?.kind) || classified.action === "unknown") return { kind: classified?.kind || "unknown", granted: false, ignored: true };
  if (!classified.purchaseToken) throw new Error("RTDN_PURCHASE_TOKEN_MISSING");
  const tokenRef = db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(classified.purchaseToken));
  const tokenSnap = await tokenRef.get();
  if (!tokenSnap.exists || !tokenSnap.data()?.uid) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
  const tokenData = tokenSnap.data();
  const uid = tokenData.uid;
  if (classified.kind === "subscription") {
    const raw = await playApi.getSubscription(packageName, classified.purchaseToken);
    const details = subscriptionDetails(raw);
    if (classified.productId && details.productId !== classified.productId) throw new Error("RTDN_PRODUCT_MISMATCH");
    assertOwner(tokenData, uid, packageName, details.productId);
    if (tokenData.supersededBy) return { kind: "subscription", granted: false, ignored: true, staleToken: true };
    if (ACTIVE_SUBSCRIPTION_STATES.has(details.state) && details.expiryMillis > Date.now()) {
      return verifyAndGrantPurchase({ db, uid, productId: details.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "subscription", playApi: { ...playApi, getSubscription: async () => raw }, fieldValue, source: "rtdn" });
    }
    if (!REVOKED_SUBSCRIPTION_STATES.has(details.state) && !(ACTIVE_SUBSCRIPTION_STATES.has(details.state) && details.expiryMillis <= Date.now())) {
      return { kind: "subscription", state: details.state, granted: false, ignored: true };
    }
    const { userRef, ledgerRef } = refs(db, uid, classified.purchaseToken, "unused");
    const revoked = await db.runTransaction(async tx => {
      const [userSnap, ledgerSnap, currentTokenSnap] = await Promise.all([tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef)]);
      assertOwner(currentTokenSnap.exists ? currentTokenSnap.data() : null, uid, packageName, details.productId);
      const user = userSnap.data() || {}, ledger = ledgerSnap.data() || {};
      const currentHash = ledger.googlePlayPurchaseTokenHash || user.googlePlayPurchaseTokenHash;
      if (currentTokenSnap.data()?.supersededBy || currentHash !== purchaseTokenHash(classified.purchaseToken)) return false;
      const currentOrder = ledger.subscriptionOrderId || user.subscriptionOrderId;
      if (currentOrder && details.orderId && currentOrder !== details.orderId) return false;
      tx.set(userRef, { isSubscribed: false, isPremium: false, monthlyRemaining: 0, storiesRemaining: 0, subscriptionState: details.state, subscriptionExpiryTime: details.expiryTime, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, monthlyRemaining: 0, updatedAt: Date.now() }, { merge: true });
      return true;
    });
    return { kind: "subscription", productId: details.productId, state: details.state, granted: false, revoked, ...(revoked ? { monthlyRemaining: 0 } : { staleToken: true }) };
  }
  if (classified.productId !== GOOGLE_PLAY_SKUS.topup) throw new Error("RTDN_PRODUCT_MISMATCH");
  assertOwner(tokenData, uid, packageName, classified.productId);
  const raw = await playApi.getProduct(packageName, classified.productId, classified.purchaseToken);
  const details = productDetails(raw, classified.productId);
  if (details.purchaseState !== 0 || classified.action === "canceled") {
    return recordReconciliation({ db, classified: { ...classified, action: "canceled" }, packageName, uid });
  }
  // Rewards are not part of the configured paid-SKU offer; do not invent grants.
  if (classified.action === "rewarded") return recordReconciliation({ db, classified, packageName, uid });
  return verifyAndGrantPurchase({ db, uid, productId: classified.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "topup", playApi: { ...playApi, getProduct: async () => raw }, fieldValue, source: "rtdn" });
}

export { ACTIVE_SUBSCRIPTION_STATES, REVOKED_SUBSCRIPTION_STATES };
