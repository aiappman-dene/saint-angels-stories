import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recoverCommercialVoidedPurchases } from '../../services/commercial-billing-maintenance.js';
import { migrateGooglePlayKnownOrderRefundChecks } from '../../services/billing-recovery.js';
import { GOOGLE_PLAY_SKUS } from '../../services/google-play-billing.js';
import { googlePlayOrderRef, purchaseTokenHash } from '../../services/google-play-entitlements.js';
import { runInternalRecovery } from '../../services/internal-operations.js';

const now = Date.UTC(2026, 11, 29, 12);
const noMigration = async () => ({ disabled: false, scanned: 0, migrated: 0, nextCursor: null, results: [] });
const options = { environment: 'production', packageName: 'com.saintangelsstories.app', enabled: true, rtdnEnabled: true, limit: 100, now, knownOrderMigration: noMigration, knownOrderRecovery: async () => ({ scanned: 0, reconciled: 0, retryable: false }), emit() {} };
function fixture(initial = null) {
  let value = initial ? structuredClone(initial) : null; let tail = Promise.resolve();
  const db = { collection(name) { assert.equal(name, 'googlePlayVoidedCursors'); return { doc(id) { assert.match(id, /^[a-f0-9]{64}$/); return { id }; } }; },
    runTransaction(fn) { const task = tail.then(() => fn({ get: async () => ({ exists: value !== null, data: () => structuredClone(value) }), set(ref, update, opts) { value = opts?.merge ? { ...value, ...structuredClone(update) } : structuredClone(update); } })); tail = task.catch(() => {}); return task; } };
  return { db, value: () => value, replace(next) { value = next; } };
}
const complete = { scanned: 2, reconciled: 1, nextCursor: null, results: [{ state: 'revoked' }, { state: 'review_required' }] };

test('either disabled commercial flag prevents all database and provider access', async () => {
  const denied = new Proxy({}, { get() { throw new Error('forbidden access'); } });
  for (const flags of [{ enabled: false }, { rtdnEnabled: false }, { enabled: false, rtdnEnabled: false }]) {
    assert.deepEqual(await recoverCommercialVoidedPurchases({ ...options, ...flags, db: denied, playApi: denied }), { disabled: true, retryable: false, scanned: 0 });
  }
});
test('one bounded page persists privacy-minimal cursor and day overlap', async () => {
  const f = fixture(); let calls = 0;
  const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async input => {
    calls++; assert.equal(input.limit, 100); assert.equal(input.budgetMs, 15000); assert.equal(input.startTimeMillis, now - 29 * 86400000); assert.equal(input.endTimeMillis, now); return complete;
  } });
  assert.equal(calls, 1); assert.equal(result.retryable, false); assert.equal(result.reviewCount, 1);
  assert.equal(f.value().startTimeMillis, now - 86400000); assert.equal(f.value().endTimeMillis, now);
  assert.equal(f.value().leaseId, null);
  assert.equal(JSON.stringify(f.value()).includes('purchaseToken'), false); assert.equal(Object.hasOwn(f.value(), 'uid'), false);
});
test('a continuation freezes its exact provider time window', async () => {
  const f = fixture(); const cursor = { scope: 'a'.repeat(64), token: 'private-next-page' };
  await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => ({ ...complete, nextCursor: cursor }) });
  const saved = f.value();
  await recoverCommercialVoidedPurchases({ ...options, now: now + 300000, db: f.db, reconcile: async input => {
    assert.equal(input.startTimeMillis, saved.startTimeMillis); assert.equal(input.endTimeMillis, saved.endTimeMillis); assert.deepEqual(input.cursor, cursor); return complete;
  } });
});
test('per-record errors and unfinished pages repeat without advancing cursor', async () => {
  for (const page of [{ ...complete, results: [{ state: 'review_required', error: 'PROVIDER_UNAVAILABLE' }], nextCursor: { scope: 'new', token: 'unsafe' } }, { ...complete, repeatPage: true }]) {
    const f = fixture(); const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => page });
    assert.equal(result.retryable, true); assert.equal(f.value().cursor, null); assert.equal(f.value().startTimeMillis, now - 29 * 86400000); assert.equal(f.value().nextAttemptAt, now + 60000);
  }
});
test('provider failures release lease with a durable retry, never success', async () => {
  const f = fixture(); await assert.rejects(recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => { throw new Error('raw token should never be logged'); } }), /VOIDED_MAINTENANCE_RETRY_REQUIRED/);
  assert.equal(f.value().state, 'retry_required'); assert.equal(f.value().leaseId, null);
});
test('parallel Scheduler invocations start only one provider page', async () => {
  const f = fixture(); let release; const gate = new Promise(resolve => { release = resolve; }); let called = 0;
  const first = recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => { called++; await gate; return complete; } });
  await new Promise(resolve => setImmediate(resolve));
  const second = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => { throw new Error('duplicate page'); } });
  assert.equal(second.busy, true); release(); await first; assert.equal(called, 1);
});
test('replaced cursor lease prevents old worker advancement', async () => {
  const f = fixture(); const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => {
    f.replace({ ...f.value(), leaseId: 'new-worker', cursor: { token: 'new-owner-cursor' } }); return complete;
  } });
  assert.equal(result.cursorSaved, false); assert.equal(result.retryable, true); assert.equal(f.value().leaseId, 'new-worker');
});
test('invalid requests, foreign scopes and expired windows fail before provider', async () => {
  for (const override of [{ environment: 'other' }, { packageName: 'bad/package' }, { limit: 1000 }, { now: NaN }]) await assert.rejects(recoverCommercialVoidedPurchases({ ...options, ...override, db: fixture().db }), /INVALID_VOIDED_MAINTENANCE_REQUEST/);
  const foreign = fixture({ environment: 'staging', packageName: options.packageName }); await assert.rejects(recoverCommercialVoidedPurchases({ ...options, db: foreign.db }), /ISOLATION/);
  const expired = fixture({ environment: options.environment, packageName: options.packageName, startTimeMillis: now - 31 * 86400000, endTimeMillis: now - 86400000 }); await assert.rejects(recoverCommercialVoidedPurchases({ ...options, db: expired.db }), /WINDOW_EXPIRED/);
});
test('private executor accepts only exact environment, no shard and limit100', async () => {
  const input = { environment: 'production', executor: 'billing-voided', limit: 100 }; let calls = 0;
  assert.deepEqual(await runInternalRecovery({ input, environment: 'production', voidedRecovery: async opts => { calls++; assert.equal(opts.limit, 100); return { disabled: true, retryable: false }; } }), { retryable: false, result: { disabled: true, retryable: false } });
  assert.equal(calls, 1);
  for (const invalid of [{ ...input, limit: 20 }, { ...input, recoveryShard: 0 }, { ...input, environment: 'staging' }, { ...input, purchaseToken: 'forbidden' }]) await assert.rejects(runInternalRecovery({ input: invalid, environment: 'production', voidedRecovery: async () => { throw new Error('unexpected'); } }), /INVALID_RECOVERY_REQUEST/);
});
test('future plan stages exactly one bounded voided job per environment', () => {
  const source = fs.readFileSync(new URL('../../infra/shelf/config.mjs', import.meta.url), 'utf8');
  assert.match(source, /jobs\.push\(make\('billing-voided', \{ executor: 'billing-voided', limit: 100 \}\)\)/);
});

// Local only: bounded query fixtures and serial atomic transactions, with no
// client creation, emulator, ADC or network. Failed callbacks commit no writes.
class AtomicDb {
  constructor() { this.data = new Map(); this.tail = Promise.resolve(); this.queries = []; this.writes = []; this.beforeTransaction = null; this.beforeQuery = null; }
  snapshot(key) { return { exists: this.data.has(key), id: key.split('/').at(-1), data: () => structuredClone(this.data.get(key)) }; }
  collection(path) { return this.query(path); }
  ref(key) { return { key, id: key.split('/').at(-1), get: async () => this.snapshot(key), collection: name => this.collection(`${key}/${name}`) }; }
  query(path, filters = [], sorts = [], cap = Infinity, after = null) {
    return { doc: id => this.ref(`${path}/${id}`), where: (...f) => this.query(path, [...filters, f], sorts, cap, after),
      orderBy: (...s) => this.query(path, filters, [...sorts, s], cap, after), limit: n => this.query(path, filters, sorts, n, after),
      startAfter: id => this.query(path, filters, sorts, cap, id), get: async () => {
        const query = { path, filters, sorts, cap, after }; this.queries.push(query);
        if (this.beforeQuery) await this.beforeQuery(query);
        const docs = [...this.data].filter(([key, value]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')
          && (after === null || key.slice(path.length + 1) > after)
          && filters.every(([field, op, expected]) => op === '==' ? value[field] === expected : op === '<=' ? value[field] <= expected : assert.fail(op)));
        docs.sort((a, b) => { for (const [field] of sorts) { const x = field === '__name__' ? a[0] : a[1][field], y = field === '__name__' ? b[0] : b[1][field]; if (x !== y) return x < y ? -1 : 1; } return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
        return { docs: docs.slice(0, cap).map(([key]) => this.snapshot(key)) };
      } };
  }
  runTransaction(fn) {
    const job = this.tail.then(async () => {
      if (this.beforeTransaction) await this.beforeTransaction();
      const writes = [];
      const tx = { get: async ref => { assert.equal(writes.length, 0, 'all reads must precede writes'); return this.snapshot(ref.key); },
        set: (ref, value, opts) => writes.push({ key: ref.key, value: structuredClone(value), merge: opts?.merge }),
        create: (ref, value) => writes.push({ key: ref.key, value: structuredClone(value), create: true }) };
      const result = await fn(tx);
      for (const write of writes) if (write.create) assert.equal(this.data.has(write.key), false);
      for (const write of writes) this.data.set(write.key, write.merge ? { ...this.data.get(write.key), ...write.value } : write.value);
      this.writes.push(...writes); return result;
    }); this.tail = job.catch(() => {}); return job;
  }
  global() { return [...this.data].find(([key]) => key.startsWith('googlePlayVoidedCursors/'))?.[1]; }
}
function oldReceipt(db, i = 0, environment = 'production') {
  const uid = `PRIVATE_LOCAL_OWNER_${i}`, rawToken = `PRIVATE_LOCAL_TOKEN_${i}`, tokenHash = purchaseTokenHash(rawToken), orderId = `GPA.PRIVATE.LOCAL.${i}`;
  const productId = GOOGLE_PLAY_SKUS.subscription, packageName = options.packageName;
  const ref = googlePlayOrderRef(db, environment, packageName, orderId);
  db.data.set(ref.key, { uid, tokenHash, orderId, packageName, productId, state: 'paid', createdAt: now - 60 * 86400000, ...(environment === 'staging' ? { environment } : {}) });
  db.data.set(`googlePlayPurchaseTokens/${tokenHash}`, { uid, tokenHash, packageName, productId, environment });
  const profileKey = environment === 'staging' ? `users/${uid}/stagingBilling/profile` : `users/${uid}`;
  const ledgerKey = `users/${uid}/${environment === 'staging' ? 'stagingBilling' : 'billing'}/ledger`;
  db.data.set(profileKey, { environment, monthlyRemaining: 10, bonusCredits: 7 });
  db.data.set(ledgerKey, { environment, uid, monthlyRemaining: 10, bonusCredits: 7, monthlyCreditTokenHash: tokenHash, monthlyCreditOrderId: orderId });
  return { ref, uid, rawToken, tokenHash, orderId, productId, profileKey, ledgerKey };
}
const emptyVoided = { scanned: 0, reconciled: 0, nextCursor: null, results: [] };
function localProvider(rows, partial = false) {
  const calls = { voided: 0, orders: 0 };
  const playApi = { listVoidedPurchases: async (pkg, params) => {
    assert.equal(pkg, options.packageName); assert.equal(Number(params.maxResults), 100); calls.voided++; return { voidedPurchases: [] };
  }, getOrder: async (pkg, id) => {
    calls.orders++; assert.equal(pkg, options.packageName); const row = rows.find(item => item.orderId === id); assert.ok(row);
    return { orderId: id, purchaseToken: row.rawToken, state: partial ? 'PARTIALLY_REFUNDED' : 'PROCESSED',
      lineItems: [{ productId: row.productId }], total: { currencyCode: 'GBP', units: '10', nanos: 0 },
      orderHistory: { partialRefundEvents: partial ? [{ createTime: '2026-12-28T00:00:00Z', processTime: '2026-12-28T00:01:00Z', state: 'PROCESSED_SUCCESSFULLY', refundDetails: { total: { currencyCode: 'GBP', units: '5', nanos: 0 } } }] : [] } };
  } };
  return { playApi, calls };
}
// Omit both injected no-ops: these use the real exported production defaults.
const productionOptions = { environment: options.environment, packageName: options.packageName, enabled: true, rtdnEnabled: true, limit: 100, now, emit() {} };
function assertPrivateGlobal(db, logs = [], result = {}) {
  const globalRows = [...db.data].filter(([key]) => key.startsWith('googlePlayVoidedCursors/'));
  assert.equal(globalRows.length, 1); assert.match(globalRows[0][0].split('/').at(-1), /^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify([globalRows, logs, result]), /PRIVATE_LOCAL_OWNER|PRIVATE_LOCAL_TOKEN|GPA\.PRIVATE|purchaseToken|\"uid\"|\"orderId\"/);
  const data = globalRows[0][1]; if (data.knownOrderMigrationCursor !== null) assert.match(data.knownOrderMigrationCursor, /^[a-f0-9]{64}$/);
}

test('injected migration is blocked by either disabled flag before database, provider or migration access', async () => {
  const blocked = new Proxy({}, { get() { assert.fail('DISABLED_ACCESS'); } }); let calls = 0;
  for (const enabled of [false, 'true', 1, null]) for (const rtdnEnabled of [true, false]) {
    assert.equal((await recoverCommercialVoidedPurchases({ ...productionOptions, enabled, rtdnEnabled, db: blocked, playApi: blocked,
      knownOrderMigration: async () => { calls++; assert.fail('DISABLED_MIGRATION'); } })).disabled, true);
  }
  for (const rtdnEnabled of [false, 'true', 1, null]) assert.equal((await recoverCommercialVoidedPurchases({ ...productionOptions, rtdnEnabled, db: blocked, playApi: blocked,
    knownOrderMigration: async () => { calls++; assert.fail('DISABLED_MIGRATION'); } })).disabled, true);
  assert.equal(calls, 0);
});

test('automatic migration passes one limit20 page with null default then safe hash cursor and completed marker', async () => {
  const f = fixture(), cursor = 'e'.repeat(64); let pages = 0, polls = 0;
  const injected = { ...options, db: f.db, reconcile: async () => emptyVoided,
    knownOrderMigration: async input => { pages++; assert.equal(input.enabled, true); assert.equal(input.limit, 20); assert.equal(input.environment, options.environment); assert.equal(input.packageName, options.packageName); assert.equal(input.after, pages === 1 ? null : cursor); return pages === 1 ? { disabled: false, scanned: 20, migrated: 20, nextCursor: cursor, results: Array.from({ length: 20 }, () => ({ outcome: 'migrated' })) } : noMigration(); },
    knownOrderRecovery: async input => { polls++; assert.equal(input.limit, 20); assert.equal(input.budgetMs, 10000); assert.ok(pages >= 1); return { scanned: 0, reconciled: 0, retryable: false }; } };
  const first = await recoverCommercialVoidedPurchases(injected); assert.equal(first.knownOrderMigrationScanned, 20); assert.equal(first.knownOrderMigrationComplete, false); assert.equal(f.value().knownOrderMigrationCursor, cursor);
  await recoverCommercialVoidedPurchases({ ...injected, now: now + 1000 }); assert.equal(f.value().knownOrderMigrationComplete, true); assert.equal(f.value().knownOrderMigrationCursor, null);
  await recoverCommercialVoidedPurchases({ ...injected, now: now + 2000 }); assert.equal(pages, 2); assert.equal(polls, 3);
});

for (const environment of ['production', 'staging']) test(`real exported defaults automatically enroll two pages of >30-day receipts into bounded refund polling in ${environment}`, async () => {
  const db = new AtomicDb(), rows = Array.from({ length: 23 }, (_, i) => oldReceipt(db, i, environment)), { playApi, calls } = localProvider(rows, true), logs = [];
  const opts = { ...productionOptions, environment, db, playApi, emit: record => logs.push(record) };
  const first = await recoverCommercialVoidedPurchases(opts);
  assert.equal(first.retryable, false); assert.equal(first.knownOrderMigrationScanned, 20); assert.equal(first.knownOrderMigrated, 20); assert.equal(first.knownOrdersScanned, 20); assert.equal(first.knownOrdersReconciled, 20);
  assert.equal(db.global().knownOrderMigrationComplete, false); const cursor = db.global().knownOrderMigrationCursor;
  assert.equal(rows.filter(row => db.data.get(row.ref.key).refundCheckState === 'active').length, 20);
  const firstWrites = db.writes.length;
  const second = await recoverCommercialVoidedPurchases({ ...opts, now: now + 1000 });
  assert.equal(second.knownOrderMigrationScanned, 3); assert.equal(second.knownOrderMigrated, 3); assert.equal(second.knownOrdersScanned, 3); assert.equal(second.knownOrdersReconciled, 3);
  assert.equal(db.global().knownOrderMigrationComplete, true); assert.equal(db.global().knownOrderMigrationCursor, null);
  for (const row of rows) { assert.equal(db.data.get(row.profileKey).monthlyRemaining, 5); assert.equal(db.data.get(row.ledgerKey).monthlyRemaining, 5); assert.equal(db.data.get(row.ledgerKey).bonusCredits, 7); assert.equal(db.data.get(row.ref.key).refundCheckMigration.version, 1); }
  assert.equal([...db.data].filter(([key]) => key.startsWith('googlePlayReconciliation/')).length, 23);
  const ordered = db.queries.filter(q => q.sorts[0]?.[0] === '__name__'); assert.equal(ordered.length, 2); assert.equal(ordered[1].after, cursor);
  await recoverCommercialVoidedPurchases({ ...opts, now: now + 2000 });
  assert.equal(calls.voided, 3); assert.equal(calls.orders, 23); assert.equal(db.queries.filter(q => q.sorts[0]?.[0] === '__name__').length, 2);
  assert.ok(db.writes.slice(firstWrites).length > 0); assert.ok(db.queries.every(q => q.path === 'googlePlayOrders' && q.cap <= 20));
  assert.ok(logs.every(log => log.severity === 'INFO')); assertPrivateGlobal(db, logs, second);
});

test('real exported migration alone never calls a provider or changes balances and is safe on page replay', async () => {
  const db = new AtomicDb(), row = oldReceipt(db), beforeProfile = structuredClone(db.data.get(row.profileKey)), beforeLedger = structuredClone(db.data.get(row.ledgerKey));
  const first = await migrateGooglePlayKnownOrderRefundChecks({ ...productionOptions, db, limit: 20 });
  assert.equal(first.migrated, 1); assert.equal(db.data.get(row.ref.key).refundCheckAt, 0);
  assert.deepEqual(db.data.get(row.profileKey), beforeProfile); assert.deepEqual(db.data.get(row.ledgerKey), beforeLedger);
  const before = structuredClone([...db.data]); await migrateGooglePlayKnownOrderRefundChecks({ ...productionOptions, db, limit: 20 }); assert.deepEqual([...db.data], before);
  assert.ok(db.writes.every(write => write.key.startsWith('googlePlayOrders/')));
});

test('real migration partial transaction failure repeats same page with idempotent receipts and no false pass', async () => {
  const db = new AtomicDb(), rows = Array.from({ length: 23 }, (_, i) => oldReceipt(db, i)), { playApi, calls } = localProvider(rows), logs = [];
  const sorted = rows.toSorted((a, b) => a.ref.id < b.ref.id ? -1 : 1); let fail = true;
  db.beforeTransaction = () => { if (fail && db.data.get(sorted[0].ref.key).refundCheckMigration && !db.data.get(sorted[1].ref.key).refundCheckMigration) { fail = false; throw new Error('PRIVATE_LOCAL_TOKEN_COMMIT_FAILURE'); } };
  const opts = { ...productionOptions, db, playApi, emit: record => logs.push(record) };
  const first = await recoverCommercialVoidedPurchases(opts);
  assert.equal(first.retryable, true); assert.equal(first.knownOrdersScanned, 0); assert.equal(calls.orders, 0); assert.equal(db.global().knownOrderMigrationCursor, null); assert.equal(db.global().knownOrderMigrationComplete, false); assert.equal(db.global().nextAttemptAt, now + 60000); assert.equal(db.global().leaseId, null); assert.equal(logs[0].severity, 'ERROR');
  assert.equal(rows.filter(row => db.data.get(row.ref.key).refundCheckMigration).length, 1);
  const marker = structuredClone(db.data.get(sorted[0].ref.key).refundCheckMigration), writesBefore = db.writes.length;
  await recoverCommercialVoidedPurchases({ ...opts, now: now + 60000 });
  assert.equal(calls.orders, 20); assert.deepEqual(db.data.get(sorted[0].ref.key).refundCheckMigration, marker);
  assert.equal(db.writes.slice(writesBefore).filter(w => w.key === sorted[0].ref.key && w.value.refundCheckMigration).length, 0);
  const pages = db.queries.filter(q => q.sorts[0]?.[0] === '__name__'); assert.equal(pages.length, 2); assert.equal(pages[0].after, pages[1].after);
  await recoverCommercialVoidedPurchases({ ...opts, now: now + 61000 }); assert.equal(db.global().knownOrderMigrationComplete, true); assert.equal(calls.orders, 23); assertPrivateGlobal(db, logs);
});

test('migration error retains existing continuation hash and provider window advancement stays independent', async () => {
  const cursor = 'a'.repeat(64), f = fixture({ environment: options.environment, packageName: options.packageName, knownOrderMigrationCursor: cursor, knownOrderMigrationComplete: false }); let polls = 0, received;
  const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => complete,
    knownOrderMigration: async input => { received = input.after; throw new Error('PRIVATE_LOCAL_TOKEN_FAILURE'); }, knownOrderRecovery: async () => { polls++; assert.fail('poll after migration error'); }, emit: record => assert.equal(record.severity, 'ERROR') });
  assert.equal(received, cursor); assert.equal(result.retryable, true); assert.equal(polls, 0); assert.equal(f.value().knownOrderMigrationCursor, cursor); assert.equal(f.value().knownOrderMigrationComplete, false); assert.equal(f.value().startTimeMillis, now - 86400000); assert.equal(f.value().nextAttemptAt, now + 60000);
});

test('unsafe stored or returned migration cursors never become personal global progress or a false success', async () => {
  for (const patch of [{ knownOrderMigrationCursor: 'GPA.PRIVATE.LOCAL' }, { knownOrderMigrationCursor: 'a'.repeat(64) + '\n' }, { knownOrderMigrationCursor: { value: 'a'.repeat(64) } }, { knownOrderMigrationComplete: 'true' }, { knownOrderMigrationComplete: true, knownOrderMigrationCursor: 'a'.repeat(64) }]) {
    const f = fixture({ environment: options.environment, packageName: options.packageName, ...patch });
    await assert.rejects(recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => assert.fail('unsafe cursor reached provider') }), /INVALID_KNOWN_ORDER_MIGRATION_CURSOR/);
  }
  for (const page of [{ nextCursor: 'GPA.PRIVATE.LOCAL' }, { nextCursor: 'f'.repeat(64) + '\n' }, { nextCursor: 'a'.repeat(64) }, { nextCursor: 'f'.repeat(64), scanned: 21 }, { nextCursor: null, disabled: true }, { nextCursor: null, repeatPage: true }, { nextCursor: 'f'.repeat(64), results: [{ error: 'PRIVATE_LOCAL_TOKEN_FAILURE' }] }, { results: { error: 'PRIVATE_LOCAL_TOKEN_FAILURE' } }, { results: Array.from({ length: 20 }, () => ({ error: 'PRIVATE_LOCAL_TOKEN_FAILURE' })) }]) {
    const f = fixture({ environment: options.environment, packageName: options.packageName, knownOrderMigrationCursor: 'b'.repeat(64), knownOrderMigrationComplete: false }), logs = [];
    const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => emptyVoided, knownOrderMigration: async () => ({ disabled: false, scanned: 20, migrated: 20, results: Array.from({ length: 20 }, () => ({ outcome: 'migrated' })), ...page }), emit: record => logs.push(record) });
    assert.equal(result.retryable, true); assert.equal(f.value().knownOrderMigrationCursor, 'b'.repeat(64)); assert.equal(f.value().knownOrderMigrationComplete, false); assert.equal(logs[0].severity, 'ERROR'); assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_LOCAL_TOKEN|GPA\.PRIVATE/);
  }
});

test('parallel maintenance holds existing global lease throughout migration and due poll', async () => {
  const db = new AtomicDb(); oldReceipt(db); let release, migrations = 0, polls = 0; const gate = new Promise(resolve => { release = resolve; });
  const opts = { ...options, db, reconcile: async () => emptyVoided, knownOrderMigration: async input => { migrations++; await gate; return migrateGooglePlayKnownOrderRefundChecks(input); }, knownOrderRecovery: async () => { polls++; return { scanned: 0, reconciled: 0, retryable: false }; } };
  const first = recoverCommercialVoidedPurchases(opts); await new Promise(resolve => setImmediate(resolve));
  const duplicate = await recoverCommercialVoidedPurchases(opts); assert.equal(duplicate.busy, true); assert.equal(db.global().state, 'in_flight');
  release(); await first; assert.equal(migrations, 1); assert.equal(polls, 1); assertPrivateGlobal(db);
});

test('replaced lease inside real migration fences receipt writes, poll and global cursor atomically', async () => {
  const db = new AtomicDb(), row = oldReceipt(db), before = structuredClone(db.data.get(row.ref.key)), logs = []; let polls = 0;
  db.beforeQuery = query => { if (query.sorts[0]?.[0] === '__name__') Object.assign(db.global(), { leaseId: 'replacement-worker', leaseUntil: now + 90000, knownOrderMigrationCursor: 'c'.repeat(64) }); };
  const result = await recoverCommercialVoidedPurchases({ ...options, db, reconcile: async () => emptyVoided, knownOrderMigration: migrateGooglePlayKnownOrderRefundChecks,
    knownOrderRecovery: async () => { polls++; assert.fail('stale poll'); }, emit: record => logs.push(record) });
  assert.equal(result.retryable, true); assert.equal(result.cursorSaved, false); assert.equal(polls, 0); assert.deepEqual(db.data.get(row.ref.key), before); assert.equal(db.global().leaseId, 'replacement-worker'); assert.equal(db.global().knownOrderMigrationCursor, 'c'.repeat(64)); assert.equal(logs[0].severity, 'ERROR'); assertPrivateGlobal(db, logs, result);
});

test('lease replacement during due poll prevents known-order claim and old cursor completion', async () => {
  const db = new AtomicDb(), row = oldReceipt(db), { playApi, calls } = localProvider([row]), logs = [];
  db.beforeQuery = query => { if (query.filters.length) Object.assign(db.global(), { leaseId: 'replacement-worker', leaseUntil: now + 90000 }); };
  const result = await recoverCommercialVoidedPurchases({ ...productionOptions, db, playApi, emit: record => logs.push(record) });
  assert.equal(result.retryable, true); assert.equal(result.cursorSaved, false); assert.equal(calls.orders, 0); assert.equal(db.data.get(row.ref.key).refundCheckLeaseId, undefined); assert.equal(db.global().knownOrderMigrationComplete, false); assert.equal(logs[0].severity, 'ERROR'); assertPrivateGlobal(db, logs, result);
});

test('expired global lease cannot seed receipts or save cursor even without a replacement worker', async t => {
  const db = new AtomicDb(), row = oldReceipt(db); let elapsed = 0, migrations = 0;
  t.mock.method(Date, 'now', () => now + elapsed);
  const result = await recoverCommercialVoidedPurchases({ ...options, db, reconcile: async () => { elapsed = 90001; return emptyVoided; }, knownOrderMigration: async () => { migrations++; assert.fail('expired migration'); } });
  assert.equal(result.retryable, true); assert.equal(result.cursorSaved, false); assert.equal(migrations, 0); assert.equal(db.data.get(row.ref.key).refundCheckMigration, undefined); assert.equal(db.global().knownOrderMigrationComplete, false);
});

test('unresolved real migration association emits ERROR review without enrolling or touching balance', async () => {
  const db = new AtomicDb(), row = oldReceipt(db), { playApi, calls } = localProvider([row]), logs = [];
  db.data.get(`googlePlayPurchaseTokens/${row.tokenHash}`).uid = 'PRIVATE_LOCAL_OWNER_OTHER';
  const result = await recoverCommercialVoidedPurchases({ ...productionOptions, db, playApi, emit: record => logs.push(record) });
  assert.equal(result.knownOrderMigrated, 0); assert.equal(result.migrationReviewCount, 1); assert.equal(result.reviewCount, 1); assert.equal(calls.orders, 0); assert.equal(db.data.get(row.ref.key).refundCheckState, undefined); assert.equal(db.data.get(row.profileKey).monthlyRemaining, 10); assert.equal(logs[0].severity, 'ERROR'); assertPrivateGlobal(db, logs, result);
});

test('known-order thrown or retryable failures emit ERROR, release lease and persist durable retry', async () => {
  for (const recover of [async () => { throw new Error('PRIVATE_LOCAL_TOKEN_FAILURE'); }, async () => ({ scanned: 20, reconciled: 0, retryable: true })]) {
    const f = fixture(), logs = [];
    const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => emptyVoided, knownOrderRecovery: recover, emit: record => logs.push(record) });
    assert.equal(result.retryable, true); assert.equal(logs[0].severity, 'ERROR'); assert.equal(f.value().state, 'retry_required'); assert.equal(f.value().nextAttemptAt, now + 60000); assert.equal(f.value().leaseId, null); assert.equal(f.value().knownOrderMigrationComplete, true); assert.doesNotMatch(JSON.stringify(logs), /PRIVATE_LOCAL_TOKEN/);
  }
});


test('exactly twenty real legacy receipts require one empty completion page then never rescan', async () => {
  const db = new AtomicDb(), rows = Array.from({ length: 20 }, (_, i) => oldReceipt(db, i)), { playApi, calls } = localProvider(rows);
  const opts = { ...productionOptions, db, playApi };
  assert.equal((await recoverCommercialVoidedPurchases(opts)).knownOrderMigrationComplete, false);
  assert.match(db.global().knownOrderMigrationCursor, /^[a-f0-9]{64}$/);
  const second = await recoverCommercialVoidedPurchases({ ...opts, now: now + 1000 });
  assert.equal(second.knownOrderMigrationScanned, 0); assert.equal(second.knownOrderMigrationComplete, true);
  await recoverCommercialVoidedPurchases({ ...opts, now: now + 2000 });
  const pages = db.queries.filter(query => query.sorts[0]?.[0] === '__name__'); assert.equal(pages.length, 2); assert.equal(pages[0].after, null); assert.match(pages[1].after, /^[a-f0-9]{64}$/); assert.equal(calls.orders, 20); assertPrivateGlobal(db, [], second);
});

test('voided unfinished page preserves its exact window while real migration and due polling remain bounded', async () => {
  const db = new AtomicDb(), rows = Array.from({ length: 23 }, (_, i) => oldReceipt(db, i)), { playApi, calls } = localProvider(rows), logs = [];
  const opts = { ...productionOptions, db, playApi, reconcile: async () => ({ ...emptyVoided, repeatPage: true }), emit: record => logs.push(record) };
  const first = await recoverCommercialVoidedPurchases(opts);
  assert.equal(first.retryable, true); assert.equal(first.knownOrderMigrated, 20); assert.equal(first.knownOrdersScanned, 20); assert.equal(db.global().startTimeMillis, now - 29 * 86400000); assert.equal(db.global().endTimeMillis, now); assert.equal(db.global().cursor, null); assert.equal(db.global().knownOrderMigrationComplete, false);
  const second = await recoverCommercialVoidedPurchases({ ...opts, now: now + 60000 });
  assert.equal(second.retryable, true); assert.equal(second.knownOrderMigrated, 3); assert.equal(calls.orders, 23); assert.equal(db.global().knownOrderMigrationComplete, true); assert.equal(db.global().endTimeMillis, now); assert.ok(logs.every(record => record.severity === 'ERROR')); assertPrivateGlobal(db, logs, second);
});

test('a durable completed migration marker skips migration but still polls known due orders', async () => {
  const f = fixture({ environment: options.environment, packageName: options.packageName, knownOrderMigrationCursor: null, knownOrderMigrationComplete: true }); let polls = 0;
  const result = await recoverCommercialVoidedPurchases({ ...options, db: f.db, reconcile: async () => emptyVoided, knownOrderMigration: async () => assert.fail('completed migration called'),
    knownOrderRecovery: async input => { polls++; assert.equal(input.limit, 20); return { scanned: 20, reconciled: 4, retryable: false }; } });
  assert.equal(polls, 1); assert.equal(result.knownOrderMigrationScanned, 0); assert.equal(result.knownOrderMigrationComplete, true); assert.equal(result.knownOrdersScanned, 20); assert.equal(result.knownOrdersReconciled, 4); assert.equal(result.retryable, false);
});
