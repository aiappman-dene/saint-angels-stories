import assert from "node:assert/strict";
import test from "node:test";
import { GOOGLE_PLAY_SKUS, billingRecoveryShard, classifyRtdnEvent } from "../../services/google-play-billing.js";
import { purchaseTokenHash, googlePlayAccountId, googlePlayOrderRef, verifyAndGrantPurchase, processRtdnPurchase, createGooglePlayClient, reconcileGooglePlayVoidedPurchase } from "../../services/google-play-entitlements.js";
import { executeGooglePlayProviderAction, recordFailedRtdnEvent, recoverGooglePlayRtdnEvents, reconcileGooglePlayVoidedPurchases } from "../../services/billing-recovery.js";

// No live credentials, server import or network. Local staged transactions
// enforce reads-before-writes; this is not Firestore-emulator contention proof.
globalThis.fetch = async () => assert.fail("LIVE_NETWORK_FORBIDDEN");
class MemoryDb {
  constructor() { this.data = new Map(); this.queue = Promise.resolve(); this.queries = []; this.beforeCommit = null; this.beforeTransaction = null; }
  snapshot(key) { const data = this.data.get(key); return { exists: data !== undefined, data: () => data === undefined ? undefined : structuredClone(data) }; }
  collection(path) { return this.query(path); }
  ref(key) { return { key, id: key.split("/").at(-1), get: async () => this.snapshot(key), collection: name => this.collection(`${key}/${name}`) }; }
  query(path, filters = [], ordering = [], limit = Infinity, cursor = null) {
    const query = {
      doc: id => this.ref(`${path}/${id}`),
      where: (...filter) => this.query(path, [...filters, filter], ordering, limit, cursor),
      orderBy: (field, direction = "asc") => this.query(path, filters, [...ordering, [field, direction]], limit, cursor),
      limit: cap => this.query(path, filters, ordering, cap, cursor),
      startAfter: id => this.query(path, filters, ordering, limit, id),
      get: async () => {
        this.queries.push({ path, filters, ordering, limit, cursor });
        const value = ([key, data], field) => field === "__name__" ? key.split("/").at(-1) : data[field];
        const rows = [...this.data.entries()].filter(([key, data]) => key.startsWith(`${path}/`) && key.slice(path.length + 1).indexOf("/") < 0 && filters.every(([field, op, expected]) => op === "==" ? data[field] === expected : op === "<=" ? data[field] !== undefined && data[field] <= expected : assert.fail(`unknown operator ${op}`)));
        rows.sort((a, b) => {
          for (const [field, direction] of ordering) {
            const av = value(a, field), bv = value(b, field);
            if (av !== bv) return (av < bv ? -1 : 1) * (direction === "desc" ? -1 : 1);
          }
          return a[0].localeCompare(b[0]);
        });
        return { docs: rows.filter(([key]) => !cursor || key.split("/").at(-1) > cursor).slice(0, limit).map(([key, data]) => ({ id: key.split("/").at(-1), data: () => structuredClone(data) })) };
      },
    };
    return query;
  }
  runTransaction(fn) {
    const run = this.queue.then(async () => {
      if (this.beforeTransaction) await this.beforeTransaction();
      const writes = [];
      const tx = {
        get: async ref => { assert.equal(writes.length, 0, "Firestore requires all transaction reads before writes"); return ref.key ? this.snapshot(ref.key) : ref.get(); },
        set: (ref, data, options = {}) => writes.push({ key: ref.key, data: structuredClone(data), merge: options.merge }),
        create: (ref, data) => writes.push({ key: ref.key, data: structuredClone(data), create: true }),
      };
      const result = await fn(tx);
      if (this.beforeCommit) await this.beforeCommit(writes);
      for (const write of writes) if (write.create && this.data.has(write.key)) throw new Error("ALREADY_EXISTS");
      for (const { key, data, merge } of writes) this.data.set(key, merge ? { ...this.data.get(key), ...data } : data);
      return result;
    });
    this.queue = run.catch(() => {}); return run;
  }
}
const pkg = "com.saintangelsstories.app", sub = GOOGLE_PLAY_SKUS.subscription, topup = GOOGLE_PLAY_SKUS.topup;
const raw = (order = "GPA.COMMERCIAL..0", state = "SUBSCRIPTION_STATE_ACTIVE", expiry = "2098-01-01T00:00:00Z", ack = true) => ({
  subscriptionState: state, acknowledgementState: ack ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" : "ACKNOWLEDGEMENT_STATE_PENDING",
  lineItems: [{ productId: sub, latestSuccessfulOrderId: order, expiryTime: expiry }],
});
function fixture({ environment = "production", token = "PRIVATE_SYNTHETIC_TOKEN", uid = "local-owner" } = {}) {
  const db = new MemoryDb(); let snapshot = raw(), calls = 0;
  const api = { getSubscription: async () => ({ ...snapshot, ...(environment === "staging" ? { testPurchase: {} } : {}) }), acknowledgeSubscription: async () => { calls++; } };
  const verify = overrides => verifyAndGrantPurchase({ db, uid, packageName: pkg, productId: sub, purchaseType: "subscription", purchaseToken: token, playApi: api, environment, ...overrides });
  const path = environment === "staging" ? `users/${uid}/stagingBilling/ledger` : `users/${uid}/billing/ledger`;
  const profile = environment === "staging" ? `users/${uid}/stagingBilling/profile` : `users/${uid}`;
  const notify = classified => processRtdnPurchase({ db, packageName: pkg, classified, playApi: api, environment });
  const voided = overrides => notify({ kind: "voided", action: "voided", purchaseToken: token, orderId: "GPA.COMMERCIAL..0", productType: 1, refundType: 1, ...overrides });
  const spend = n => { db.data.get(path).monthlyRemaining = n; db.data.get(profile).monthlyRemaining = n; };
  return { db, uid, token, environment, api, verify, notify, voided, spend, ledger: () => db.data.get(path), profile: () => db.data.get(profile), set: value => { snapshot = value; }, calls: () => calls };
}
const rows = (db, collection) => [...db.data].filter(([key]) => key.startsWith(`${collection}/`));

for (const environment of ["production", "staging"]) test(`confirmed refund revokes only unused subscription credits exactly once in ${environment}`, async () => {
  const f = fixture({ environment }); await f.verify(); f.spend(11);
  f.ledger().bonusCredits = 6; f.ledger().starterCredits = 9;
  const result = await f.voided(); assert.equal(result.revokedCredits, 11);
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.profile().isPremium, false);
  assert.equal(f.ledger().monthlyCreditState, "revoked"); assert.equal(f.ledger().bonusCredits, 6); assert.equal(f.ledger().starterCredits, 9);
  for (let i = 0; i < 20; i++) assert.equal((await f.voided({ arbitraryMessageId: `duplicate-${i}` })).duplicate, true);
  assert.equal(rows(f.db, "googlePlayReconciliation").length, 1);
  await assert.rejects(f.verify(), /PURCHASE_REVOKED/);
  await assert.rejects(f.notify({ kind: "subscription", action: "recover", purchaseToken: f.token }), /PURCHASE_REVOKED/);
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.calls(), 0);
});

test("chargeback audit records reason without raw token or provider/child payload; exhausted balance stays zero", async () => {
  const f = fixture(); await f.verify(); f.spend(0);
  await f.voided({ voidedReason: 7, childName: "PRIVATE_CHILD", error: "PRIVATE_PROVIDER_TEXT" });
  const audit = rows(f.db, "googlePlayReconciliation")[0][1];
  assert.equal(audit.action, "chargeback"); assert.equal(audit.revokedCredits, 0);
  assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_SYNTHETIC_TOKEN|PRIVATE_CHILD|PRIVATE_PROVIDER_TEXT/);
});

test("refund before first grant blocks refunded paid order but permits genuine new order on reused subscription token", async () => {
  const f = fixture(); await f.voided();
  await assert.rejects(f.verify(), /PURCHASE_REVOKED/); assert.equal(f.ledger(), undefined);
  f.set(raw("GPA.COMMERCIAL..1", undefined, "2098-02-01T00:00:00Z"));
  assert.equal((await f.verify()).monthlyRemaining, 30);
  assert.equal(f.ledger().subscriptionOrderId, "GPA.COMMERCIAL..1");
});

test("old refunded renewal order never wipes current order or blocks new paid cycle", async () => {
  const f = fixture(); await f.verify(); f.set(raw("GPA.COMMERCIAL..1", undefined, "2098-02-01T00:00:00Z")); await f.verify(); f.spend(7);
  assert.equal((await f.voided()).revokedCredits, 0); assert.equal(f.ledger().monthlyRemaining, 7);
  assert.equal((await f.verify()).monthlyRemaining, 7);
  f.set(raw("GPA.COMMERCIAL..0")); await assert.rejects(f.verify(), /PURCHASE_REVOKED/);
  assert.equal(f.ledger().subscriptionOrderId, "GPA.COMMERCIAL..1");
});

test("superseded token refund tombstones old order but does not revoke replacement new order", async () => {
  const f = fixture(); await f.verify();
  f.set({ ...raw("GPA.COMMERCIAL..1", undefined, "2098-02-01T00:00:00Z"), linkedPurchaseToken: f.token });
  await f.verify({ purchaseToken: "replacement-token" }); f.spend(9);
  await f.voided(); assert.equal(f.ledger().monthlyRemaining, 9); assert.equal(f.profile().isPremium, true);
});

test("partial quantity refund is quarantined without full benefit revocation or resetting spent credits", async () => {
  const f = fixture(); await f.verify(); f.spend(14);
  f.api.getOrder = async () => ({ orderId: "GPA.COMMERCIAL..0", purchaseToken: f.token, state: "PARTIALLY_REFUNDED", lineItems: [{ productId: sub }], total: { currencyCode: "GBP", units: "5", nanos: 990000000 }, orderHistory: { partialRefundEvents: [{ createTime: "2026-12-28T00:00:00Z", processTime: "2026-12-28T00:00:01Z", state: "PROCESSED_SUCCESSFULLY", refundDetails: { total: { currencyCode: "GBP", units: "2", nanos: 995000000 } } }] } });
  const result = await f.voided({ refundType: 2 }); assert.equal(result.state, "partially_refunded"); assert.equal(result.revokedCredits, 7);
  assert.equal(f.ledger().monthlyRemaining, 7); assert.equal((await f.verify()).monthlyRemaining, 7);
  await f.voided(); assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(rows(f.db, "googlePlayReconciliation").length, 2);
});

for (const state of ["SUBSCRIPTION_STATE_ON_HOLD", "SUBSCRIPTION_STATE_PAUSED"]) test(`${state} recovery restores parked unused amount, not 30; repeated hold is idempotent`, async () => {
  const f = fixture(); await f.verify(); f.spend(12);
  f.set(raw(undefined, state));
  for (let i = 0; i < 4; i++) await f.notify({ kind: "subscription", action: "on_hold", purchaseToken: f.token });
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.ledger().monthlySuspendedRemaining, 12); assert.equal(f.ledger().monthlyCreditState, "suspended");
  f.set(raw()); assert.equal((await f.verify()).monthlyRemaining, 12);
  assert.equal(f.ledger().monthlySuspendedRemaining, 0); assert.equal(f.ledger().monthlyCreditState, "active");
  assert.equal(rows(f.db, "googlePlayEntitlements").length, 1);
});

test("refund while held destroys parked credits and stale active recovery cannot restore them", async () => {
  const f = fixture(); await f.verify(); f.spend(10); f.set(raw(undefined, "SUBSCRIPTION_STATE_ON_HOLD"));
  await f.notify({ kind: "subscription", action: "on_hold", purchaseToken: f.token });
  assert.equal((await f.voided()).revokedCredits, 10); assert.equal(f.ledger().monthlySuspendedRemaining, 0);
  f.set(raw()); await assert.rejects(f.verify(), /PURCHASE_REVOKED/);
});

test("expired paid-cycle tombstone prevents stale active restore and allows only new paid order", async () => {
  const f = fixture(); await f.verify(); f.spend(10); f.set(raw(undefined, "SUBSCRIPTION_STATE_EXPIRED", "2000-01-01T00:00:00Z"));
  await f.notify({ kind: "subscription", action: "expired", purchaseToken: f.token });
  f.set(raw()); await assert.rejects(f.verify(), /PURCHASE_REVOKED/);
  f.set(raw("GPA.COMMERCIAL..1", undefined, "2098-02-01T00:00:00Z")); assert.equal((await f.verify()).monthlyRemaining, 30);
});

test("revocation transaction failure leaves balances and barrier unchanged, then retries atomically", async () => {
  const f = fixture(); await f.verify(); f.spend(8); f.db.beforeCommit = () => { throw Error("LOCAL_FAIL"); };
  await assert.rejects(f.voided(), /LOCAL_FAIL/); assert.equal(f.ledger().monthlyRemaining, 8); assert.equal(rows(f.db, "googlePlayReconciliation").length, 0);
  f.db.beforeCommit = null; await f.voided(); assert.equal(f.ledger().monthlyRemaining, 0);
});

test("full consumable refund never subtracts pooled/legacy unrelated starter credits but blocks token re-redemption", async () => {
  const f = fixture(); const api = { getProduct: async () => ({ productId: topup, orderId: "GPA.PACK", purchaseState: 0, consumptionState: 1 }) };
  await f.verify({ productId: topup, purchaseType: "pack", playApi: api }); f.ledger().starterCredits = 15;
  await f.voided({ orderId: "GPA.PACK", productType: 2 }); assert.equal(f.ledger().starterCredits, 12);
  await assert.rejects(f.verify({ productId: topup, purchaseType: "pack", playApi: api }), /PURCHASE_REVOKED/);
  assert.equal(rows(f.db, "googlePlayReconciliation")[0][1].consumableClawback, "allocated_matching_unused");
});

test("pending provider action is canceled by full void; revoked token cannot mutate provider", async () => {
  const f = fixture(); f.set(raw(undefined, undefined, undefined, false)); f.api.acknowledgeSubscription = async () => { throw Error("LOCAL_OFFLINE"); };
  await assert.rejects(f.verify()); f.spend(18); await f.voided();
  const [path, action] = rows(f.db, "googlePlayProviderActions")[0]; assert.equal(action.state, "canceled"); assert.equal(action.purchaseToken, null);
  const api = new Proxy({}, { get: () => assert.fail("revoked action must not call Play") });
  assert.equal((await executeGooglePlayProviderAction({ db: f.db, actionKey: path.split("/")[1], playApi: api })).state, "canceled");
});

test("void arriving during slow provider read fences mutation after lease claim", async () => {
  const f = fixture(); f.set(raw(undefined, undefined, undefined, false)); f.api.acknowledgeSubscription = async () => { throw Error("LOCAL_OFFLINE"); }; await assert.rejects(f.verify());
  let calls = 0;
  f.api.getSubscription = async () => { await f.voided(); return raw(undefined, undefined, undefined, false); };
  f.api.acknowledgeSubscription = async () => { calls++; };
  const [path] = rows(f.db, "googlePlayProviderActions")[0];
  await assert.rejects(executeGooglePlayProviderAction({ db: f.db, actionKey: path.split("/")[1], playApi: f.api, respectSchedule: false }));
  assert.equal(calls, 0); assert.equal(f.ledger().monthlyRemaining, 0);
});

test("pending refund review binds token-independently via private order receipt, uses NEUTRAL and never revokes", async () => {
  const f = fixture(); await f.verify(); f.spend(13); let calls = 0;
  f.api.reviewRefund = async (_pkg, order, body) => { calls++; assert.equal(order, "GPA.COMMERCIAL..0"); assert.deepEqual(body, { pendingRefundToken: "PRIVATE_PENDING_REFUND", sampleContentProvided: false, refundPreference: "NEUTRAL" }); };
  const classified = classifyRtdnEvent({ pendingRefundReviewNotification: { pendingRefundToken: "PRIVATE_PENDING_REFUND", orderId: "GPA.COMMERCIAL..0", refundReason: 7, obfuscatedAccountId: googlePlayAccountId(f.uid), childName: "PRIVATE_CHILD", purchaseToken: "INVENTED" } });
  assert.equal(classified.purchaseToken, undefined);
  await Promise.all(Array.from({ length: 20 }, () => f.notify(classified)));
  assert.equal(calls, 1); assert.equal(f.ledger().monthlyRemaining, 13);
  const retry = rows(f.db, "googlePlayRtdnRetries")[0][1]; assert.equal(retry.state, "complete"); assert.equal(retry.classified, null); assert.equal(retry.tokenHash, null);
  const audit = rows(f.db, "googlePlayReconciliation")[0][1]; assert.equal(audit.state, "review_submitted");
  assert.doesNotMatch(JSON.stringify(audit), /PRIVATE_PENDING_REFUND|PRIVATE_CHILD|INVENTED/);
});

test("pending refund review transient faults retry through independent outbox with deadline and capped attempts", async () => {
  const f = fixture(); await f.verify(); let calls = 0;
  f.api.reviewRefund = async () => { calls++; throw Object.assign(Error("PRIVATE_PROVIDER_ERROR"), { status: 503 }); };
  const event = { kind: "refund_review", action: "review_required", orderId: "GPA.COMMERCIAL..0", pendingRefundToken: "retry-pending" };
  await f.notify(event); const [path, action] = rows(f.db, "googlePlayRtdnRetries")[0];
  assert.equal(action.state, "pending"); assert.equal(calls, 1); assert.equal(action.attempts, 1);
  for (let attempt = 2; attempt <= 8; attempt++) {
    const current = f.db.data.get(path);
    await recoverGooglePlayRtdnEvents({ db: f.db, playApi: f.api, shard: billingRecoveryShard(path.split("/")[1]), enabled: true, now: current.nextAttemptAt });
    assert.equal(f.db.data.get(path).attempts, attempt);
  }
  assert.equal(f.db.data.get(path).state, "review_required"); assert.equal(calls, 8);
  assert.doesNotMatch(JSON.stringify(f.db.data.get(path)), /PRIVATE_PROVIDER_ERROR/); assert.equal(f.ledger().monthlyRemaining, 30);
});

test("unknown order pending review does not guess owner from obfuscated ID and can resolve after order grant", async () => {
  const f = fixture(); let calls = 0; f.api.reviewRefund = async () => { calls++; };
  const event = { kind: "refund_review", action: "review_required", orderId: "GPA.COMMERCIAL..0", pendingRefundToken: "later-pending", obfuscatedAccountId: googlePlayAccountId(f.uid) };
  await f.notify(event); const [path, record] = rows(f.db, "googlePlayRtdnRetries")[0];
  assert.equal(record.uid, null); assert.equal(record.state, "pending"); assert.equal(calls, 0);
  await f.verify(); await recoverGooglePlayRtdnEvents({ db: f.db, playApi: f.api, shard: billingRecoveryShard(path.split("/")[1]), enabled: true, now: record.nextAttemptAt });
  assert.equal(f.db.data.get(path).state, "complete"); assert.equal(calls, 1);
});

test("pending review deadline/deletion/account mismatch blocks financial decision and credit mutation", async () => {
  for (const mode of ["deadline", "deleted", "binding"]) {
    const f = fixture(); await f.verify(); let calls = 0; f.api.reviewRefund = async () => { calls++; };
    const event = { kind: "refund_review", action: "review_required", orderId: "GPA.COMMERCIAL..0", pendingRefundToken: `bad-${mode}`,
      ...(mode === "deadline" ? { notificationTimeMillis: String(Date.now() - 86400001) } : {}), ...(mode === "binding" ? { obfuscatedAccountId: googlePlayAccountId("not-owner") } : {}) };
    if (mode === "deleted") f.db.data.set(`accountDeletions/${f.uid}`, { status: "completed" });
    const result = await f.notify(event); assert.equal(result.reviewSubmitted, false); assert.equal(calls, 0); assert.equal(f.ledger().monthlyRemaining, 30);
    assert.equal(rows(f.db, "googlePlayRtdnRetries")[0][1].state, mode === "deleted" ? "canceled" : "review_required");
  }
});

test("Voided API executor is disabled before DB/Play access and enforces 30-day bounds and cursor scope", async () => {
  const blocked = new Proxy({}, { get: () => assert.fail("NO_LIVE_OR_DB_ACCESS") });
  assert.equal((await reconcileGooglePlayVoidedPurchases({ db: blocked, playApi: blocked, enabled: false })).disabled, true);
  const now = Date.now(), common = { db: blocked, playApi: blocked, packageName: pkg, now, startTimeMillis: now - 1000, endTimeMillis: now, enabled: true };
  for (const patch of [{ startTimeMillis: now - 31 * 86400000 }, { endTimeMillis: now + 1 }, { limit: 101 }, { uid: "bad/uid" }, { cursor: { scope: "wrong", token: "private" } }]) await assert.rejects(reconcileGooglePlayVoidedPurchases({ ...common, ...patch }), /INVALID/);
});

test("Voided API bounded page revokes matching current order and cursor cannot cross owner/env/package/window", async () => {
  const f = fixture(); await f.verify(); f.spend(9); const now = Date.now(); let calls = 0;
  f.api.listVoidedPurchases = async (_pkg, params, options) => { calls++; assert.equal(params.maxResults, "2"); assert.ok(options.signal);
    return { voidedPurchases: [{ purchaseToken: f.token, orderId: "GPA.COMMERCIAL..0", voidedTimeMillis: String(now - 1), voidedReason: 7 }], tokenPagination: { nextPageToken: "PRIVATE_CURSOR" } }; };
  const options = { db: f.db, playApi: f.api, packageName: pkg, uid: f.uid, enabled: true, limit: 2, now, startTimeMillis: now - 1000, endTimeMillis: now };
  const result = await reconcileGooglePlayVoidedPurchases(options); assert.equal(result.scanned, 1); assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(result.reconciled, 1);
  for (const patch of [{ uid: "other" }, { environment: "staging" }, { packageName: "other.app" }, { startTimeMillis: now - 500 }]) await assert.rejects(reconcileGooglePlayVoidedPurchases({ ...options, cursor: result.nextCursor, ...patch }), /CURSOR_INVALID/);
  assert.equal(calls, 1); assert.doesNotMatch(JSON.stringify(result.results), /PRIVATE_SYNTHETIC_TOKEN|local-owner/);
});

test("Voided API partial quantity and foreign owner leave credits intact, unknown registry is quarantined", async () => {
  const f = fixture(); await f.verify(); f.spend(11); const now = Date.now();
  f.api.listVoidedPurchases = async () => ({ voidedPurchases: [
    { purchaseToken: f.token, orderId: "GPA.COMMERCIAL..0", voidedQuantity: 1, voidedTimeMillis: String(now - 1) },
    { purchaseToken: "unknown", orderId: "GPA.UNKNOWN", voidedTimeMillis: String(now - 1) },
  ] });
  const result = await reconcileGooglePlayVoidedPurchases({ db: f.db, playApi: f.api, packageName: pkg, enabled: true, now, startTimeMillis: now - 1000, endTimeMillis: now });
  assert.equal(f.ledger().monthlyRemaining, 11); assert.equal(result.results[0].state, "review_required"); assert.equal(result.results[0].error, "PROVIDER_UNAVAILABLE"); assert.equal(result.results[1].reason, "product_unresolved");
  const skipped = await reconcileGooglePlayVoidedPurchases({ db: f.db, playApi: f.api, packageName: pkg, uid: "foreign-owner", enabled: true, now, startTimeMillis: now - 1000, endTimeMillis: now });
  assert.ok(skipped.results.every(r => r.reason === "owner_scope")); assert.equal(f.ledger().monthlyRemaining, 11);
});

test("mock client uses exact official Voided and reviewrefund contracts, no invented consumption/location data", async () => {
  const requests = []; const client = createGooglePlayClient({ auth: { getClient: async () => ({ getAccessToken: async () => "fake" }) },
    fetchImpl: async (url, options) => { requests.push({ url, options }); return { ok: true, text: async () => "{}" }; } });
  await client.listVoidedPurchases(pkg, { startTime: "1", endTime: "2", maxResults: "20", token: "private/cursor" });
  const params = new URL(requests[0].url).searchParams; assert.equal(params.get("type"), "1"); assert.equal(params.get("includeQuantityBasedPartialRefund"), "true"); assert.equal(params.get("token"), "private/cursor");
  await client.reviewRefund(pkg, "GPA/private", { pendingRefundToken: "pending", sampleContentProvided: false, refundPreference: "NEUTRAL" });
  assert.match(requests[1].url, /orders\/GPA%2Fprivate:reviewrefund$/); assert.equal(requests[1].options.method, "POST");
  assert.deepEqual(JSON.parse(requests[1].options.body), { pendingRefundToken: "pending", sampleContentProvided: false, refundPreference: "NEUTRAL" });
});


test("retired private token/order prevents a new UID from re-redeeming after account deletion", async () => {
  for (const target of ["token", "order"]) {
    const f = fixture(); await f.verify();
    if (target === "token") f.db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`, { tokenHash: purchaseTokenHash(f.token), environment: "production", packageName: pkg, productId: sub, uid: null, accountDeleted: true });
    else f.db.data.set(googlePlayOrderRef(f.db, "production", pkg, "GPA.COMMERCIAL..0").key, { environment: "production", packageName: pkg, productId: sub, orderId: "GPA.COMMERCIAL..0", uid: null, accountDeleted: true });
    await assert.rejects(f.verify({ uid: "new-owner" }), /PURCHASE_REVOKED/);
    assert.equal(f.db.data.has("users/new-owner"), false);
  }
});

test("malformed void and mismatched owner/environment/package/product never change credits", async () => {
  const f = fixture(); await f.verify(); f.spend(17);
  for (const patch of [{ orderId: 17 }, { purchaseToken: "" }, { productType: 9 }, { refundType: 9 }]) await assert.rejects(f.voided(patch), /VOID_INVALID/);
  await assert.rejects(reconcileGooglePlayVoidedPurchase({ db: f.db, packageName: pkg, uid: "other", environment: "production", classified: { kind: "voided", purchaseToken: f.token, orderId: "GPA.COMMERCIAL..0", productType: 1, refundType: 1 } }), /OWNER_MISMATCH/);
  await assert.rejects(f.voided({ productType: 2 }), /PRODUCT_MISMATCH/);
  await assert.rejects(processRtdnPurchase({ db: f.db, packageName: "other.app", playApi: f.api, classified: { kind: "voided", purchaseToken: f.token, orderId: "GPA.COMMERCIAL..0", productType: 1, refundType: 1 } }), /PACKAGE_MISMATCH/);
  assert.equal(f.ledger().monthlyRemaining, 17); assert.equal(rows(f.db, "googlePlayReconciliation").length, 0);
});

test("pending review timeout fences late completion; retries retain held ambiguity lease", async () => {
  const f = fixture(); await f.verify(); let release, calls = 0;
  const gate = new Promise(resolve => { release = resolve; });
  f.api.reviewRefund = async () => { calls++; await gate; };
  const recorded = await recordFailedRtdnEvent({ db: f.db, eventId: "timeout", packageName: pkg, classified: { kind: "refund_review", action: "review_required", orderId: "GPA.COMMERCIAL..0", pendingRefundToken: "timeout-pending" } });
  const path = `googlePlayRtdnRetries/${recorded.eventKey}`;
  await recoverGooglePlayRtdnEvents({ db: f.db, playApi: f.api, enabled: true, shard: billingRecoveryShard(recorded.eventKey), budgetMs: 5 });
  assert.equal(f.db.data.get(path).state, "in_flight"); release(); await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(f.db.data.get(path).state, "in_flight"); assert.equal(calls, 1); assert.equal(f.ledger().monthlyRemaining, 30);
});


test("grace new-order snapshot retains balance paid provenance so refund of previous paid benefits still revokes", async () => {
  const f = fixture(); await f.verify(); f.spend(13);
  f.set(raw("GPA.COMMERCIAL..1", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "2098-02-01T00:00:00Z")); await f.verify();
  assert.equal(f.ledger().subscriptionOrderId, "GPA.COMMERCIAL..1"); assert.equal(f.ledger().monthlyCreditOrderId, "GPA.COMMERCIAL..0");
  assert.equal((await f.voided()).revokedCredits, 13); assert.equal(f.ledger().monthlyRemaining, 0);
  f.set(raw("GPA.COMMERCIAL..1", undefined, "2098-02-01T00:00:00Z")); assert.equal((await f.verify()).monthlyRemaining, 30);
  assert.equal(f.ledger().monthlyCreditOrderId, "GPA.COMMERCIAL..1");
});

test("partial top-up token with absent current order still cannot bypass financial barrier", async () => {
  const f = fixture(); const api = { getProduct: async () => ({ productId: topup, orderId: null, purchaseState: 0, consumptionState: 1 }) };
  await f.verify({ productId: topup, purchaseType: "pack", playApi: api });
  await assert.rejects(f.voided({ orderId: "GPA.PARTIAL", productType: 2, refundType: 2 }), /REFUND_EVIDENCE_PENDING/);
  assert.equal((await f.verify({ productId: topup, purchaseType: "pack", playApi: api })).starterCredits, 3);
});

test("unknown legacy API void creates durable order quarantine so later first claim cannot resurrect same order", async () => {
  const f = fixture(); const now = Date.now();
  f.api.listVoidedPurchases = async () => ({ voidedPurchases: [{ purchaseToken: f.token, orderId: "GPA.COMMERCIAL..0", voidedTimeMillis: String(now - 1) }] });
  await reconcileGooglePlayVoidedPurchases({ db: f.db, playApi: f.api, packageName: pkg, enabled: true, now, startTimeMillis: now - 1000, endTimeMillis: now });
  assert.equal(rows(f.db, "googlePlayReconciliation").length, 1); assert.equal(rows(f.db, "googlePlayOrders")[0][1].state, "unresolved_void");
  await assert.rejects(f.verify(), /PURCHASE_REVOKED/); assert.equal(f.ledger(), undefined);
});


test("duplicate pending-review redelivery timestamp neither resubmits nor resets original deadline", async () => {
  const f = fixture(); await f.verify(); let calls = 0; f.api.reviewRefund = async () => { calls++; };
  const event = { kind: "refund_review", action: "review_required", orderId: "GPA.COMMERCIAL..0", pendingRefundToken: "redelivery-pending", notificationTimeMillis: String(Date.now() - 10000) };
  await f.notify(event); const before = rows(f.db, "googlePlayRtdnRetries")[0][1].reviewDeadlineAt;
  await f.notify({ ...event, notificationTimeMillis: String(Date.now()) });
  assert.equal(calls, 1); assert.equal(rows(f.db, "googlePlayRtdnRetries").length, 1); assert.equal(rows(f.db, "googlePlayRtdnRetries")[0][1].reviewDeadlineAt, before);
});


test("missing confirmed-void order quarantines token without arbitrary clawback or later resurrection", async () => {
  const f = fixture(); await f.verify(); f.spend(16);
  const result = await f.voided({ orderId: null }); assert.equal(result.state, "review_required"); assert.equal(f.ledger().monthlyRemaining, 16);
  await assert.rejects(f.verify(), /PURCHASE_REVOKED/); assert.equal(rows(f.db, "googlePlayReconciliation").length, 1);
});
