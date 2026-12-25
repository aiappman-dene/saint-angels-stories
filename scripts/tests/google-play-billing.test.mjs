import assert from "node:assert/strict";
import test from "node:test";
import { classifyRtdnEvent, eventIdFor, parseRtdnEnvelope } from "../../services/google-play-billing.js";

function envelope(notification, messageId = "staging-message-1") {
  return {
    message: {
      messageId,
      data: Buffer.from(JSON.stringify(notification), "utf8").toString("base64url"),
    },
    subscription: "projects/saint-angels-stories/subscriptions/google-play-rtdn-staging-push",
  };
}

test("RTDN subscription renewal is parsed and classified without granting entitlement", () => {
  const parsed = parseRtdnEnvelope(envelope({
    version: "1.0",
    packageName: "com.saintangelsstories.app",
    eventTimeMillis: "1700000000000",
    subscriptionNotification: { version: "1", notificationType: 2, purchaseToken: "token-123", subscriptionId: "monthly_subscription_599" },
  }), "com.saintangelsstories.app");
  assert.equal(classifyRtdnEvent(parsed.notification).action, "renew");
  assert.equal(classifyRtdnEvent(parsed.notification).productId, "monthly_subscription_599");
  assert.match(parsed.eventId, /^[a-f0-9]{64}$/);
});

test("RTDN top-up purchase is classified as a top-up event", () => {
  const parsed = parseRtdnEnvelope(envelope({
    version: "1.0",
    packageName: "com.saintangelsstories.app",
    oneTimeProductNotification: { version: "1", notificationType: 1, purchaseToken: "token-456", sku: "starter_3_stories_099" },
  }), "com.saintangelsstories.app");
  assert.deepEqual(classifyRtdnEvent(parsed.notification), {
    kind: "topup", code: 1, action: "purchased", purchaseToken: "token-456", productId: "starter_3_stories_099",
  });
});

test("RTDN rejects a different package and keeps event IDs deterministic", () => {
  assert.throws(() => parseRtdnEnvelope(envelope({ packageName: "other.app", subscriptionNotification: { notificationType: 8 } }), "com.saintangelsstories.app"), /PACKAGE_MISMATCH/);
  const payload = { packageName: "com.saintangelsstories.app", subscriptionNotification: { notificationType: 8 } };
  assert.equal(eventIdFor("same", payload), eventIdFor("same", payload));
});


import { processRtdnPurchase, purchaseTokenHash, verifyAndGrantPurchase } from "../../services/google-play-entitlements.js";

class FakeDb {
  constructor() { this.data = new Map(); this.queue = Promise.resolve(); }
  collection(name) { return new FakeCollection(this, name); }
  runTransaction(fn) {
    const run = this.queue.then(async () => {
      const writes = [];
      const tx = {
        get: async ref => ({ exists: this.data.has(ref.key), data: () => this.data.get(ref.key) }),
        set: (ref, value, options = {}) => writes.push({ op: "set", ref, value, options }),
        create: (ref, value) => writes.push({ op: "create", ref, value }),
        update: (ref, value) => writes.push({ op: "update", ref, value }),
      };
      const result = await fn(tx);
      for (const write of writes) this.apply(write);
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
  apply({ op, ref, value, options }) {
    if (op === "create" && this.data.has(ref.key)) throw new Error("ALREADY_EXISTS");
    const previous = this.data.get(ref.key) || {};
    const next = options?.merge || op === "update" ? { ...previous } : {};
    for (const [key, item] of Object.entries(value)) next[key] = item?.__increment != null ? Number(previous[key] || 0) + item.__increment : item;
    this.data.set(ref.key, next);
  }
}
class FakeCollection {
  constructor(db, path) { this.db = db; this.path = path; }
  doc(id) { return new FakeRef(this.db, `${this.path}/${id}`); }
}
class FakeRef {
  constructor(db, key) { this.db = db; this.key = key; }
  collection(name) { return new FakeCollection(this.db, `${this.key}/${name}`); }
  async get() { return { exists: this.db.data.has(this.key), data: () => this.db.data.get(this.key) }; }
  async set(value, options) { this.db.apply({ op: "set", ref: this, value, options }); }
  async update(value) { this.db.apply({ op: "update", ref: this, value }); }
}
const increments = { increment: n => ({ __increment: n }) };
const activeSubscription = (orderId = "GPA.1-2-3") => ({
  subscriptionState: "SUBSCRIPTION_STATE_ACTIVE",
  acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED",
  lineItems: [{ productId: "monthly_subscription_599", latestSuccessfulOrderId: orderId, expiryTime: "2099-01-01T00:00:00Z" }],
});
const purchasedTopup = { orderId: "GPA.TOPUP", purchaseState: 0, acknowledgementState: 1, consumptionState: 1 };

test("direct verification and RTDN subscription race grants exactly 30", async () => {
  const db = new FakeDb();
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash("token-sub")}`, { uid: "uid-sub" });
  const playApi = { getSubscription: async () => activeSubscription(), acknowledgeSubscription: async () => ({}) };
  const direct = verifyAndGrantPurchase({ db, uid: "uid-sub", productId: "monthly_subscription_599", purchaseToken: "token-sub", packageName: "com.saintangelsstories.app", purchaseType: "subscription", playApi, fieldValue: increments });
  const rtdn = processRtdnPurchase({ db, packageName: "com.saintangelsstories.app", classified: { kind: "subscription", productId: "monthly_subscription_599", purchaseToken: "token-sub" }, playApi, fieldValue: increments });
  await Promise.all([direct, rtdn]);
  assert.equal(db.data.get("users/uid-sub").monthlyRemaining, 30);
  assert.equal(db.data.get("users/uid-sub/billing/ledger").monthlyRemaining, 30);
  assert.equal([...db.data.keys()].filter(key => key.startsWith("googlePlayEntitlements/")).length, 1);
});

test("direct verification and RTDN top-up race grants exactly 3 starter credits", async () => {
  const db = new FakeDb();
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash("token-top")}`, { uid: "uid-top" });
  const playApi = { getProduct: async () => purchasedTopup, consumeProduct: async () => ({}) };
  const direct = verifyAndGrantPurchase({ db, uid: "uid-top", productId: "starter_3_stories_099", purchaseToken: "token-top", packageName: "com.saintangelsstories.app", purchaseType: "topup", playApi, fieldValue: increments });
  const rtdn = processRtdnPurchase({ db, packageName: "com.saintangelsstories.app", classified: { kind: "topup", productId: "starter_3_stories_099", purchaseToken: "token-top" }, playApi, fieldValue: increments });
  await Promise.all([direct, rtdn]);
  assert.equal(db.data.get("users/uid-top").starterCredits, 3);
  assert.equal(db.data.get("users/uid-top/billing/ledger").starterCredits, 3);
});

test("RTDN subscription expiry revokes access after an active renewal", async () => {
  const db = new FakeDb();
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash("token-revoke")}`, { uid: "uid-revoke" });
  const playApi = { getSubscription: async () => activeSubscription("GPA.RENEW"), acknowledgeSubscription: async () => ({}) };
  await processRtdnPurchase({ db, packageName: "com.saintangelsstories.app", classified: { kind: "subscription", productId: "monthly_subscription_599", purchaseToken: "token-revoke" }, playApi, fieldValue: increments });
  playApi.getSubscription = async () => ({ subscriptionState: "SUBSCRIPTION_STATE_EXPIRED", lineItems: [{ productId: "monthly_subscription_599", latestSuccessfulOrderId: "GPA.RENEW", expiryTime: "2020-01-01T00:00:00Z" }] });
  await processRtdnPurchase({ db, packageName: "com.saintangelsstories.app", classified: { kind: "subscription", productId: "monthly_subscription_599", purchaseToken: "token-revoke" }, playApi, fieldValue: increments });
  assert.equal(db.data.get("users/uid-revoke").isPremium, false);
  assert.equal(db.data.get("users/uid-revoke/billing/ledger").monthlyRemaining, 0);
});
