import assert from "node:assert/strict";
import test from "node:test";
import crypto from "node:crypto";
import { GOOGLE_PLAY_SKUS, billingRecoveryShard } from "../../services/google-play-billing.js";
import { googlePlayAccountId, purchaseTokenHash, verifyAndGrantPurchase, processRtdnPurchase, createGooglePlayClient } from "../../services/google-play-entitlements.js";
import { BILLING_RECOVERY_DEFAULTS, billingRetryDelay, classifyBillingProviderError, executeGooglePlayProviderAction, recoverGooglePlayProviderActions, migrateGooglePlayProviderActions, recordFailedRtdnEvent, recoverGooglePlayRtdnEvents } from "../../services/billing-recovery.js";

// All persistence and provider traffic is local. Transactions stage writes,
// reject reads-after-writes and commit atomically. This serial double does not
// claim to prove Firestore emulator contention or live Play interoperability.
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
const pkg = "com.saintangelsstories.app";
const product = GOOGLE_PLAY_SKUS.topup;
const sub = GOOGLE_PLAY_SKUS.subscription;
const inc = { increment: n => ({ __increment: n }) };
const subRaw = (order = "GPA.SHELF..0", state = "SUBSCRIPTION_STATE_ACTIVE", expiry = "2098-01-01T00:00:00Z", acknowledged = false) => ({
  subscriptionState: state,
  acknowledgementState: acknowledged ? "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED" : "ACKNOWLEDGEMENT_STATE_PENDING",
  lineItems: [{ productId: sub, latestSuccessfulOrderId: order, expiryTime: expiry }],
});
const productRaw = (consumed = false) => ({ productId: product, orderId: "GPA.PRODUCT", purchaseState: 0, consumptionState: consumed ? 1 : 0 });
const err = status => Object.assign(new Error(`MOCK_PROVIDER_${status}`), { status });
const gates = () => { let release; const promise = new Promise(resolve => { release = resolve; }); return { promise, release }; };

function receipt({ db = new MemoryDb(), token = "shelf-token", uid = "shelf-owner", kind = "consume", environment = "production", attempts = 0, state = "pending", leaseUntil = 0, nextAttemptAt = 0, grant = true } = {}) {
  const tokenHash = purchaseTokenHash(token), actionKey = `${tokenHash}-${kind}`, eventKey = `grant-${tokenHash}`;
  const productId = kind === "consume" ? product : sub;
  db.data.set(`users/${uid}`, { environment, starterCredits: 3, monthlyRemaining: 17 });
  db.data.set(`users/${uid}/billing/ledger`, { uid, environment, starterCredits: 3, monthlyRemaining: 17 });
  db.data.set(`googlePlayPurchaseTokens/${tokenHash}`, { uid, environment, tokenHash, packageName: pkg, productId, purchaseType: kind === "consume" ? "topup" : "subscription" });
  if (grant) db.data.set(`googlePlayEntitlements/${eventKey}`, { uid, environment, tokenHash, productId, action: "grant", credits: 3 });
  db.data.set(`googlePlayProviderActions/${actionKey}`, { uid, environment, recoveryShard: billingRecoveryShard(actionKey), tokenHash, purchaseToken: token, packageName: pkg, productId, kind, grantEventKey: eventKey, state, attempts, leaseUntil, nextAttemptAt, recoveryAt: state === "in_flight" ? leaseUntil : nextAttemptAt });
  let calls = 0, consumed = false, acknowledged = false;
  const playApi = {
    getProduct: async () => productRaw(consumed),
    consumeProduct: async () => { calls++; consumed = true; },
    getSubscription: async () => subRaw(undefined, undefined, undefined, acknowledged),
    acknowledgeSubscription: async () => { calls++; acknowledged = true; },
  };
  return { db, token, uid, actionKey, tokenHash, eventKey, playApi, calls: () => calls, action: () => db.data.get(`googlePlayProviderActions/${actionKey}`), balance: () => db.data.get(`users/${uid}/billing/ledger`), execute: overrides => executeGooglePlayProviderAction({ db, actionKey, playApi, now: 1000000, ...overrides }), recover: overrides => recoverGooglePlayProviderActions({ db, playApi, shard: billingRecoveryShard(actionKey), now: 1000000, enabled: true, ...overrides }) };
}

const direct = (db, uid, token, playApi, options = {}) => verifyAndGrantPurchase({ db, uid, productId: product, purchaseToken: token, packageName: pkg, purchaseType: "pack", playApi, fieldValue: inc, ...options });

test("recovery guard is disabled before DB/provider access and rejects invalid bounds", async () => {
  const db = { collection: () => assert.fail("disabled must not access DB") };
  const playApi = new Proxy({}, { get: () => assert.fail("disabled must not access Play") });
  assert.deepEqual(await recoverGooglePlayProviderActions({ db, playApi, shard: 0, enabled: false }), { disabled: true, scanned: 0, attempted: 0, results: [] });
  assert.equal((await migrateGooglePlayProviderActions({ db, enabled: false })).disabled, true);
  for (const shard of [-1, 64, 1.5, "0", undefined]) await assert.rejects(recoverGooglePlayProviderActions({ db, playApi, shard, enabled: true }), /SHARD_INVALID/);
  for (const opts of [{ limit: 0 }, { limit: 101 }, { concurrency: 9 }, { budgetMs: 25001 }, { budgetMs: 0 }, { environment: "dev" }]) await assert.rejects(recoverGooglePlayProviderActions({ db, shard: 0, enabled: true, ...opts }), /INVALID/);
});

test("all 64 shards are stable SHA256(action ID) partitions, not timestamps", () => {
  const shards = new Set();
  for (let i = 0; i < 4096; i++) {
    const id = `stable-${i}`;
    const expected = crypto.createHash("sha256").update(id).digest().readUInt32BE(0) % 64;
    assert.equal(billingRecoveryShard(id), expected); shards.add(expected);
  }
  assert.equal(shards.size, 64);
  assert.throws(() => billingRecoveryShard(""), /ID_INVALID/);
});

test("due query is bounded and ordered inside environment and shard; no foreign action is leased", async () => {
  const db = new MemoryDb();
  const f = receipt({ db });
  const foreign = receipt({ db, token: "foreign", uid: "foreign", environment: "staging" });
  const notDue = receipt({ db, token: "future", uid: "future", nextAttemptAt: 9999999 });
  const result = await f.recover({ limit: 1 });
  assert.equal(result.scanned, 1); assert.equal(result.attempted, 1); assert.equal(f.calls(), 1);
  assert.equal(foreign.action().attempts, 0); assert.equal(notDue.action().attempts, 0);
  assert.equal(db.queries.length, 2);
  for (const q of db.queries) {
    assert.equal(q.limit, 1);
    assert.deepEqual(q.filters.slice(0, 2), [["environment", "==", "production"], ["recoveryShard", "==", billingRecoveryShard(f.actionKey)]]);
    assert.deepEqual(q.ordering, [["recoveryAt", "asc"]]);
  }
});

test("100 competing action executions hold one lease and one provider mutation", async () => {
  const f = receipt(); const gate = gates(); let calls = 0;
  f.playApi.consumeProduct = async () => { calls++; await gate.promise; };
  const first = f.execute();
  while (!calls) await new Promise(resolve => setImmediate(resolve));
  const duplicates = await Promise.all(Array.from({ length: 100 }, () => f.execute()));
  assert.ok(duplicates.every(r => r.providerActionPending)); assert.equal(calls, 1);
  gate.release(); await first;
  assert.equal(f.action().state, "complete"); assert.equal(f.action().purchaseToken, null);
  assert.equal(f.balance().starterCredits, 3);
});

for (const kind of ["consume", "acknowledge"]) {
  for (const status of [409, 500, 0]) {
    test(`${kind}: ambiguous ${status} response completes only after authoritative duplicate re-read`, async () => {
      const f = receipt({ kind }); let done = false, calls = 0;
      const method = kind === "consume" ? "consumeProduct" : "acknowledgeSubscription";
      f.playApi.getProduct = async () => productRaw(done);
      f.playApi.getSubscription = async () => subRaw(undefined, undefined, undefined, done);
      f.playApi[method] = async () => { calls++; done = true; throw status ? err(status) : new Error("MOCK_SOCKET_RESET"); };
      assert.equal((await f.execute()).providerActionPending, false);
      assert.equal(f.action().state, "complete"); assert.equal(calls, 1);
      assert.equal(f.balance().monthlyRemaining, 17); assert.equal(f.balance().starterCredits, 3);
    });
  }
  test(`${kind}: conflict without acknowledged/consumed proof remains pending with exponential backoff`, async () => {
    const f = receipt({ kind }); const method = kind === "consume" ? "consumeProduct" : "acknowledgeSubscription";
    f.playApi[method] = async () => { throw err(409); };
    await assert.rejects(f.execute(), /409/);
    assert.equal(f.action().state, "pending"); assert.equal(f.action().lastError, "PROVIDER_CONFLICT");
    const next = f.action().nextAttemptAt;
    assert.equal(next, 1000000 + billingRetryDelay(1, f.actionKey));
    assert.equal((await f.recover({ now: next - 1 })).attempted, 0);
    await f.recover({ now: next });
    assert.equal(f.action().attempts, 2);
    assert.equal(f.action().nextAttemptAt, next + billingRetryDelay(2, f.actionKey));
  });
}

for (const status of [400, 401, 403, 404, 410, 422]) {
  test(`permanent provider ${status} moves to review without erasing durable credits or receipt`, async () => {
    const f = receipt(); const before = structuredClone(f.balance());
    f.playApi.consumeProduct = async () => { throw err(status); };
    await assert.rejects(f.execute());
    assert.equal(f.action().state, "review_required"); assert.equal(f.action().reason, "permanent_failure");
    assert.deepEqual(f.balance(), before);
    assert.ok(f.db.data.has(`googlePlayEntitlements/${f.eventKey}`));
    assert.equal((await f.recover({ now: 999999999 })).attempted, 0);
  });
}

for (const status of [408, 425, 429, 500, 503]) {
  test(`transient provider ${status} retries until attempt8 and never loses granted entitlements`, async () => {
    const f = receipt(); f.playApi.consumeProduct = async () => { throw err(status); };
    const before = structuredClone(f.balance()); let now = 1000000;
    for (let attempt = 1; attempt <= 8; attempt++) {
      await f.recover({ now });
      assert.equal(f.action().attempts, attempt);
      assert.deepEqual(f.balance(), before);
      if (attempt < 8) {
        assert.equal(f.action().state, "pending");
        assert.equal(f.action().nextAttemptAt - now, billingRetryDelay(attempt, f.actionKey));
        now = f.action().nextAttemptAt;
      }
    }
    assert.equal(f.action().state, "review_required"); assert.equal(f.action().reason, "max_attempts");
    assert.equal((await f.recover({ now: now + 9999999 })).attempted, 0);
    assert.ok(f.db.data.has(`googlePlayEntitlements/${f.eventKey}`));
  });
}

test("error classification is bounded/redacted and retry jitter never exceeds its cap", () => {
  assert.deepEqual(classifyBillingProviderError(new Error("purchase token SECRET URL")), { retryable: true, code: "PROVIDER_UNAVAILABLE" });
  assert.equal(classifyBillingProviderError(new Error("GOOGLE_PLAY_PRODUCT_MISMATCH")).retryable, false);
  for (let i = 1; i < 100; i++) assert.ok(billingRetryDelay(i, "safe-id") <= BILLING_RECOVERY_DEFAULTS.maxRetryMs);
});

test("expired leases reconcile provider success after a crash; active leases and newer lease owners are fenced", async () => {
  const f = receipt({ state: "in_flight", leaseUntil: 999999 });
  f.playApi.getProduct = async () => productRaw(true);
  assert.equal((await f.execute()).state, "complete"); assert.equal(f.calls(), 0);
  const active = receipt({ state: "in_flight", leaseUntil: 1000001 });
  await active.execute(); assert.equal(active.calls(), 0); assert.equal(active.action().attempts, 0);
  const raced = receipt();
  raced.playApi.consumeProduct = async () => { raced.action().leaseId = "new-worker"; raced.action().state = "in_flight"; raced.action().leaseUntil = 9999999; };
  assert.equal((await raced.execute()).providerActionPending, true);
  assert.equal(raced.action().leaseId, "new-worker"); assert.equal(raced.action().state, "in_flight");
});

test("provider timeout is bounded, retains ambiguity lease, and cannot launch mutation after a late read", async () => {
  const f = receipt(); const read = gates(); let calls = 0;
  f.playApi.getProduct = async () => { await read.promise; return productRaw(false); };
  f.playApi.consumeProduct = async () => { calls++; };
  await assert.rejects(f.execute({ providerTimeoutMs: 5 }), /TIMEOUT/);
  assert.equal(f.action().state, "in_flight"); assert.equal(f.action().leaseUntil, 1060000);
  read.release(); await new Promise(resolve => setTimeout(resolve, 15));
  assert.equal(calls, 0); assert.equal(f.action().state, "in_flight");
});

test("provider success followed by failed completion commit is recovered without another consume", async () => {
  const f = receipt(); let injected = false;
  f.db.beforeCommit = writes => {
    if (!injected && writes.some(w => w.key.endsWith(f.actionKey) && w.data.state === "complete")) { injected = true; throw new Error("LOCAL_COMMIT_FAILED"); }
  };
  await assert.rejects(f.execute(), /COMMIT_FAILED/);
  assert.equal(f.action().state, "pending"); assert.equal(f.calls(), 1);
  await f.execute({ now: f.action().nextAttemptAt });
  assert.equal(f.action().state, "complete"); assert.equal(f.calls(), 1); assert.equal(f.balance().starterCredits, 3);
});

for (const change of ["owner", "grant", "token", "binding", "kind"]) {
  test(`recovery rejects ${change} mismatch before provider mutation and retains credits`, async () => {
    const f = receipt();
    if (change === "owner") f.db.data.get(`googlePlayPurchaseTokens/${f.tokenHash}`).uid = "other";
    if (change === "grant") f.db.data.delete(`googlePlayEntitlements/${f.eventKey}`);
    if (change === "token") f.action().purchaseToken = "not-the-token";
    if (change === "binding") f.playApi.getProduct = async () => ({ ...productRaw(), obfuscatedExternalAccountId: googlePlayAccountId("other") });
    if (change === "kind") f.action().kind = "bad";
    await assert.rejects(f.execute());
    assert.equal(f.calls(), 0); assert.equal(f.balance().starterCredits, 3); assert.equal(f.action().state, "review_required");
  });
}

test("foreign environments including untagged legacy records never grant, revoke, or execute from staging", async () => {
  const f = receipt(); const before = structuredClone(f.action());
  await assert.rejects(f.execute({ environment: "staging" }), /ENVIRONMENT_MISMATCH/);
  assert.deepEqual(f.action(), before); assert.equal(f.calls(), 0);
  delete f.action().environment;
  await assert.rejects(f.execute({ environment: "staging" }), /ENVIRONMENT_MISMATCH/);
  f.playApi.getProduct = async () => ({ ...productRaw(), purchaseType: 0 });
  await assert.rejects(direct(f.db, f.uid, f.token, f.playApi, { environment: "staging" }), /ENVIRONMENT_MISMATCH/);
  await assert.rejects(processRtdnPurchase({ db: f.db, packageName: pkg, classified: { kind: "topup", action: "purchased", productId: product, purchaseToken: f.token }, playApi: f.playApi, fieldValue: inc, environment: "staging" }), /ENVIRONMENT_MISMATCH/);
  assert.equal(f.balance().starterCredits, 3); assert.equal(f.calls(), 0);
});

test("account tombstones cancel recovery and block direct/RTDN resurrection before provider access", async () => {
  const f = receipt(); f.db.data.set(`accountDeletions/${f.uid}`, { status: "completed" });
  assert.equal((await f.execute()).state, "canceled"); assert.equal(f.action().purchaseToken, null); assert.equal(f.calls(), 0);
  f.playApi.getProduct = async () => assert.fail("deleted account must not reach Play");
  await assert.rejects(direct(f.db, f.uid, f.token, f.playApi), /ACCOUNT_DELETING/);
  await assert.rejects(processRtdnPurchase({ db: f.db, packageName: pkg, classified: { kind: "topup", action: "purchased", productId: product, purchaseToken: f.token }, playApi: f.playApi, fieldValue: inc }), /ACCOUNT_DELETING/);
});

test("deletion or supersession after claim but before mutation blocks provider side effect", async () => {
  for (const change of ["delete", "supersede"]) {
    const f = receipt();
    f.playApi.getProduct = async () => {
      if (change === "delete") f.db.data.set(`accountDeletions/${f.uid}`, { status: "in_progress" });
      else f.db.data.get(`googlePlayPurchaseTokens/${f.tokenHash}`).supersededBy = "new-token";
      return productRaw();
    };
    await assert.rejects(f.execute()); assert.equal(f.calls(), 0);
    await f.execute({ now: f.action().nextAttemptAt });
    assert.equal(f.action().state, "canceled"); assert.equal(f.balance().starterCredits, 3);
  }
});

test("bounded legacy migration requires production provenance, preserves attempts/leases, quarantines unknown receipts, cancels deleted owners", async () => {
  const db = new MemoryDb(); const fixtures = [];
  for (let i = 0; i < 13; i++) {
    const f = receipt({ db, uid: `migrate-${i}`, token: `migrate-${i}`, attempts: i === 3 ? 8 : 2, state: i === 2 ? "in_flight" : "pending", leaseUntil: i === 2 ? 2222222 : 0, nextAttemptAt: 1111111 });
    if (i !== 1) {
      delete f.action().environment; delete f.action().recoveryShard; delete f.action().recoveryAt;
    } else f.action().environment = "staging";
    // Valid legacy actions can lack tags only when durable owner/grant records
    // establish the environment. Wholly untagged evidence must not be adopted.
    if (i === 6) {
      delete db.data.get(`googlePlayPurchaseTokens/${f.tokenHash}`).environment;
      delete db.data.get(`googlePlayEntitlements/${f.eventKey}`).environment;
    }
    if (i === 4) db.data.delete(`googlePlayEntitlements/${f.eventKey}`);
    if (i === 5) db.data.set(`accountDeletions/${f.uid}`, { status: "completed" });
    fixtures.push(f);
  }
  let after = null, count = 0, pages = 0;
  do {
    const result = await migrateGooglePlayProviderActions({ db, enabled: true, limit: 4, after, now: 1000000 });
    assert.ok(result.scanned <= 4); count += result.scanned; pages++; after = result.nextCursor;
  } while (after);
  assert.equal(count, 13); assert.equal(pages, 4);
  assert.equal(fixtures[1].action().environment, "staging"); assert.equal(fixtures[1].action().recoveryShard, billingRecoveryShard(fixtures[1].actionKey));
  assert.equal(fixtures[2].action().recoveryAt, 2222222); assert.equal(fixtures[2].action().state, "in_flight");
  assert.equal(fixtures[3].action().state, "review_required"); assert.equal(fixtures[3].action().attempts, 8);
  assert.equal(fixtures[4].action().state, "review_required"); assert.equal(fixtures[5].action().state, "canceled");
  const unresolved = fixtures[6].action();
  assert.equal(unresolved.state, "review_required"); assert.equal(unresolved.reason, "migration_environment_unresolved");
  assert.equal(unresolved.environment, undefined); assert.equal(unresolved.recoveryAt, undefined);
  assert.equal(unresolved.attempts, 2); assert.equal(unresolved.leaseUntil, 0); assert.equal(unresolved.nextAttemptAt, 1111111);
  assert.equal(unresolved.purchaseToken, fixtures[6].token);
  assert.ok(fixtures.every(f => f.calls() === 0 && f.balance().starterCredits === 3));
  const production = fixtures[0];
  const again = await migrateGooglePlayProviderActions({ db, enabled: true, limit: 100 });
  assert.equal(again.scanned, 13); assert.equal(production.action().attempts, 2); assert.equal(production.action().recoveryAt, 1111111);
});

test("migration never adopts legacy records into staging and never rewrites a foreign environment", async () => {
  const f = receipt(); delete f.action().environment; delete f.action().recoveryShard;
  const before = structuredClone(f.action());
  const result = await migrateGooglePlayProviderActions({ db: f.db, environment: "staging", enabled: true });
  assert.equal(result.results[0].outcome, "foreign_environment"); assert.deepEqual(f.action(), before);
});

test("new grace order preserves spent credits and grants exactly once only on paid recovery", async () => {
  const db = new MemoryDb(); const token = "grace-token", uid = "grace-owner";
  let raw = subRaw("GPA.GRACE..0", undefined, undefined, true);
  const api = { getSubscription: async () => raw };
  const verify = () => direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  await verify(); db.data.get(`users/${uid}`).monthlyRemaining = 11; db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 11;
  raw = subRaw("GPA.GRACE..1", "SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "2098-02-01T00:00:00Z", true);
  for (let i = 0; i < 10; i++) assert.equal((await verify()).monthlyRemaining, 11);
  raw.subscriptionState = "SUBSCRIPTION_STATE_ACTIVE";
  assert.equal((await verify()).monthlyRemaining, 30);
  db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 7;
  assert.equal((await verify()).monthlyRemaining, 7);
  const grants = [...db.data.entries()].filter(([key]) => key.startsWith("googlePlayEntitlements/"));
  assert.equal(grants.length, 2); assert.equal(grants.reduce((sum, [, row]) => sum + row.credits, 0), 60);
});

test("same paid order through grace/cancel/recovery preserves spent balance and its paid receipt", async () => {
  const db = new MemoryDb(), token = "same-cycle", uid = "same-cycle-owner";
  let raw = subRaw("GPA.SAME..0", undefined, undefined, true);
  const api = { getSubscription: async () => raw };
  const verify = () => direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  await verify(); db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 8;
  for (const state of ["SUBSCRIPTION_STATE_IN_GRACE_PERIOD", "SUBSCRIPTION_STATE_CANCELED", "SUBSCRIPTION_STATE_ACTIVE"]) {
    raw = subRaw("GPA.SAME..0", state, "2098-02-01T00:00:00Z", true);
    assert.equal((await verify()).monthlyRemaining, 8);
  }
  const receipts = [...db.data.entries()].filter(([key]) => key.startsWith("googlePlayEntitlements/"));
  assert.equal(receipts.length, 1); assert.equal(receipts[0][1].action, "grant"); assert.equal(receipts[0][1].credits, 30);
});

test("numeric legacy expiry still blocks unlinked replacement while subscription is current", async () => {
  for (const expiry of [Date.parse("2098-01-01T00:00:00Z"), String(Date.parse("2098-01-01T00:00:00Z"))]) {
    const db = new MemoryDb(), uid = "numeric-expiry-owner";
    db.data.set(`users/${uid}`, { monthlyRemaining: 13, subscriptionExpiryTime: expiry, googlePlayPurchaseTokenHash: "old-token-hash" });
    const api = { getSubscription: async () => subRaw(undefined, undefined, undefined, true) };
    await assert.rejects(direct(db, uid, "new-unlinked", api, { productId: sub, purchaseType: "subscription" }), /REPLACEMENT_REQUIRED/);
    assert.equal(db.data.get(`users/${uid}`).monthlyRemaining, 13); assert.equal(db.data.size, 1);
  }
});

test("malformed product state null/string/boolean cannot grant or consume", async () => {
  for (const purchaseState of [null, "0", false, undefined, 9]) {
    const db = new MemoryDb(); let calls = 0;
    const api = { getProduct: async () => ({ ...productRaw(), purchaseState }), consumeProduct: async () => { calls++; } };
    await assert.rejects(direct(db, "bad-state-owner", "bad-state", api), /STATE_INVALID/);
    assert.equal(db.data.size, 0); assert.equal(calls, 0);
  }
});

test("unseen old cycle cannot reset or roll back current same-token order/expiry", async () => {
  const db = new MemoryDb(); const token = "old-order-token", uid = "old-order-owner";
  let raw = subRaw("GPA.ROLLBACK..9", undefined, "2098-09-01T00:00:00Z", true);
  const api = { getSubscription: async () => raw };
  const verify = () => direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  await verify(); db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 5;
  raw = subRaw("GPA.ROLLBACK..8", undefined, "2098-08-01T00:00:00Z", true);
  assert.equal((await verify()).monthlyRemaining, 5);
  assert.equal(db.data.get(`users/${uid}`).subscriptionOrderId, "GPA.ROLLBACK..9");
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, 1);
});

test("RTDN with missing/different order cannot revoke a renewed current-order subscription", async () => {
  const db = new MemoryDb(); const token = "revoke-order-token", uid = "revoke-owner";
  const api = { getSubscription: async () => subRaw("GPA.REVOKE..5", undefined, undefined, true) };
  await direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  for (const old of [null, "GPA.REVOKE..4"]) {
    api.getSubscription = async () => subRaw(old, "SUBSCRIPTION_STATE_EXPIRED", "2000-01-01T00:00:00Z", true);
    const result = await processRtdnPurchase({ db, packageName: pkg, classified: { kind: "subscription", action: "expired", purchaseToken: token }, playApi: api, fieldValue: inc });
    assert.equal(result.revoked, false); assert.equal(db.data.get(`users/${uid}`).isPremium, true);
    assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
  }
});

test("top-up initializes a missing ledger from authoritative existing credits, not zero", async () => {
  const db = new MemoryDb(); db.data.set("users/legacy-owner", { starterCredits: 4 });
  const api = { getProduct: async () => productRaw(true) };
  const result = await direct(db, "legacy-owner", "new-pack", api);
  assert.equal(result.starterCredits, 7); assert.equal(db.data.get("users/legacy-owner/billing/ledger").starterCredits, 7);
});

test("staging test purchases isolate profile/ledger and cannot reserve ordinary production purchases", async () => {
  const db = new MemoryDb(), uid = "same-owner";
  const productionProfile = { isSubscribed: true, monthlyRemaining: 19, starterCredits: 8, subscriptionOrderId: "GPA.PROD..7" };
  const productionLedger = { monthlyRemaining: 19, starterCredits: 8, subscriptionOrderId: "GPA.PROD..7" };
  db.data.set(`users/${uid}`, productionProfile); db.data.set(`users/${uid}/billing/ledger`, productionLedger);
  let consumed = false;
  const api = { getProduct: async () => ({ ...productRaw(consumed), purchaseType: 0 }), consumeProduct: async () => { consumed = true; } };
  const result = await direct(db, uid, "staging-only-token", api, { environment: "staging" });
  assert.equal(result.starterCredits, 3);
  assert.deepEqual(db.data.get(`users/${uid}`), productionProfile);
  assert.deepEqual(db.data.get(`users/${uid}/billing/ledger`), productionLedger);
  assert.equal(db.data.get(`users/${uid}/stagingBilling/ledger`).starterCredits, 3);
  assert.equal(db.data.get(`users/${uid}/stagingBilling/profile`).starterCredits, 3);
  await assert.rejects(direct(db, uid, "staging-only-token", api), /ENVIRONMENT_MISMATCH/);
  const before = db.data.size;
  await assert.rejects(direct(db, uid, "production-purchase-token", { getProduct: async () => productRaw() }, { environment: "staging" }), /TEST_PURCHASE_REQUIRED/);
  assert.equal(db.data.size, before);
});

test("staging subscription RTDN renewal and expiry never overwrite production paid balances", async () => {
  const db = new MemoryDb(), uid = "sub-isolation-owner", token = "staging-subscription-token";
  const prod = { monthlyRemaining: 23, isPremium: true, googlePlayPurchaseTokenHash: "prod-hash", subscriptionOrderId: "GPA.PROD..5" };
  db.data.set(`users/${uid}`, prod); db.data.set(`users/${uid}/billing/ledger`, prod);
  let raw = { ...subRaw("GPA.TEST..0", undefined, undefined, true), testPurchase: {} };
  const api = { getSubscription: async () => raw };
  const verify = () => direct(db, uid, token, api, { productId: sub, purchaseType: "subscription", environment: "staging" });
  await verify(); assert.equal(db.data.get(`users/${uid}/stagingBilling/ledger`).monthlyRemaining, 30);
  db.data.get(`users/${uid}/stagingBilling/ledger`).monthlyRemaining = 12;
  raw = { ...subRaw("GPA.TEST..1", undefined, "2098-02-01T00:00:00Z", true), testPurchase: {} };
  const notify = () => processRtdnPurchase({ db, packageName: pkg, classified: { kind: "subscription", action: "renew", purchaseToken: token }, playApi: api, fieldValue: inc, environment: "staging" });
  assert.equal((await notify()).monthlyRemaining, 30);
  raw = { ...subRaw("GPA.TEST..1", "SUBSCRIPTION_STATE_EXPIRED", "2000-01-01T00:00:00Z", true), testPurchase: {} };
  assert.equal((await notify()).revoked, true);
  assert.equal(db.data.get(`users/${uid}/stagingBilling/ledger`).monthlyRemaining, 0);
  assert.deepEqual(db.data.get(`users/${uid}`), prod); assert.deepEqual(db.data.get(`users/${uid}/billing/ledger`), prod);
});

test("voided review resolves the token owner and never recreates deleted or cross-environment financial records", async () => {
  const f = receipt();
  const classified = { kind: "voided", action: "voided", purchaseToken: f.token, orderId: "GPA.VOID", productType: 2, refundType: 1 };
  const notify = environment => processRtdnPurchase({ db: f.db, packageName: pkg, classified, playApi: f.playApi, fieldValue: inc, environment });
  await assert.rejects(notify("staging"), /ENVIRONMENT_MISMATCH/);
  assert.equal([...f.db.data.keys()].filter(k => k.startsWith("googlePlayReconciliation/")).length, 0);
  await notify("production");
  const review = [...f.db.data.entries()].find(([key]) => key.startsWith("googlePlayReconciliation/"))[1];
  assert.equal(review.uid, f.uid); assert.equal(review.environment, "production");
  f.db.data.set(`accountDeletions/${f.uid}`, { status: "completed" });
  await assert.rejects(notify("production"), /ACCOUNT_DELETING/);
  assert.equal(f.balance().starterCredits, 3);
});

test("Play client passes AbortSignal through every provider method using only a fake transport", async () => {
  const requests = [], controller = new AbortController();
  const api = createGooglePlayClient({ auth: { getClient: async () => ({ getAccessToken: async () => "fake-local-token" }) }, fetchImpl: async (url, options) => { requests.push({ url, options }); return { ok: true, text: async () => "{}" }; } });
  await api.getSubscription(pkg, "token", { signal: controller.signal });
  await api.getProduct(pkg, product, "token", { signal: controller.signal });
  await api.consumeProduct(pkg, product, "token", { signal: controller.signal });
  await api.acknowledgeSubscription(pkg, sub, "token", { signal: controller.signal });
  assert.equal(requests.length, 4); assert.ok(requests.every(r => r.options.signal === controller.signal));
  controller.abort(); await assert.rejects(api.getProduct(pkg, product, "token", { signal: controller.signal }), /ABORTED/);
  assert.equal(requests.length, 4);
});

test("512 mixed subscription/top-up tokens: direct+RTDN duplicates race outbox recovery under 409/503/commit faults", async () => {
  const db = new MemoryDb(), count = 512, rows = new Map();
  for (let i = 0; i < count; i++) {
    const token = `mixed-token-${i}`, uid = `mixed-owner-${i}`, subscription = i % 2 === 0;
    rows.set(token, { i, uid, subscription, done: false, calls: 0, mode: Math.floor(i / 2) % 4, failedCommit: false });
    db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid, environment: "production" });
  }
  db.beforeCommit = writes => {
    for (const w of writes) {
      if (!w.key.startsWith("googlePlayProviderActions/") || w.data.state !== "complete") continue;
      const action = db.data.get(w.key), row = rows.get(action.purchaseToken);
      if (row?.mode === 3 && !row.failedCommit) { row.failedCommit = true; throw new Error("MIXED_COMMIT_INTERRUPTION"); }
    }
  };
  const api = {
    getSubscription: async (_pkg, token) => { const r = rows.get(token); return subRaw(`GPA.MIXED.${r.i}..0`, undefined, undefined, r.done); },
    getProduct: async (_pkg, _product, token) => ({ ...productRaw(rows.get(token).done), orderId: `GPA.MIXED.PRODUCT.${rows.get(token).i}` }),
    acknowledgeSubscription: async (_pkg, _product, token) => mutate(token),
    consumeProduct: async (_pkg, _product, token) => mutate(token),
  };
  async function mutate(token) {
    const row = rows.get(token); row.calls++;
    const actionKey = `${purchaseTokenHash(token)}-${row.subscription ? "acknowledge" : "consume"}`;
    const action = db.data.get(`googlePlayProviderActions/${actionKey}`);
    assert.equal(action.state, "in_flight");
    assert.ok(db.data.has(`googlePlayEntitlements/${action.grantEventKey}`), "grant must durably precede mutation");
    assert.equal(db.data.get(`users/${row.uid}/billing/ledger`)[row.subscription ? "monthlyRemaining" : "starterCredits"], row.subscription ? 30 : 3);
    await new Promise(resolve => setImmediate(resolve));
    if (row.mode === 1 && row.calls === 1) throw err(503);
    row.done = true;
    if (row.mode === 2) throw err(409);
  }
  let requests = 0;
  // Bounded test fan-out: 16 token groups, four duplicate direct+RTDN calls per
  // token. Add competing persisted-action callers after all grants exist.
  for (let start = 0; start < count; start += 16) {
    await Promise.all([...rows.entries()].slice(start, start + 16).map(async ([token, row]) => {
      const options = row.subscription ? { productId: sub, purchaseType: "subscription" } : {};
      await Promise.allSettled(Array.from({ length: 4 }, (_, n) => {
        requests++;
        return n % 2 ? processRtdnPurchase({ db, packageName: pkg, classified: { kind: row.subscription ? "subscription" : "topup", action: row.subscription ? "renew" : "purchased", productId: row.subscription ? null : product, purchaseToken: token }, playApi: api, fieldValue: inc }) : direct(db, row.uid, token, api, options);
      }));
    }));
  }
  assert.equal(requests, 2048);
  // Two concurrent recovery invocations per shard exercise worker races too.
  await Promise.all(Array.from({ length: 64 }, (_, shard) => Promise.all(Array.from({ length: 2 }, () => recoverGooglePlayProviderActions({ db, playApi: api, environment: "production", shard, limit: 100, concurrency: 4, enabled: true, now: Date.now() + 9999999 })))));
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, count);
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayProviderActions/")).length, count);
  let totalMonthly = 0, totalStarter = 0, duplicateConflicts = 0, commitFaults = 0;
  for (const [token, row] of rows) {
    const ledger = db.data.get(`users/${row.uid}/billing/ledger`), user = db.data.get(`users/${row.uid}`);
    const action = db.data.get(`googlePlayProviderActions/${purchaseTokenHash(token)}-${row.subscription ? "acknowledge" : "consume"}`);
    assert.equal(action.state, "complete", `action ${row.i}`); assert.equal(action.purchaseToken, null);
    assert.equal(action.environment, "production"); assert.equal(action.recoveryShard, billingRecoveryShard(`${purchaseTokenHash(token)}-${action.kind}`));
    assert.equal(row.calls, row.mode === 1 ? 2 : 1, `provider calls token ${row.i}`);
    assert.equal(row.done, true);
    if (row.subscription) { assert.equal(ledger.monthlyRemaining, 30); assert.equal(user.monthlyRemaining, 30); totalMonthly += ledger.monthlyRemaining; }
    else { assert.equal(ledger.starterCredits, 3); assert.equal(user.starterCredits, 3); totalStarter += ledger.starterCredits; }
    if (row.mode === 2) duplicateConflicts++; if (row.failedCommit) commitFaults++;
  }
  assert.equal(totalMonthly, 256 * 30); assert.equal(totalStarter, 256 * 3);
  assert.equal(duplicateConflicts, 128); assert.equal(commitFaults, 128);
});

const rtdnRetry = async ({ db, token, eventId = "renewal-repair", environment = "production", classified = { kind: "subscription", action: "renew", purchaseToken: token } }) => {
  const recorded = await recordFailedRtdnEvent({ db, eventId, classified, packageName: pkg, environment, error: new Error(`mock failure token ${token}`) });
  const ref = `googlePlayRtdnRetries/${recorded.eventKey}`;
  const run = (playApi, overrides = {}) => recoverGooglePlayRtdnEvents({ db, playApi, fieldValue: inc, environment, shard: billingRecoveryShard(recorded.eventKey), enabled: true, now: Date.now() + 9999999, ...overrides });
  return { recorded, ref, record: () => db.data.get(ref), run };
};

test("RTDN independent replay repairs an unseen paid renewal after Pub/Sub attempts exhaust", async () => {
  const db = new MemoryDb(), uid = "rtdn-renew-owner", token = "rtdn-renew-token";
  let raw = subRaw("GPA.REPAIR..0", undefined, undefined, true);
  const api = { getSubscription: async () => raw };
  await direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 6;
  const retry = await rtdnRetry({ db, token });
  assert.equal(retry.record().uid, uid); assert.equal(retry.record().lastError, "PROVIDER_UNAVAILABLE");
  raw = subRaw("GPA.REPAIR..1", undefined, "2098-02-01T00:00:00Z", true);
  const results = await Promise.all(Array.from({ length: 20 }, () => retry.run(api)));
  assert.ok(results.some(r => r.attempted === 1));
  assert.equal(retry.record().state, "complete"); assert.equal(retry.record().classified, null);
  assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, 2);
  db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 13;
  const duplicate = await recordFailedRtdnEvent({ db, eventId: "renewal-repair", classified: { kind: "subscription", action: "renew", purchaseToken: token }, packageName: pkg });
  assert.equal(duplicate.recorded, false); assert.equal((await retry.run(api)).attempted, 0);
  assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 13);
});

test("RTDN replay transient faults back off, then repair canceled access and expiry idempotently", async () => {
  const db = new MemoryDb(), uid = "rtdn-expiry-owner", token = "rtdn-expiry-token";
  const api = { getSubscription: async () => subRaw("GPA.EXPIRE..0", undefined, undefined, true) };
  await direct(db, uid, token, api, { productId: sub, purchaseType: "subscription" });
  db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 9;
  const retry = await rtdnRetry({ db, token, eventId: "cancel-repair" });
  let calls = 0; api.getSubscription = async () => { calls++; throw err(503); };
  await retry.run(api); assert.equal(retry.record().state, "pending"); assert.equal(retry.record().attempts, 1);
  const due = retry.record().nextAttemptAt;
  assert.equal((await retry.run(api, { now: due - 1 })).attempted, 0); assert.equal(calls, 1);
  api.getSubscription = async () => subRaw("GPA.EXPIRE..0", "SUBSCRIPTION_STATE_CANCELED", "2098-02-01T00:00:00Z", true);
  await retry.run(api, { now: due });
  assert.equal(retry.record().state, "complete"); assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 9);
  const expiry = await rtdnRetry({ db, token, eventId: "expiry-repair" });
  api.getSubscription = async () => subRaw("GPA.EXPIRE..0", "SUBSCRIPTION_STATE_EXPIRED", "2000-01-01T00:00:00Z", true);
  await expiry.run(api); assert.equal(expiry.record().state, "complete");
  assert.equal(db.data.get(`users/${uid}`).isPremium, false); assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 0);
});

test("RTDN owner-unresolved events retry boundedly and never fabricate grants or call Play", async () => {
  const db = new MemoryDb(); const retry = await rtdnRetry({ db, token: "owner-not-yet-known" });
  const api = new Proxy({}, { get: () => assert.fail("unknown owner must not call Play") });
  let now = Date.now();
  for (let i = 1; i <= 8; i++) {
    await retry.run(api, { now }); assert.equal(retry.record().attempts, i);
    if (i < 8) { assert.equal(retry.record().state, "pending"); now = retry.record().nextAttemptAt; }
  }
  assert.equal(retry.record().state, "review_required"); assert.equal(retry.record().reason, "max_attempts");
  assert.equal(retry.record().lastError, "OWNER_UNRESOLVED");
  assert.equal([...db.data.keys()].filter(k => k.startsWith("users/") || k.startsWith("googlePlayEntitlements/")).length, 0);
});

test("RTDN replay resolves a token owner learned after initial event failure", async () => {
  const db = new MemoryDb(), token = "later-owner-token", uid = "later-owner";
  const retry = await rtdnRetry({ db, token });
  await retry.run({}); assert.equal(retry.record().state, "pending");
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid, environment: "production", packageName: pkg, productId: sub });
  await retry.run({ getSubscription: async () => subRaw("GPA.LATER..0", undefined, undefined, true) }, { now: retry.record().nextAttemptAt });
  assert.equal(retry.record().state, "complete"); assert.equal(retry.record().uid, uid);
  assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
});

test("RTDN replay permanent provider error requires review but retains current entitlement", async () => {
  const f = receipt({ kind: "acknowledge" }); const retry = await rtdnRetry({ db: f.db, token: f.token });
  await retry.run({ getSubscription: async () => { throw err(403); } });
  assert.equal(retry.record().state, "review_required"); assert.equal(retry.record().reason, "permanent_failure");
  assert.equal(f.balance().monthlyRemaining, 17); assert.ok(f.db.data.has(`googlePlayEntitlements/${f.eventKey}`));
});

test("RTDN retry account deletion, environment locks and disabled guards block replay", async () => {
  const f = receipt({ kind: "acknowledge" }); const retry = await rtdnRetry({ db: f.db, token: f.token });
  f.db.data.set(`accountDeletions/${f.uid}`, { status: "completed" });
  await retry.run(new Proxy({}, { get: () => assert.fail("deleted retry must not call Play") }));
  assert.equal(retry.record().state, "canceled"); assert.equal(retry.record().classified, null);
  await assert.rejects(recordFailedRtdnEvent({ db: f.db, eventId: "cross-env", classified: { kind: "subscription", action: "renew", purchaseToken: f.token }, environment: "staging", packageName: pkg }), /ENVIRONMENT_MISMATCH/);
  const result = await recoverGooglePlayRtdnEvents({ db: { collection: () => assert.fail("disabled DB") }, shard: 0, enabled: false });
  assert.equal(result.disabled, true); assert.equal(result.attempted, 0);
});

test("RTDN replay deadline fences late provider reads from granting after lease timeout", async () => {
  const db = new MemoryDb(), uid = "late-rtdn-owner", token = "late-rtdn-token";
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid, environment: "production" });
  const retry = await rtdnRetry({ db, token }); const gate = gates();
  await retry.run({ getSubscription: async () => { await gate.promise; return subRaw("GPA.LATE..0", undefined, undefined, true); } }, { budgetMs: 5 });
  assert.equal(retry.record().state, "in_flight");
  gate.release(); await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(db.data.has(`users/${uid}`), false); assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, 0);
  await retry.run({ getSubscription: async () => subRaw("GPA.LATE..0", undefined, undefined, true) }, { now: retry.record().leaseUntil });
  assert.equal(retry.record().state, "complete"); assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
});

test("RTDN grant-before-retry-completion commit crash replays without resetting spent renewal credits", async () => {
  const db = new MemoryDb(), uid = "rtdn-commit-owner", token = "rtdn-commit-token";
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid, environment: "production" });
  const retry = await rtdnRetry({ db, token }); let injected = false;
  db.beforeCommit = writes => {
    if (!injected && writes.some(w => w.key === retry.ref && w.data.state === "complete")) { injected = true; throw new Error("RTDN_COMPLETE_COMMIT_CRASH"); }
  };
  const api = { getSubscription: async () => subRaw("GPA.RTDNCOMMIT..0", undefined, undefined, true) };
  await retry.run(api); assert.equal(retry.record().state, "pending");
  assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
  db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining = 4;
  await retry.run(api, { now: retry.record().nextAttemptAt });
  assert.equal(retry.record().state, "complete"); assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 4);
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, 1);
});

test("RTDN replacement lease prevents stale provider snapshot from creating any grant", async () => {
  const db = new MemoryDb(), uid = "rtdn-fenced-owner", token = "rtdn-fenced-token";
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid, environment: "production" });
  const retry = await rtdnRetry({ db, token });
  const api = { getSubscription: async () => {
    retry.record().leaseId = "new-lease-owner"; retry.record().leaseUntil += 99999;
    return subRaw("GPA.FENCED..0", undefined, undefined, true);
  } };
  await retry.run(api);
  assert.equal(retry.record().leaseId, "new-lease-owner"); assert.equal(retry.record().state, "in_flight");
  assert.equal(db.data.has(`users/${uid}`), false);
  assert.equal([...db.data.keys()].filter(k => k.startsWith("googlePlayEntitlements/")).length, 0);
});

test("RTDN event ID collision and malformed payload cannot overwrite an existing durable replay", async () => {
  const db = new MemoryDb(); const retry = await rtdnRetry({ db, token: "event-token" });
  const before = structuredClone(retry.record());
  await assert.rejects(recordFailedRtdnEvent({ db, eventId: "renewal-repair", packageName: pkg, classified: { kind: "subscription", action: "expired", purchaseToken: "event-token" } }), /EVENT_MISMATCH/);
  assert.deepEqual(retry.record(), before);
  for (const classified of [{ kind: "test" }, { kind: "subscription" }, { kind: "unknown", purchaseToken: "anything" }]) await assert.rejects(recordFailedRtdnEvent({ db, eventId: "invalid", packageName: pkg, classified }), /RETRY_INVALID/);
});

test("string false or truthy user input cannot enable either recovery executor", async () => {
  const db = { collection: () => assert.fail("untrusted truthy must not enable DB access") };
  for (const enabled of ["false", "true", 1, {}, null]) {
    assert.equal((await recoverGooglePlayProviderActions({ db, enabled, shard: 0 })).disabled, true);
    assert.equal((await recoverGooglePlayRtdnEvents({ db, enabled, shard: 0 })).disabled, true);
    assert.equal((await migrateGooglePlayProviderActions({ db, enabled })).disabled, true);
  }
});

import { cancelGooglePlayAccountSubscriptions } from '../../services/account-subscriptions.js';

test('verified subscriptions keep a private cancellation reference after acknowledgement completes', async () => {
  const db = new MemoryDb(), uid = 'cancel-owner', token = 'cancel-private-token';
  await direct(db, uid, token, { getSubscription: async () => subRaw(undefined, undefined, undefined, true) }, { productId: sub, purchaseType: 'subscription' });
  const record = db.data.get(`users/${uid}/billing/subscription`);
  assert.equal(record.purchaseToken, token); assert.equal(record.tokenHash, purchaseTokenHash(token));
  assert.equal(db.data.get(`users/${uid}`).purchaseToken, undefined);
});

for (const ambiguous of [false, true]) {
  test(`account deletion stops Play renewal once and safely retries${ambiguous ? ' an ambiguous response' : ''}`, async () => {
    const db = new MemoryDb(), uid = `cancel-${ambiguous}`, token = `private-${ambiguous}`;
    let state = 'SUBSCRIPTION_STATE_ACTIVE', calls = 0;
    const api = { getSubscription: async () => subRaw(undefined, state, undefined, true), cancelSubscription: async () => {
      calls++; state = 'SUBSCRIPTION_STATE_CANCELED'; if (ambiguous) throw err(503);
    } };
    await direct(db, uid, token, api, { productId: sub, purchaseType: 'subscription' });
    await cancelGooglePlayAccountSubscriptions({ db, uid, playApi: api, enabled: true });
    await cancelGooglePlayAccountSubscriptions({ db, uid, playApi: api, enabled: true });
    assert.equal(calls, 1); assert.equal(db.data.get(`users/${uid}/billing/subscription`).purchaseToken, null);
    assert.ok(db.data.get(`users/${uid}/billing/subscription`).renewalStoppedAt);
  });
}

test('billing-disabled account deletion and missing legacy reference fail closed without provider calls', async () => {
  const db = new MemoryDb(), uid = 'legacy-cancel'; let calls = 0;
  db.data.set(`users/${uid}`, { googlePlayPurchaseTokenHash: purchaseTokenHash('legacy-restored-token'), subscriptionExpiryTime: '2098-01-01T00:00:00Z' });
  await assert.rejects(cancelGooglePlayAccountSubscriptions({ db, uid, enabled: true, playApi: {} }), /REFERENCE_REQUIRED/);
  await direct(db, uid, 'legacy-restored-token', { getSubscription: async () => subRaw(undefined, undefined, undefined, true) }, { productId: sub, purchaseType: 'subscription' });
  await assert.rejects(cancelGooglePlayAccountSubscriptions({ db, uid, enabled: false,
    playApi: { getSubscription: async () => { calls++; throw Error('must not call'); } } }), /BILLING_DISABLED/);
  assert.equal(calls, 0); assert.ok(db.data.get(`users/${uid}/billing/subscription`).purchaseToken);
});

test('failed stop-renewal preserves private token and all account data for a retry', async () => {
  const db = new MemoryDb(), uid = 'cancel-outage', token = 'cancel-outage-token';
  const api = { getSubscription: async () => subRaw(undefined, undefined, undefined, true), cancelSubscription: async () => { throw err(503); } };
  await direct(db, uid, token, api, { productId: sub, purchaseType: 'subscription' });
  await assert.rejects(cancelGooglePlayAccountSubscriptions({ db, uid, playApi: api, enabled: true }), /503/);
  assert.equal(db.data.get(`users/${uid}/billing/subscription`).purchaseToken, token);
  assert.equal(db.data.get(`users/${uid}/billing/ledger`).monthlyRemaining, 30);
});

test('official cancellation client uses subscriptionsv2 USER_REQUESTED_STOP_RENEWALS, not a hash or payment-stop policy', async () => {
  const requests = [];
  const api = createGooglePlayClient({ auth: { getClient: async () => ({ getAccessToken: async () => 'fake-local-token' }) },
    fetchImpl: async (url, options) => { requests.push({ url, options }); return { ok: true, text: async () => '' }; } });
  await api.cancelSubscription(pkg, 'raw/provider-token');
  assert.match(requests[0].url, /subscriptionsv2\/tokens\/raw%2Fprovider-token:cancel$/);
  assert.equal(requests[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(requests[0].options.body), { cancellationContext: { cancellationType: 'USER_REQUESTED_STOP_RENEWALS' } });
});

test('timed-out account cancellation fences late provider reads even when transport ignores abort', async () => {
  const db = new MemoryDb(), uid = 'cancel-timeout', token = 'cancel-timeout-token';
  await direct(db, uid, token, { getSubscription: async () => subRaw(undefined, undefined, undefined, true) }, { productId: sub, purchaseType: 'subscription' });
  const gate = gates(); let mutations = 0;
  const api = { getSubscription: async () => { await gate.promise; return subRaw(undefined, undefined, undefined, true); },
    cancelSubscription: async () => { mutations++; } };
  await assert.rejects(cancelGooglePlayAccountSubscriptions({ db, uid, playApi: api, enabled: true, timeoutMs: 5 }), /TIMEOUT/);
  gate.release(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(mutations, 0);
  assert.equal(db.data.get(`users/${uid}/billing/subscription`).purchaseToken, token);
  assert.equal(db.data.get(`users/${uid}/billing/subscription`).renewalStoppedAt, undefined);
});

for (const expiry of [undefined, 'malformed-date']) {
  test(`legacy recurring subscription with ${expiry === undefined ? 'missing' : 'invalid'} expiry requires restore before deletion`, async () => {
    const db = new MemoryDb(), uid = 'legacy-unknown-expiry';
    db.data.set(`users/${uid}`, { googlePlayPurchaseTokenHash: purchaseTokenHash('legacy-reference'),
      ...(expiry === undefined ? {} : { subscriptionExpiryTime: expiry }) });
    await assert.rejects(cancelGooglePlayAccountSubscriptions({ db, uid, enabled: true,
      playApi: new Proxy({}, { get: () => assert.fail('missing reference must not call Play') }) }), /REFERENCE_REQUIRED/);
    assert.ok(db.data.has(`users/${uid}`));
  });
}
