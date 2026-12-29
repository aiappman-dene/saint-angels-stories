import crypto from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { GOOGLE_PLAY_SKUS, assertBillingEnvironment, billingEnvironment, billingRecoveryShard } from "./google-play-billing.js";
import { executeGooglePlayProviderAction } from "./billing-recovery.js";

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
    getProduct: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}`, options),
    acknowledgeSubscription: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/subscriptions/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:acknowledge`, { ...options, method: "POST", body: "{}" }),
    consumeProduct: (pkg, productId, token, options = {}) => request(`/applications/${encodeURIComponent(pkg)}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(token)}:consume`, { ...options, method: "POST", body: "{}" }),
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
  if (raw?.quantity != null && Number(raw.quantity) !== 1) throw new Error("GOOGLE_PLAY_PRODUCT_QUANTITY_UNSUPPORTED");
  if (!Number.isInteger(raw?.purchaseState) || ![0, 1, 2].includes(raw.purchaseState) || !Number.isInteger(raw?.consumptionState) || ![0, 1].includes(raw.consumptionState)) throw new Error("GOOGLE_PLAY_PRODUCT_STATE_INVALID");
  return {
    productId, orderId: raw?.orderId || null, purchaseState: Number(raw?.purchaseState),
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
function providerActionKey(token, kind) { return `${purchaseTokenHash(token)}-${kind}`; }
export function assertOwner(tokenData, uid, packageName, productId) {
  if (tokenData && tokenData.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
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
  const linkedRef = details.linkedToken && details.linkedToken !== token
    ? db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(details.linkedToken)) : null;
  return db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const [userSnap, ledgerSnap, tokenSnap, eventSnap, actionSnap, linkedSnap, deletionSnap] = await Promise.all([
      tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(eventRef), tx.get(actionRef), linkedRef ? tx.get(linkedRef) : null, tx.get(db.collection("accountDeletions").doc(uid)),
    ]);
    if (deletionSnap.exists) throw new Error("ACCOUNT_DELETING");
    for (const snap of [userSnap, ledgerSnap, tokenSnap, eventSnap, actionSnap, linkedSnap]) {
      if (snap?.exists) assertBillingEnvironment(snap.data(), environment);
    }
    const user = userSnap.exists ? userSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    const tokenData = tokenSnap.exists ? tokenSnap.data() : null;
    assertOwner(tokenData, uid, packageName, details.productId);
    assertBinding(details, tokenData, uid, expectedAccountId);
    if (linkedSnap?.exists) assertOwner(linkedSnap.data(), uid, packageName, details.productId);
    if (tokenData?.supersededBy) throw new Error("GOOGLE_PLAY_PURCHASE_TOKEN_STALE");
    if (actionSnap.exists) assertOwner(actionSnap.data(), uid, packageName, details.productId);
    if (eventSnap.exists && eventSnap.data()?.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    if (eventSnap.exists && eventSnap.data()?.productId && eventSnap.data().productId !== details.productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
    const current = balanceFrom(user, ledger);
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
      if (linkedRef) tx.set(linkedRef, {
        uid, environment, tokenHash: linkedHash, packageName, productId: details.productId,
        purchaseType: "subscription", supersededBy: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(userRef, {
        environment, isSubscribed: true, isPremium: true,
        monthlyRemaining: grant ? 30 : current.monthlyRemaining, storiesRemaining: grant ? 30 : current.monthlyRemaining,
        ...(grant ? { subscriptionStartDate: Date.now() } : {}),
        subscriptionExpiryTime: details.expiryTime, subscriptionOrderId: details.orderId,
        subscriptionState: details.state, googlePlayProductId: details.productId,
        googlePlayPurchaseTokenHash: tokenHash, updatedAt: Date.now(),
      }, { merge: true });
      tx.set(ledgerRef, {
        uid, environment, monthlyRemaining: grant ? 30 : current.monthlyRemaining, bonusCredits: current.bonusCredits,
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
      tx.set(userRef, { environment, starterCredits: current.starterCredits + 3, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, environment, starterCredits: current.starterCredits + 3, updatedAt: Date.now() }, { merge: true });
    }
    const event = {
      uid, environment, tokenHash, orderId: details.orderId, productId: details.productId, source,
      action: kind === "subscription" && details.state === "SUBSCRIPTION_STATE_IN_GRACE_PERIOD" ? "grant_deferred" : "grant",
      credits: grant ? (kind === "subscription" ? 30 : 3) : 0, createdAt: Date.now(),
    };
    if (!eventSnap.exists) tx.create(eventRef, event);
    else if (eventSnap.data()?.action === "grant_deferred" && details.state !== "SUBSCRIPTION_STATE_IN_GRACE_PERIOD") tx.set(eventRef, event, { merge: true });
    tx.set(tokenRef, {
      uid, environment, tokenHash, packageName, productId: details.productId, purchaseType: kind,
      testPurchase: details.testPurchase,
      ...(details.accountId ? { accountId: details.accountId } : {}),
      lastSuccessfulOrderId: details.orderId, updatedAt: Date.now(),
    }, { merge: true });
    const needsAction = kind === "subscription" ? !details.acknowledged : details.consumptionState !== 1;
    if (needsAction && (!actionSnap.exists || actionSnap.data()?.state === "pending")) {
      // Raw token is server-private and retained only for provider retry. Never
      // expose the outbox to client Firestore access or logs.
      tx.set(actionRef, {
        uid, environment, recoveryShard: billingRecoveryShard(actionKey), tokenHash, purchaseToken: token, packageName, productId: details.productId,
        kind: actionKind, grantEventKey: key, state: "pending",
        ...(!actionSnap.exists ? { attempts: 0, nextAttemptAt: 0, recoveryAt: 0, leaseUntil: 0, createdAt: Date.now() } : {}), updatedAt: Date.now(),
      }, { merge: true });
    }
    return {
      ...current, ...(kind === "subscription" ? { monthlyRemaining: grant ? 30 : current.monthlyRemaining } : { starterCredits: current.starterCredits + (grant ? 3 : 0) }),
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

async function recordReconciliation({ db, classified, packageName, uid = null, environment, transactionGuard = null }) {
  const tokenHash = classified.purchaseToken ? purchaseTokenHash(classified.purchaseToken) : null;
  const key = purchaseTokenHash(JSON.stringify({ environment, packageName, ...classified }));
  await db.runTransaction(async tx => {
    if (transactionGuard) await transactionGuard(tx);
    const ref = db.collection("googlePlayReconciliation").doc(key);
    const [snap, token] = await Promise.all([tx.get(ref), tokenHash ? tx.get(db.collection("googlePlayPurchaseTokens").doc(tokenHash)) : null]);
    if (token?.exists) {
      assertBillingEnvironment(token.data(), environment);
      if (uid && token.data().uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
      if (token.data().packageName && token.data().packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
      uid = token.data().uid || uid;
    }
    const deletion = uid ? await tx.get(db.collection("accountDeletions").doc(uid)) : null;
    if (deletion?.exists) throw new Error("ACCOUNT_DELETING");
    if (!snap.exists) tx.create(ref, {
      uid, environment, tokenHash, packageName, kind: classified.kind, action: classified.action,
      orderId: classified.orderId || null, refundType: classified.refundType || null,
      state: "policy_review_required", createdAt: Date.now(),
    });
  });
  return { kind: classified.kind, granted: false, reconciliationRequired: true, financialPolicyPending: true };
}

export async function processRtdnPurchase({ db, packageName, classified, playApi, fieldValue, environment = billingEnvironment(), transactionGuard = null, signal = null }) {
  environment = billingEnvironment(environment);
  if (classified?.kind === "test") return { kind: "test", granted: false, accepted: true };
  if (["voided", "refund_review"].includes(classified?.kind)) return recordReconciliation({ db, classified, packageName, environment, transactionGuard });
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
      tx.set(userRef, { environment, isSubscribed: false, isPremium: false, monthlyRemaining: 0, storiesRemaining: 0, subscriptionState: details.state, subscriptionExpiryTime: details.expiryTime, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, environment, monthlyRemaining: 0, updatedAt: Date.now() }, { merge: true });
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
  if (details.purchaseState !== 0 || classified.action === "canceled") {
    return recordReconciliation({ db, classified: { ...classified, action: "canceled" }, packageName, uid, environment, transactionGuard });
  }
  // Rewards are not part of the configured paid-SKU offer; do not invent grants.
  if (classified.action === "rewarded") return recordReconciliation({ db, classified, packageName, uid, environment, transactionGuard });
  return verifyAndGrantPurchase({ db, uid, productId: classified.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "topup", playApi: { ...playApi, getProduct: async () => raw }, fieldValue, source: "rtdn", environment, transactionGuard, signal });
}

export { ACTIVE_SUBSCRIPTION_STATES, REVOKED_SUBSCRIPTION_STATES };
