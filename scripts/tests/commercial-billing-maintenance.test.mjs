import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recoverCommercialVoidedPurchases } from '../../services/commercial-billing-maintenance.js';
import { runInternalRecovery } from '../../services/internal-operations.js';

const now = Date.UTC(2026, 11, 29, 12);
const options = { environment: 'production', packageName: 'com.saintangelsstories.app', enabled: true, rtdnEnabled: true, limit: 100, now, emit() {} };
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
    calls++; assert.equal(input.limit, 100); assert.equal(input.budgetMs, 25000); assert.equal(input.startTimeMillis, now - 29 * 86400000); assert.equal(input.endTimeMillis, now); return complete;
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
