import crypto from "node:crypto";
import { GoogleAuth } from "google-auth-library";
import { GOOGLE_PLAY_SKUS } from "./google-play-billing.js";

const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const PLAY_ROOT = "https://androidpublisher.googleapis.com/androidpublisher/v3";
const ACTIVE_SUBSCRIPTION_STATES = new Set([
  "SUBSCRIPTION_STATE_ACTIVE",
  "SUBSCRIPTION_STATE_IN_GRACE_PERIOD",
]);
const REVOKED_SUBSCRIPTION_STATES = new Set([
  "SUBSCRIPTION_STATE_EXPIRED",
  "SUBSCRIPTION_STATE_ON_HOLD",
  "SUBSCRIPTION_STATE_PAUSED",
]);

export function purchaseTokenHash(token) {
  return crypto.createHash("sha256").update(String(token)).digest("hex");
}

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
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
    const text = await response.text();
    let body = {};
    try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
    if (!response.ok) {
      const error = new Error(`Google Play API ${response.status}`);
      error.status = response.status;
      error.body = body;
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

function subscriptionDetails(playPurchase) {
  const item = playPurchase?.lineItems?.[0] || {};
  return {
    productId: item.productId || null,
    orderId: item.latestSuccessfulOrderId || playPurchase?.latestOrderId || null,
    expiryTime: item.expiryTime || null,
    state: String(playPurchase?.subscriptionState || ""),
    acknowledged: playPurchase?.acknowledgementState === "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
  };
}

function productDetails(playPurchase, productId) {
  return {
    productId,
    orderId: playPurchase?.orderId || null,
    purchaseState: Number(playPurchase?.purchaseState),
    acknowledged: Number(playPurchase?.acknowledgementState) === 1,
    consumptionState: Number(playPurchase?.consumptionState),
  };
}

function balanceFrom(data = {}, ledger = {}) {
  return {
    monthlyRemaining: Math.max(0, Number(ledger.monthlyRemaining ?? data.monthlyRemaining ?? data.storiesRemaining ?? 0)),
    bonusCredits: Math.max(0, Number(ledger.bonusCredits ?? data.bonusCredits ?? data.extraStoryCredits ?? 0)),
    starterCredits: Math.max(0, Number(ledger.starterCredits ?? data.starterCredits ?? 0)),
  };
}

function refs(db, uid, token, eventKey) {
  const userRef = db.collection("users").doc(uid);
  const ledgerRef = userRef.collection("billing").doc("ledger");
  const tokenRef = db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(token));
  const eventRef = db.collection("googlePlayEntitlements").doc(eventKey);
  return { userRef, ledgerRef, tokenRef, eventRef };
}

async function grantSubscription({ db, uid, token, packageName, details, fieldValue, source }) {
  const period = details.expiryTime || "unknown";
  const key = entitlementEventKey({ purchaseToken: token, orderId: details.orderId, period, action: "subscription-grant" });
  const { userRef, ledgerRef, tokenRef, eventRef } = refs(db, uid, token, key);
  return db.runTransaction(async (tx) => {
    const [userSnap, ledgerSnap, tokenSnap, eventSnap] = await Promise.all([
      tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(eventRef),
    ]);
    if (tokenSnap.exists && tokenSnap.data()?.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    const user = userSnap.exists ? userSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    if (!eventSnap.exists) {
      tx.set(userRef, {
        isSubscribed: true,
        isPremium: true,
        monthlyRemaining: 30,
        storiesRemaining: 30,
        subscriptionStartDate: Date.now(),
        subscriptionExpiryTime: details.expiryTime,
        subscriptionOrderId: details.orderId,
        googlePlayProductId: details.productId,
        updatedAt: Date.now(),
      }, { merge: true });
      tx.set(ledgerRef, {
        uid,
        monthlyRemaining: 30,
        bonusCredits: Number(ledger.bonusCredits ?? user.bonusCredits ?? 0),
        billingCycleEnd: details.expiryTime,
        updatedAt: Date.now(),
      }, { merge: true });
      tx.create(eventRef, { uid, tokenHash: purchaseTokenHash(token), orderId: details.orderId, period, productId: details.productId, source, action: "grant", createdAt: Date.now() });
    }
    tx.set(tokenRef, { uid, tokenHash: purchaseTokenHash(token), packageName, productId: details.productId, purchaseType: "subscription", updatedAt: Date.now() }, { merge: true });
    return { ...balanceFrom(user, ledger), monthlyRemaining: eventSnap.exists ? balanceFrom(user, ledger).monthlyRemaining : 30 };
  });
}

async function grantTopup({ db, uid, token, packageName, details, fieldValue, source }) {
  const key = entitlementEventKey({ purchaseToken: token, orderId: details.orderId, action: "topup-grant" });
  const { userRef, ledgerRef, tokenRef, eventRef } = refs(db, uid, token, key);
  return db.runTransaction(async (tx) => {
    const [userSnap, ledgerSnap, tokenSnap, eventSnap] = await Promise.all([
      tx.get(userRef), tx.get(ledgerRef), tx.get(tokenRef), tx.get(eventRef),
    ]);
    if (tokenSnap.exists && tokenSnap.data()?.uid !== uid) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
    const user = userSnap.exists ? userSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    const current = balanceFrom(user, ledger);
    if (!eventSnap.exists) {
      tx.set(userRef, { starterCredits: fieldValue.increment(3), updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, starterCredits: fieldValue.increment(3), updatedAt: Date.now() }, { merge: true });
      tx.create(eventRef, { uid, tokenHash: purchaseTokenHash(token), orderId: details.orderId, productId: details.productId, source, action: "grant", createdAt: Date.now() });
    }
    tx.set(tokenRef, { uid, tokenHash: purchaseTokenHash(token), packageName, productId: details.productId, purchaseType: "topup", updatedAt: Date.now() }, { merge: true });
    return { monthlyRemaining: current.monthlyRemaining, bonusCredits: current.bonusCredits, starterCredits: current.starterCredits + (eventSnap.exists ? 0 : 3) };
  });
}

export async function verifyAndGrantPurchase({ db, uid, productId, purchaseToken, packageName, purchaseType, playApi, fieldValue, source = "direct" }) {
  if (productId === GOOGLE_PLAY_SKUS.subscription && purchaseType === "subscription") {
    const raw = await playApi.getSubscription(packageName, purchaseToken);
    const details = subscriptionDetails(raw);
    if (details.productId !== productId) throw new Error("GOOGLE_PLAY_PRODUCT_MISMATCH");
    if (!ACTIVE_SUBSCRIPTION_STATES.has(details.state) || !details.expiryTime || Date.parse(details.expiryTime) <= Date.now()) throw new Error("GOOGLE_PLAY_SUBSCRIPTION_NOT_ACTIVE");
    if (!details.acknowledged) await playApi.acknowledgeSubscription(packageName, productId, purchaseToken);
    const balance = await grantSubscription({ db, uid, token: purchaseToken, packageName, details, fieldValue, source });
    return { kind: "subscription", productId, purchaseToken, ...balance };
  }
  if (productId === GOOGLE_PLAY_SKUS.topup && ["topup", "pack"].includes(purchaseType)) {
    const raw = await playApi.getProduct(packageName, productId, purchaseToken);
    const details = productDetails(raw, productId);
    if (details.purchaseState !== 0) throw new Error("GOOGLE_PLAY_PRODUCT_NOT_PURCHASED");
    if (details.consumptionState !== 1) await playApi.consumeProduct(packageName, productId, purchaseToken);
    const balance = await grantTopup({ db, uid, token: purchaseToken, packageName, details, fieldValue, source });
    return { kind: "topup", productId, purchaseToken, ...balance };
  }
  throw new Error("GOOGLE_PLAY_PRODUCT_TYPE_MISMATCH");
}

export async function processRtdnPurchase({ db, packageName, classified, playApi, fieldValue }) {
  if (!classified?.purchaseToken) throw new Error("RTDN_PURCHASE_TOKEN_MISSING");
  const tokenRef = db.collection("googlePlayPurchaseTokens").doc(purchaseTokenHash(classified.purchaseToken));
  const tokenSnap = await tokenRef.get();
  if (!tokenSnap.exists || !tokenSnap.data()?.uid) throw new Error("RTDN_PURCHASE_OWNER_UNKNOWN");
  const uid = tokenSnap.data().uid;
  if (classified.kind === "subscription") {
    const raw = await playApi.getSubscription(packageName, classified.purchaseToken);
    const details = subscriptionDetails(raw);
    if (details.productId !== classified.productId) throw new Error("RTDN_PRODUCT_MISMATCH");
    if (ACTIVE_SUBSCRIPTION_STATES.has(details.state) && details.expiryTime && Date.parse(details.expiryTime) > Date.now()) {
      if (!details.acknowledged) await playApi.acknowledgeSubscription(packageName, details.productId, classified.purchaseToken);
      return verifyAndGrantPurchase({ db, uid, productId: details.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "subscription", playApi: { ...playApi, getSubscription: async () => raw }, fieldValue, source: "rtdn" });
    }
    const { userRef, ledgerRef } = refs(db, uid, classified.purchaseToken, entitlementEventKey({ purchaseToken: classified.purchaseToken, orderId: details.orderId, action: details.state }));
    await db.runTransaction(async (tx) => {
      tx.set(userRef, { isSubscribed: false, isPremium: false, monthlyRemaining: 0, storiesRemaining: 0, subscriptionState: details.state, subscriptionExpiryTime: details.expiryTime || null, updatedAt: Date.now() }, { merge: true });
      tx.set(ledgerRef, { uid, monthlyRemaining: 0, updatedAt: Date.now() }, { merge: true });
    });
    return { kind: "subscription", productId: details.productId, state: details.state, monthlyRemaining: 0 };
  }
  const raw = await playApi.getProduct(packageName, classified.productId, classified.purchaseToken);
  const details = productDetails(raw, classified.productId);
  if (details.purchaseState !== 0) throw new Error("RTDN_PRODUCT_NOT_PURCHASED");
  if (details.consumptionState !== 1) await playApi.consumeProduct(packageName, classified.productId, classified.purchaseToken);
  return verifyAndGrantPurchase({ db, uid, productId: classified.productId, purchaseToken: classified.purchaseToken, packageName, purchaseType: "topup", playApi: { ...playApi, getProduct: async () => raw }, fieldValue, source: "rtdn" });
}

export { ACTIVE_SUBSCRIPTION_STATES, REVOKED_SUBSCRIPTION_STATES };
