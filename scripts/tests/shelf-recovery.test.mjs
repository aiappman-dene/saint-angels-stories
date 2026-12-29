import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked } from "../../services/google-play-entitlements.js";
import { createStoryRecoveryExecutor, recoveryShardFor, RECOVERY_SHARD_COUNT, runStoryRecovery } from "../../services/story-recovery.js";

const tick = () => new Promise(resolve => setImmediate(resolve));
const clone = value => value === undefined ? undefined : structuredClone(value);

// Optimistic, document-version CAS; NO global transaction mutex or promise
// queue. Reads and commits yield independently. Transactions on disjoint docs
// overlap; conflicting read sets replay. Contention and callback concurrency
// are asserted below, not inferred from the number of Promise.all calls.
function memoryDb(seed = {}) {
  const records = new Map(Object.entries(seed).map(([p, d]) => [p, clone(d)]));
  const versions = new Map([...records.keys()].map(p => [p, 1]));
  const stats = { transactions: 0, conflicts: 0, peakTransactions: 0, activeTransactions: 0, queries: [] };
  const snapshot = p => ({ id: p.split("/").at(-1), ref: ref(p), exists: records.has(p), data: () => clone(records.get(p)) });
  function ref(p) {
    return { path: p, id: p.split("/").at(-1), get: async () => { await tick(); return snapshot(p); },
      collection: name => query(`${p}/${name}`),
      set: async (d, opts) => mutate(p, d, opts?.merge),
      update: async d => { assert.ok(records.has(p)); mutate(p, d, true); },
      delete: async () => { records.delete(p); versions.set(p, (versions.get(p) || 0) + 1); } };
  }
  function mutate(p, d, merge = false) { records.set(p, merge ? { ...records.get(p), ...clone(d) } : clone(d)); versions.set(p, (versions.get(p) || 0) + 1); }
  function query(p, filters = [], bounds = {}, maximum = Infinity) {
    return { doc: id => ref(`${p}/${id}`), where: (f, op, v) => query(p, [...filters, [f, op, v]], bounds, maximum),
      orderBy: f => { assert.equal(f, "__name__"); return query(p, filters, bounds, maximum); },
      startAfter: value => query(p, filters, { ...bounds, after: value }, maximum),
      startAt: value => query(p, filters, { ...bounds, at: value }, maximum),
      endBefore: value => query(p, filters, { ...bounds, before: value }, maximum),
      limit: value => query(p, filters, bounds, value),
      get: async () => {
        await tick(); stats.queries.push({ collection: p, filters: clone(filters), maximum, bounds: clone(bounds) });
        const docs = [...records.keys()].filter(key => key.startsWith(`${p}/`) && key.split("/").length === p.split("/").length + 1)
          .map(snapshot).filter(s => filters.every(([f, op, v]) => op === "==" ? s.data()[f] === v : op === "in" ? v.includes(s.data()[f]) : false))
          .filter(s => (bounds.after === undefined || s.id > bounds.after) && (bounds.at === undefined || s.id >= bounds.at) && (bounds.before === undefined || s.id < bounds.before))
          .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0).slice(0, maximum);
        return { docs, size: docs.length, empty: docs.length === 0 };
      } };
  }
  const db = { records, stats, doc: ref, collection: query, runTransaction: async callback => {
    for (let attempt = 0; attempt < 100; attempt++) {
      stats.transactions++; stats.activeTransactions++;
      stats.peakTransactions = Math.max(stats.peakTransactions, stats.activeTransactions);
      const readSet = new Map(), writes = [];
      const tx = { get: async r => { assert.equal(writes.length, 0, "Firestore transactions must read before writes"); await tick(); readSet.set(r.path, versions.get(r.path) || 0); return snapshot(r.path); },
        set: (r, d, o) => writes.push(["set", r.path, d, o?.merge]),
        update: (r, d) => writes.push(["update", r.path, d, true]),
        create: (r, d) => writes.push(["create", r.path, d, false]),
        delete: r => writes.push(["delete", r.path]) };
      let value;
      try { value = await callback(tx); await tick(); }
      finally { stats.activeTransactions--; }
      if ([...readSet].some(([p, version]) => (versions.get(p) || 0) !== version)) { stats.conflicts++; continue; }
      for (const [op, p, d, merge] of writes) {
        if (op === "create") assert.equal(records.has(p), false, `create requires missing ${p}`);
        if (op === "update") assert.equal(records.has(p), true, `update requires existing ${p}`);
        if (op === "delete") { records.delete(p); versions.set(p, (versions.get(p) || 0) + 1); }
        else mutate(p, d, merge);
      }
      return value;
    }
    throw Error("local optimistic contention exhausted");
  } };
  return db;
}
const NOW = 2_000_000;
function job(id, overrides = {}) { return { uid: `user-${id}`, status: "pending", consumed: "starterCredits", environment: "production", createdAt: 1, recoveryShard: recoveryShardFor(id), ...overrides }; }
function seed(id, overrides = {}) {
  const d = job(id, overrides);
  return { [`jobs/${id}`]: d, [`users/${d.uid}`]: { starterCredits: 0 },
    [`storyCreditIntents/${id}`]: { ...d, jobId: id, status: "attached" } };
}
function actualRefund(db, environment = "production") {
  const source = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
  const name = "refundStory";
  const start = source.indexOf(`async function ${name}(`), end = source.indexOf("\n}", start);
  assert.ok(start >= 0 && end > start);
  const context = vm.createContext({ Date: { now: () => NOW }, JOBS_COLLECTION: "jobs", RUNTIME_ENVIRONMENT: environment,
    STAGING_TEST_CREDITS_ENABLED: false, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked,
    process: { env: { GOOGLE_PLAY_PACKAGE_NAME: "com.saintangelsstories.app" } },
    billingLedgerRef: (database, uid) => database.doc(`users/${uid}/billing/ledger`),
    billingProfileRef: (database, uid) => database.doc(environment === "production" ? `users/${uid}` : `users/${uid}/billing/stagingProfile`),
    logEvent: () => {}, FieldValue: { increment: () => { throw Error("unexpected synthetic increment"); } } });
  return vm.runInContext(`(${source.slice(start, end + 2)})`, context);
}
function harness(db, overrides = {}) {
  const calls = { refunds: 0, finalizes: 0 };
  const refund = actualRefund(db);
  const executor = createStoryRecoveryExecutor({ db, environment: "production", clock: () => NOW,
    config: { maxPages: 1, pageSize: 25, staleMs: 1000, retryDelayMs: 0 },
    refundStory: async (...args) => { calls.refunds++; return refund(...args); },
    processFirestoreJob: async (id, database, opts) => {
      calls.finalizes++;
      assert.equal(opts.recoveryOnly, true); assert.ok(opts.recoveryLeaseOwner); assert.ok(opts.deadlineAt > NOW);
      await database.runTransaction(async tx => {
        const r = database.doc(`jobs/${id}`), s = await tx.get(r), d = s.data();
        const deletion = await tx.get(database.doc(`accountDeletions/${d.uid}`));
        assert.equal(deletion.exists, false); assert.ok(d.acceptedResult); assert.equal(d.recoveryOwner, opts.recoveryLeaseOwner);
        assert.equal(d.environment, "production"); assert.ok(d.recoveryLeaseUntil > NOW);
        tx.update(r, { status: "done", story: d.acceptedResult.story, acceptedResult: null });
      }); return true;
    }, ...overrides });
  return { executor, calls };
}
async function runId(h, id) { return h.executor.run({ shards: [recoveryShardFor(id)] }); }

test("recovery validates configuration/shards and empty work without callbacks", async () => {
  assert.equal(RECOVERY_SHARD_COUNT, 64);
  assert.throws(() => createStoryRecoveryExecutor(), /UNCONFIGURED/);
  const db = memoryDb(); const h = harness(db);
  for (const shards of [[], [0, 0], [-1], [64], [1.2], Array.from({ length: 9 }, (_, i) => i)]) await assert.rejects(h.executor.run({ shards }), /INVALID_SHARDS/);
  const result = await h.executor.run({ shards: [0] });
  assert.equal(result.claimed, 0); assert.equal(result.retryable, false); assert.equal(h.calls.refunds, 0);
  assert.equal(db.records.has("storyRecoveryShards/production-0"), true);
  assert.equal([...db.records.keys()].some(p => /global|cursor/iu.test(p)), false);
});

test("stale job refunds exactly once using actual parent refundStory and durable terminal archive", async () => {
  const id = "refund-once", db = memoryDb(seed(id)), h = harness(db);
  assert.equal((await runId(h, id)).refunded, 1);
  await runId(h, id); await runId(h, id);
  assert.equal(h.calls.refunds, 1); assert.equal(db.records.get(`users/user-${id}`).starterCredits, 1);
  assert.equal(db.records.get(`jobs/${id}`).status, "failed");
  assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).replayPolicy, "fresh_authorized_request_and_new_debit_required");
  assert.equal((await h.executor.replayTerminal({ jobId: id })).replayed, false);
  assert.equal(db.records.get(`storyCreditIntents/${id}`).status, "refunded");
});

function commercialSeed(id, { state = "revoked", oldCycle = false, consumed = "monthlyRemaining", orphan = false, accountDeleted = false } = {}) {
  const data = seed(id, { consumed }), uid = data[`jobs/${id}`].uid;
  const packageName = "com.saintangelsstories.app", consumedCycle = `GPA.SYNTHETIC.${id}..0`, tokenHash = `synthetic-hash-${id}`;
  const currentCycle = oldCycle ? `${consumedCycle}-renewal` : consumedCycle;
  const buckets = { starterCredits: 2, bonusCredits: 3, extraStoryCredits: 3,
    monthlyRemaining: oldCycle ? 9 : 0, storiesRemaining: oldCycle ? 9 : 0 };
  data[`users/${uid}`] = { ...buckets };
  data[`users/${uid}/billing/ledger`] = { uid, environment: "production", ...buckets,
    monthlyCreditOrderId: currentCycle, monthlyCreditTokenHash: tokenHash, monthlyCreditState: oldCycle ? "active" : state };
  Object.assign(data[`storyCreditIntents/${id}`], { consumedCycle, consumedTokenHash: tokenHash, packageName });
  const orderPath = googlePlayOrderRef(memoryDb(), "production", packageName, consumedCycle).path;
  data[orderPath] = { uid: accountDeleted ? null : uid, environment: "production", packageName,
    orderId: accountDeleted ? null : consumedCycle, tokenHash, state, ...(accountDeleted ? { accountDeleted: true } : {}) };
  if (orphan) { delete data[`jobs/${id}`]; data[`storyCreditIntents/${id}`].status = "consumed"; }
  return { data, uid, orderPath };
}

function assertSuppressedRecovery(db, id, disposedAt = NOW) {
  const marker = db.records.get(`creditRefunds/${id}`), intent = db.records.get(`storyCreditIntents/${id}`);
  const archive = db.records.get(`storyTerminalFailures/production_${id}`), terminal = db.records.get(`jobs/${id}`) || intent;
  assert.equal(marker.disposition, "suppressed"); assert.equal(marker.creditRestored, false);
  assert.equal(Object.hasOwn(marker, "refundedAt"), false); assert.equal(marker.disposedAt, disposedAt);
  for (const d of [terminal, intent, archive]) {
    assert.equal(d.status || d.state, "refund_suppressed"); assert.equal(d.refundDisposition, "suppressed");
    assert.equal(d.disposedAt, disposedAt); assert.ok(d.refundedAt == null, "suppression must never claim credit restoration");
  }
  assert.equal(terminal.recoveryArchived, true); assert.equal(terminal.recoveryOwner, null);
  assert.equal(terminal.recoveryLeaseUntil, null); assert.equal(terminal.refundLeaseUntil, null);
  assert.equal(terminal.nextRecoveryAt, null);
  assert.equal(archive.replayPolicy, "fresh_authorized_request_and_new_debit_required");
}

for (const state of ["revoked", "expired"]) for (const oldCycle of [false, true]) {
  test(`actual ${state} ${oldCycle ? "old-cycle" : "current-cycle"} order suppression archives without a refund timestamp or replay`, async () => {
    const id = `suppress-${state}-${oldCycle}`, { data, uid } = commercialSeed(id, { state, oldCycle });
    const db = memoryDb(data), beforeProfile = clone(db.records.get(`users/${uid}`)), beforeLedger = clone(db.records.get(`users/${uid}/billing/ledger`));
    let released = 0;
    const h = harness(db, { releaseGenerationLock: async (owner, jobId, database) => {
      assert.equal(owner, uid); assert.equal(jobId, id); assert.equal(database, db); released++;
    } });
    const result = await runId(h, id);
    assert.equal(result.suppressed, 1); assert.equal(result.refunded, 0); assert.equal(result.archived, 0); assert.equal(result.retryable, false);
    assertSuppressedRecovery(db, id);
    for (const p of [`jobs/${id}`, `storyCreditIntents/${id}`, `storyTerminalFailures/production_${id}`]) {
      assert.equal(Object.hasOwn(db.records.get(p), "refundedAt"), false);
    }
    assert.deepEqual(db.records.get(`users/${uid}`), beforeProfile); assert.deepEqual(db.records.get(`users/${uid}/billing/ledger`), beforeLedger);
    const second = await runId(h, id); assert.equal(second.suppressed, 0); assert.equal(second.refunded, 0);
    assert.equal(h.calls.refunds, 1); assert.equal(h.calls.finalizes, 0); assert.equal(released, 1);
    assert.equal((await h.executor.replayTerminal({ jobId: id })).replayed, false);
    assertSuppressedRecovery(db, id);
  });
}

test("old-cycle private order account-deletion tombstone suppresses rather than restoring into a new renewal", async () => {
  const id = "suppress-order-tombstone", { data, uid } = commercialSeed(id, { oldCycle: true, accountDeleted: true });
  const db = memoryDb(data), before = clone(db.records.get(`users/${uid}/billing/ledger`)), h = harness(db);
  assert.equal((await runId(h, id)).suppressed, 1); assertSuppressedRecovery(db, id);
  assert.equal(db.records.get(`creditRefunds/${id}`).reason, "account_deleted");
  assert.deepEqual(db.records.get(`users/${uid}/billing/ledger`), before);
  assert.equal(db.records.has(`accountDeletions/${uid}`), false, "private receipt tombstone is not a profile deletion");
});

test("orphan intent suppression is terminal and releases its generation lock", async () => {
  const id = "suppress-orphan", { data } = commercialSeed(id, { orphan: true });
  const db = memoryDb(data); let released = 0;
  const h = harness(db, { releaseGenerationLock: async () => { released++; } });
  const result = await runId(h, id); assert.equal(result.suppressed, 1); assert.equal(result.refunded, 0); assert.equal(result.retryable, false);
  assertSuppressedRecovery(db, id); await runId(h, id);
  assert.equal(h.calls.refunds, 1); assert.equal(released, 1); assert.equal(db.records.has(`jobs/${id}`), false);
});

test("existing suppressed marker is authoritative even when the actual refundStory return value is discarded; stale false timestamps are cleared", async () => {
  const id = "suppress-existing", { data } = commercialSeed(id);
  data[`creditRefunds/${id}`] = { uid: `user-${id}`, consumed: "monthlyRemaining", disposition: "suppressed", creditRestored: false, reason: "revoked", disposedAt: NOW - 123 };
  data[`jobs/${id}`].refundedAt = NOW - 10; data[`storyCreditIntents/${id}`].refundedAt = NOW - 10;
  data[`storyTerminalFailures/production_${id}`] = { state: "refunded", refundedAt: NOW - 10 };
  const db = memoryDb(data), refund = actualRefund(db);
  const h = harness(db, { refundStory: async (...args) => { await refund(...args); } });
  const result = await runId(h, id); assert.equal(result.suppressed, 1); assert.equal(result.refunded, 0); assert.equal(result.retryable, false);
  assertSuppressedRecovery(db, id, NOW - 123);
  for (const p of [`jobs/${id}`, `storyCreditIntents/${id}`, `storyTerminalFailures/production_${id}`]) assert.equal(db.records.get(p).refundedAt, null);
});

test("legacy restored marker remains a refund and an unconfirmed marker cannot falsely claim restoration", async () => {
  for (const confirmed of [true, false]) {
    const id = `legacy-marker-${confirmed}`, data = seed(id);
    data[`creditRefunds/${id}`] = { uid: `user-${id}`, consumed: "starterCredits", ...(confirmed ? { refundedAt: NOW - 123 } : {}) };
    const db = memoryDb(data), h = harness(db), result = await runId(h, id);
    assert.equal(result.refunded, confirmed ? 1 : 0); assert.equal(result.suppressed, 0); assert.equal(result.retryable, !confirmed);
    assert.equal(db.records.get(`jobs/${id}`).refundedAt, confirmed ? NOW - 123 : undefined);
    assert.equal(db.records.get(`users/user-${id}`).starterCredits, 0);
  }
});

test("independent starter and bonus credits restore despite a revoked monthly order; partial review is retryable, not suppression", async () => {
  for (const consumed of ["starterCredits", "bonusCredits", "monthlyRemaining"]) {
    const id = `independent-${consumed}`, { data, uid, orderPath } = commercialSeed(id, { consumed });
    if (consumed === "monthlyRemaining") {
      data[orderPath].state = "partial_review"; data[`users/${uid}/billing/ledger`].monthlyCreditState = "active";
    }
    const db = memoryDb(data), h = harness(db), result = await runId(h, id);
    assert.equal(result.suppressed, 0); assert.equal(result.refunded, consumed === "monthlyRemaining" ? 0 : 1);
    if (consumed === "monthlyRemaining") {
      assert.equal(result.retryable, true); assert.equal(db.records.has(`creditRefunds/${id}`), false);
      assert.equal(db.records.get(`jobs/${id}`).status, "refundPending"); assert.equal(db.records.get(`jobs/${id}`).refundedAt, undefined);
      assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).state, "refund_pending");
    } else {
      assert.equal(result.retryable, false); assert.equal(db.records.get(`creditRefunds/${id}`).refundedAt, NOW);
      assert.equal(db.records.get(`storyCreditIntents/${id}`).status, "refunded");
      assert.equal(db.records.get(`users/${uid}/billing/ledger`)[consumed], consumed === "starterCredits" ? 3 : 4);
      assert.equal(db.records.get(`users/${uid}/billing/ledger`).monthlyRemaining, 0);
      await runId(h, id); assert.equal(h.calls.refunds, 1);
    }
  }
});

test("accepted checkpoint finalizes once, with zero refund and no generation callback", async () => {
  const id = "accepted", db = memoryDb(seed(id, { status: "running", leaseUntil: NOW - 1, acceptedResult: { story: "durable accepted prose" } })), h = harness(db);
  assert.equal((await runId(h, id)).finalized, 1); await runId(h, id);
  assert.equal(h.calls.finalizes, 1); assert.equal(h.calls.refunds, 0);
  assert.equal(db.records.get(`jobs/${id}`).story, "durable accepted prose");
  assert.equal(db.records.get(`jobs/${id}`).status, "done"); assert.equal(db.records.has(`creditRefunds/${id}`), false);
});

test("accepted checkpoint failure remains durable then replays without refund", async () => {
  const id = "accepted-retry", accepted = { story: "never refund accepted prose" }, db = memoryDb(seed(id, { acceptedResult: accepted }));
  const failed = harness(db, { processFirestoreJob: async () => { throw Error("synthetic datastore outage"); } });
  assert.equal((await runId(failed, id)).retryable, true);
  assert.deepEqual(db.records.get(`jobs/${id}`).acceptedResult, accepted);
  assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).state, "finalization_pending");
  assert.equal(failed.calls.refunds, 0);
  const good = harness(db); assert.equal((await good.executor.replayTerminal({ jobId: id })).replayed, true);
  assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).state, "finalized"); assert.equal(good.calls.refunds, 0);
});

test("orphan debit intent is refunded; linked foreign/completed work and tombstones are harmless", async () => {
  const id = "orphan", uid = `user-${id}`, db = memoryDb({ [`users/${uid}`]: { starterCredits: 0 },
    [`storyCreditIntents/${id}`]: { ...job(id), jobId: id, status: "consumed" } });
  const h = harness(db); assert.equal((await runId(h, id)).refunded, 1); await runId(h, id);
  assert.equal(db.records.get(`storyCreditIntents/${id}`).status, "refunded"); assert.equal(db.records.get(`users/${uid}`).starterCredits, 1);
  for (const [name, overrides] of [["foreign", { environment: "staging" }], ["done", { status: "done" }], ["worker", { status: "running", leaseUntil: NOW + 999 }], ["deleted", {}], ["refund-lease", { status: "refundPending", refundLeaseUntil: NOW + 999 }], ["fresh", { createdAt: NOW }]]) {
    const data = seed(name, overrides); if (name === "deleted") data[`accountDeletions/user-${name}`] = { deleting: true };
    const other = memoryDb(data), x = harness(other); await runId(x, name);
    assert.equal(x.calls.refunds, 0, name); assert.equal(x.calls.finalizes, 0, name);
    assert.equal(other.records.get(`users/user-${name}`).starterCredits, 0, name);
  }
});

test("refund outage retains refundPending; crash after refund commit never credits twice", async () => {
  for (const afterCommit of [false, true]) {
    const id = `crash-${afterCommit}`, db = memoryDb(seed(id)), refund = actualRefund(db); let attempts = 0;
    const h = harness(db, { refundStory: async (...args) => { attempts++; if (afterCommit || attempts > 1) await refund(...args); if (attempts === 1) throw Error("crashed"); } });
    assert.equal((await runId(h, id)).retryable, true);
    assert.equal(db.records.get(`jobs/${id}`).status, "refundPending"); assert.equal(db.records.get(`jobs/${id}`).recoveryLastError, "REFUND_RETRY_REQUIRED");
    assert.equal(db.records.get(`users/user-${id}`).starterCredits, afterCommit ? 1 : 0);
    assert.equal((await runId(h, id)).refunded, 1); await runId(h, id);
    assert.equal(attempts, 2); assert.equal(db.records.get(`users/user-${id}`).starterCredits, 1);
    assert.equal(db.records.get(`jobs/${id}`).status, "failed");
  }
});

test("resolved refund no-op is not mistaken for a durable credit and datastore outage is retryable", async () => {
  const id = "noop", db = memoryDb(seed(id)), h = harness(db, { refundStory: async () => {} });
  assert.equal((await runId(h, id)).retryable, true);
  assert.equal(db.records.get(`jobs/${id}`).status, "refundPending"); assert.equal(db.records.get(`jobs/${id}`).refundedAt, undefined);
  const unavailable = harness({ ...db, runTransaction: async () => { throw Error("persistent outage"); } });
  const result = await runId(unavailable, id); assert.equal(result.retryable, true); assert.equal(result.refunded, 0);
});

test("crashed work and shard leases expire before another recovery can execute", async () => {
  const id = "lease-crash", shard = recoveryShardFor(id), db = memoryDb({ ...seed(id, { recoveryOwner: "dead", recoveryLeaseUntil: NOW + 1 }),
    [`storyRecoveryShards/production-${shard}`]: { owner: "dead", leaseUntil: NOW + 1 } });
  const before = harness(db); assert.equal((await runId(before, id)).busyShards, 1); assert.equal(before.calls.refunds, 0);
  const after = harness(db, { clock: () => NOW + 2 }); assert.equal((await runId(after, id)).refunded, 1);
  assert.equal(db.records.get(`users/user-${id}`).starterCredits, 1);
});

test("bounded cursor pages advance past active work and revisit failed work after wrap", async () => {
  const ids = []; for (let n = 0; ids.length < 6; n++) { const id = `page-${String(n).padStart(4, "0")}`; if (recoveryShardFor(id) === 0) ids.push(id); }
  const data = Object.assign({}, ...ids.map(id => seed(id))); data[`jobs/${ids[0]}`].leaseUntil = NOW + 999; data[`jobs/${ids[0]}`].status = "running";
  const db = memoryDb(data); const h = harness(db, { config: { maxPages: 1, pageSize: 2, staleMs: 1000, retryDelayMs: 0 } });
  for (let n = 0; n < 5; n++) await h.executor.run({ shards: [0] });
  assert.equal(h.calls.refunds, 5); assert.equal(db.records.get(`jobs/${ids[0]}`).status, "running");
  assert.ok(db.stats.queries.every(q => q.maximum === 2));
  assert.ok(db.stats.queries.every(q => q.filters.some(([f, op, value]) => f === "recoveryShard" && op === "==" && value === 0)));
  assert.ok(db.stats.queries.some(q => q.bounds.after)); assert.equal(db.stats.queries.some(q => q.filters.some(([f]) => f === "createdAt")), false);
});

test("bounded lexical legacy migration isolates environment and tombstone and never scans timestamps", async () => {
  const ids = ["a-legacy", "b-legacy", "c-legacy"], shard = Math.floor(("a".charCodeAt(0) - 1) / 2);
  const data = Object.assign({}, ...ids.map(id => seed(id)));
  for (const id of ids) { delete data[`jobs/${id}`].recoveryShard; delete data[`jobs/${id}`].environment; }
  data["jobs/b-legacy"].environment = "staging"; data["accountDeletions/user-c-legacy"] = {};
  const db = memoryDb(data), h = harness(db, { config: { migrateLegacy: true, pageSize: 2, maxPages: 1 } });
  const r1 = await h.executor.run({ shards: [shard] }); assert.ok(r1.migrated >= 1); assert.ok(r1.scanned <= 8);
  await h.executor.run({ shards: [shard] });
  assert.equal(db.records.get("jobs/a-legacy").recoveryShard, recoveryShardFor("a-legacy"));
  assert.equal(db.records.get("jobs/a-legacy").environment, "production");
  assert.equal(db.records.get("jobs/b-legacy").recoveryShard, undefined); assert.equal(db.records.get("jobs/c-legacy").recoveryShard, undefined);
  const scans = db.stats.queries.filter(q => !q.filters.length); assert.ok(scans.every(q => q.maximum === 2 && q.bounds.before));
});

test("terminal replay rejects refunded, foreign, deleted and failed jobs; pending replay uses guarded dispatch only", async () => {
  for (const [id, extra] of [["failed", { status: "failed" }], ["refunded", { refundedAt: 20 }], ["foreign", { environment: "staging" }], ["deleted", {}]]) {
    const data = seed(id, extra); if (id === "deleted") data[`accountDeletions/user-${id}`] = {};
    const db = memoryDb(data); let dispatched = 0;
    const h = harness(db, { dispatchPendingJob: async () => { dispatched++; return true; } });
    assert.equal((await h.executor.replayTerminal({ jobId: id })).replayed, false); assert.equal(dispatched, 0); assert.equal(h.calls.refunds, 0);
  }
  const id = "safe-pending", db = memoryDb(seed(id)); let dispatched = 0;
  const h = harness(db, { dispatchPendingJob: async (jobId, database, options) => { assert.equal(jobId, id); assert.equal(database, db); assert.equal(options.pendingOnly, true); dispatched++; return true; } });
  assert.equal((await h.executor.replayTerminal({ jobId: id })).replayed, true); assert.equal(dispatched, 1); assert.equal(h.calls.refunds, 0); assert.equal(h.calls.finalizes, 0);
});

test("checkpoint appearing during refund is not overwritten or refunded; tombstone during refund prevents resurrection", async () => {
  for (const deleted of [false, true]) {
    const id = `changed-${deleted}`, db = memoryDb(seed(id)), refund = actualRefund(db);
    const h = harness(db, { refundStory: async (...args) => {
      if (deleted) await db.doc(`accountDeletions/user-${id}`).set({ deleting: true });
      else await db.doc(`jobs/${id}`).update({ acceptedResult: { story: "accepted while scanning" } });
      await refund(...args);
    } });
    const result = await runId(h, id); assert.equal(result.refunded, 0); assert.equal(db.records.get(`users/user-${id}`).starterCredits, 0);
    assert.equal(db.records.has(`creditRefunds/${id}`), false);
    if (!deleted) { assert.equal(result.retryable, true); assert.equal(db.records.get(`jobs/${id}`).acceptedResult.story, "accepted while scanning"); }
  }
});

test("deadline exhaustion requests retry without claiming and wrapper passes trusted config", async () => {
  const db = memoryDb(seed("budget")), h = harness(db);
  const result = await h.executor.run({ shards: [recoveryShardFor("budget")], deadlineAt: NOW });
  assert.equal(result.budgetExhausted, true); assert.equal(result.retryable, true); assert.equal(h.calls.refunds, 0);
  const empty = await runStoryRecovery({ db: memoryDb(), environment: "production", shards: [0], clock: () => NOW,
    processFirestoreJob: async () => { throw Error("unexpected"); }, refundStory: async () => { throw Error("unexpected"); } });
  assert.equal(empty.retryable, false);
});

test("no-debit terminal archive never increments refund metric or ledger", async () => {
  const id = "no-debit", db = memoryDb(seed(id, { consumed: null })), h = harness(db);
  const first = await runId(h, id); assert.equal(first.archived, 1); assert.equal(first.refunded, 0);
  await runId(h, id); assert.equal(h.calls.refunds, 0); assert.equal(db.records.get(`jobs/${id}`).status, "failed");
  assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).state, "no_debit");
  assert.equal(db.records.has(`creditRefunds/${id}`), false);
});

test("failed first page work is retried after cursor wraps while later records make progress", async () => {
  const ids = []; for (let n = 0; ids.length < 3; n++) { const id = `fair-${String(n).padStart(5, "0")}`; if (recoveryShardFor(id) === 0) ids.push(id); }
  const db = memoryDb(Object.assign({}, ...ids.map(id => seed(id)))); const refund = actualRefund(db); let first = true;
  const h = harness(db, { config: { maxPages: 1, pageSize: 1, retryDelayMs: 0 }, refundStory: async (...args) => {
    if (args[3] === ids[0] && first) { first = false; throw Error("transient first-page refund"); } await refund(...args);
  } });
  const initial = await h.executor.run({ shards: [0] }); assert.equal(initial.retryable, true);
  for (let n = 0; n < 9; n++) await h.executor.run({ shards: [0] });
  for (const id of ids) assert.equal(db.records.get(`users/user-${id}`).starterCredits, 1, id);
  assert.equal(db.records.get(`jobs/${ids[0]}`).recoveryAttempts, 2);
  assert.equal(db.records.get(`jobs/${ids[1]}`).recoveryAttempts, 1);
});

test("mismatched credit bucket and corrupted shard records are not executed", async () => {
  for (const corrupt of ["bucket", "shard"]) {
    const id = `corrupt-${corrupt}`, data = seed(id);
    if (corrupt === "bucket") data[`storyCreditIntents/${id}`].consumed = "bonusCredits";
    else data[`jobs/${id}`].recoveryShard = (recoveryShardFor(id) + 1) % 64;
    const db = memoryDb(data), h = harness(db); await h.executor.run({ shards: [data[`jobs/${id}`].recoveryShard] });
    assert.equal(h.calls.refunds, 0); assert.equal(h.calls.finalizes, 0);
    assert.equal(db.records.get(`users/user-${id}`).starterCredits, 0);
  }
});

test("actual parent claim/process/resolve finalizes accepted checkpoints and never generates or refunds recovery-only work", async () => {
  const source = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
  const extract = name => {
    const start = source.indexOf(`async function ${name}(`), end = source.indexOf("\n}", start);
    assert.ok(start >= 0 && end > start, name); return source.slice(start, end + 2);
  };
  for (const status of ["pending", "running", "refundPending", "failed"]) {
    const id = `actual-worker-${status}`, db = memoryDb(seed(id, { status, leaseUntil: 1,
      acceptedResult: { story: "actual worker accepted checkpoint", title: "Synthetic title", qualityScore: 8 },
      payload: { storyInputs: {}, pipeline: {} } }));
    let generated = 0, refunded = 0, memories = 0;
    const context = vm.createContext({ Date: { now: () => NOW }, console, RUNTIME_ENVIRONMENT: "production", JOBS_COLLECTION: "jobs",
      RUNTIME_LIMITS: { maxGenerationSeconds: 180 }, INSTANCE_ID: "actual-recovery-worker", JOB_LEASE_MS: 45000,
      JOB_HEARTBEAT_MS: 999999, processingJobs: new Set(), setInterval, clearInterval,
      acquireGenerationSlot: () => () => {}, logEvent: () => {},
      runStoryPipeline: async () => { generated++; throw Error("recovery must never generate"); },
      refundStory: async () => { refunded++; throw Error("recovery must never refund"); },
      persistStoryMemory: async () => { memories++; return null; }, recordSharedThemeKeywords: async () => {},
      releaseGenerationLock: async () => {}, heartbeatFirestoreJob: async () => {}, refreshGenerationLock: async () => {},
      generateWithTimeout: async operation => await operation(), failJob: async () => { throw Error("recovery must never fail/refund"); } });
    for (const name of ["claimFirestoreJob", "resolveJob", "processFirestoreJob"]) vm.runInContext(`${name} = (${extract(name)});`, context);
    const h = harness(db, { processFirestoreJob: (...args) => context.processFirestoreJob(...args) });
    const result = await runId(h, id); assert.equal(result.finalized, 1, JSON.stringify(result));
    assert.equal(generated, 0); assert.equal(refunded, 0); assert.equal(memories, 1);
    assert.equal(db.records.get(`jobs/${id}`).story, "actual worker accepted checkpoint");
    assert.equal(db.records.get(`storyCreditIntents/${id}`).status, "completed");
    assert.equal(db.records.get(`jobs/${id}`).recoveryOwner, null);

    const missingId = `missing-checkpoint-${status}`;
    await db.doc(`jobs/${missingId}`).set(job(missingId, { status: "pending", recoveryOwner: "valid-owner", recoveryLeaseUntil: NOW + 99999 }));
    const noCheckpoint = await context.claimFirestoreJob(missingId, db, { recoveryOnly: true, recoveryLeaseOwner: "valid-owner" });
    assert.equal(noCheckpoint.claimed, false); assert.equal(noCheckpoint.reason, "checkpoint_unavailable");
    const normal = await context.claimFirestoreJob(missingId, db);
    assert.equal(normal.claimed, false); assert.equal(normal.reason, "recovery_leased");
  }
});

test("pending replay not confirmed by callback is retryable without credit mutation", async () => {
  const id = "uncertain-replay", db = memoryDb(seed(id));
  const h = harness(db, { dispatchPendingJob: async () => false });
  const result = await h.executor.replayTerminal({ jobId: id });
  assert.equal(result.replayed, false); assert.equal(result.retryable, true);
  assert.equal(db.records.get(`users/user-${id}`).starterCredits, 0); assert.equal(h.calls.refunds, 0);
});

test("576 simultaneous local recovery invocations contend per-document, overlap independent refunds and preserve exactly-once credit invariants", async () => {
  const data = {}, idsByShard = new Map();
  for (let shard = 0; shard < 64; shard++) {
    const ids = []; for (let n = 0; ids.length < 2; n++) { const id = `stress-${shard}-${n}`; if (recoveryShardFor(id) === shard) ids.push(id); }
    idsByShard.set(shard, ids);
    Object.assign(data, seed(ids[0]));
    const orphan = job(ids[1]); data[`users/${orphan.uid}`] = { starterCredits: 0 };
    data[`storyCreditIntents/${ids[1]}`] = { ...orphan, jobId: ids[1], status: "consumed" };
  }
  const db = memoryDb(data), refund = actualRefund(db);
  let activeRefunds = 0, peakRefunds = 0, refundCalls = 0;
  const h = harness(db, { refundStory: async (...args) => {
    refundCalls++; activeRefunds++; peakRefunds = Math.max(peakRefunds, activeRefunds);
    await tick(); await tick();
    try { await refund(...args); } finally { activeRefunds--; }
  } });
  const results = await Promise.all(Array.from({ length: 576 }, (_, n) => h.executor.run({ shards: [n % 64] })));
  assert.equal(results.length, 576); assert.equal(results.some(r => r.retryable), false);
  assert.ok(results.reduce((s, r) => s + r.busyShards, 0) >= 448);
  assert.equal(results.reduce((s, r) => s + r.claimed, 0), 128);
  assert.equal(results.reduce((s, r) => s + r.refunded, 0), 128);
  assert.equal(refundCalls, 128); assert.ok(peakRefunds >= 16, `independent callbacks actually overlap: ${peakRefunds}`);
  assert.ok(db.stats.conflicts >= 64, `actual optimistic lease conflicts: ${db.stats.conflicts}`);
  assert.ok(db.stats.peakTransactions >= 64);
  for (const ids of idsByShard.values()) for (const id of ids) {
    assert.equal(db.records.get(`users/user-${id}`).starterCredits, 1, id);
    assert.equal(db.records.get(`creditRefunds/${id}`).consumed, "starterCredits", id);
    assert.equal(db.records.get(`storyTerminalFailures/production_${id}`).state, "refunded", id);
    const d = db.records.get(`jobs/${id}`) || db.records.get(`storyCreditIntents/${id}`);
    assert.equal(d.recoveryAttempts, 1, id); assert.equal(d.recoveryOwner, null, id);
  }
  assert.equal([...db.records.keys()].filter(p => p.startsWith("creditRefunds/")).length, 128);
  assert.equal([...db.records.keys()].filter(p => p.startsWith("storyRecoveryShards/")).length, 64);
  console.log(JSON.stringify({ recoveryStress: { invocations: 576, claims: 128, refunds: 128, peakRefundCallbacks: peakRefunds,
    optimisticConflicts: db.stats.conflicts, peakTransactions: db.stats.peakTransactions, globalSerialMutex: false } }));
});

test("loopback demo Firestore executes duplicate recovery/refunds, finalization and bounded migration without cloud clients", { timeout: 120_000 }, async () => {
  const jar = process.env.RECOVERY_FIRESTORE_EMULATOR_JAR || path.join(os.homedir(), ".cache/firebase/emulators/cloud-firestore-emulator-v1.20.2.jar");
  let host = process.env.RECOVERY_FIRESTORE_EMULATOR_HOST;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "shelf-recovery-emulator-"));
  let child, app, db;
  const oldHost = process.env.FIRESTORE_EMULATOR_HOST;
  try {
    if (!host) {
      assert.ok(fs.existsSync(jar), "Use the existing local emulator jar, never a cloud fallback");
      const server = net.createServer(); server.listen(0, "127.0.0.1"); await once(server, "listening");
      const port = server.address().port; await new Promise(resolve => server.close(resolve)); host = `127.0.0.1:${port}`;
      const fd = fs.openSync(path.join(temp, "emulator.log"), "w");
      child = spawn("java", ["-Djava.net.preferIPv4Stack=true", "-jar", jar, "--host", "127.0.0.1", "--port", String(port),
        "--project_id", "demo-saint-angels-shelf-recovery", "--single_project_mode", "true"], { cwd: temp, stdio: ["ignore", fd, fd] });
      fs.closeSync(fd); let spawnError; child.on("error", error => { spawnError = error; });
      let ready = false;
      for (let attempt = 0; attempt < 240; attempt++) {
        if (spawnError) throw spawnError;
        assert.equal(child.exitCode, null, fs.readFileSync(path.join(temp, "emulator.log"), "utf8"));
        try { await fetch(`http://${host}/`, { signal: AbortSignal.timeout(200) }); ready = true; break; }
        catch { await new Promise(resolve => setTimeout(resolve, 100)); }
      }
      assert.equal(ready, true, `local emulator not ready; ${temp}`);
    }
    assert.match(host, /^127\.0\.0\.1:\d+$/, "explicit loopback only");
    process.env.FIRESTORE_EMULATOR_HOST = host;
    const admin = await import("firebase-admin/app");
    const firestore = await import("firebase-admin/firestore");
    app = admin.initializeApp({ projectId: "demo-saint-angels-shelf-recovery" }, `recovery-${crypto.randomUUID()}`);
    db = firestore.getFirestore(app);
    // VM function returns a cross-realm Promise; adapt the outer callback only.
    const runTransaction = db.runTransaction.bind(db);
    db.runTransaction = (callback, opts) => runTransaction(async tx => await callback(tx), opts);
    const prefix = crypto.randomUUID(); const ids = [`${prefix}-refund`, `${prefix}-accepted`, `${prefix}-orphan`];
    const data = { ...seed(ids[0]), ...seed(ids[1], { acceptedResult: { story: "emulated accepted prose" }, status: "running", leaseUntil: 1 }) };
    data[`storyCreditIntents/${ids[2]}`] = { ...job(ids[2]), jobId: ids[2], status: "consumed" };
    data[`users/user-${ids[2]}`] = { starterCredits: 0 };
    let batch = db.batch(); for (const [p, d] of Object.entries(data)) batch.set(db.doc(p), d); await batch.commit();
    const h = harness(db);
    const results = await Promise.all(Array.from({ length: 24 }, (_, n) => runId(h, ids[n % 3])));
    assert.equal(results.some(r => r.retryable), false, JSON.stringify(results));
    assert.equal(results.reduce((sum, r) => sum + r.refunded, 0), 2);
    assert.equal(results.reduce((sum, r) => sum + r.finalized, 0), 1);
    for (const id of [ids[0], ids[2]]) {
      assert.equal((await db.doc(`users/user-${id}`).get()).data().starterCredits, 1);
      assert.equal((await db.doc(`creditRefunds/${id}`).get()).exists, true);
      assert.equal((await db.doc(`storyTerminalFailures/production_${id}`).get()).data().state, "refunded");
    }
    assert.equal((await db.doc(`jobs/${ids[1]}`).get()).data().story, "emulated accepted prose");
    assert.equal((await db.doc(`creditRefunds/${ids[1]}`).get()).exists, false);
    const legacyId = `z-${prefix}`; await db.doc(`jobs/${legacyId}`).set({ uid: "legacy-emulator", status: "pending", consumed: null, createdAt: 1 });
    const legacy = harness(db, { config: { migrateLegacy: true, maxPages: 1, pageSize: 20 } });
    const migrationShard = Math.floor(("z".charCodeAt(0) - 1) / 2);
    const migration = await legacy.executor.run({ shards: [migrationShard] }); assert.equal(migration.retryable, false);
    const migrated = (await db.doc(`jobs/${legacyId}`).get()).data();
    assert.equal(migrated.environment, "production"); assert.equal(migrated.recoveryShard, recoveryShardFor(legacyId));
    // Exercise every lexical range with actual SDK validation. '/' is not a
    // legal standalone document-ID cursor, including on empty partitions.
    for (let base = 0; base < 64; base += 8) {
      const allRanges = await legacy.executor.run({ shards: Array.from({ length: 8 }, (_, i) => base + i) });
      assert.equal(allRanges.retryable, false, `all legacy boundaries ${base}: ${JSON.stringify(allRanges)}`);
    }
    console.log(JSON.stringify({ recoveryEmulator: { project: "demo-saint-angels-shelf-recovery", invocations: 24, refunds: 2, finalizations: 1, legacyMigrated: true, host } }));
  } finally {
    if (db) await db.terminate();
    if (app) { const admin = await import("firebase-admin/app"); await admin.deleteApp(app); }
    if (oldHost === undefined) delete process.env.FIRESTORE_EMULATOR_HOST; else process.env.FIRESTORE_EMULATOR_HOST = oldHost;
    if (child && child.exitCode === null) {
      const exited = once(child, "exit"); child.kill("SIGTERM");
      const timer = setTimeout(() => child.kill("SIGKILL"), 5_000); await exited; clearTimeout(timer);
    }
  }
});
