import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { googlePlayOrderRef, purchaseTokenHash, verifyAndGrantPurchase, processRtdnPurchase, reconcileGooglePlayVoidedPurchase, googlePlayStarterAllocations, googlePlayRefundUnitRevoked } from '../../services/google-play-entitlements.js';
import { GOOGLE_PLAY_SKUS } from '../../services/google-play-billing.js';
import { recoveryShardFor } from '../../services/job-shards.js';
import { assertOwnedChild } from '../../services/security-contracts.js';

// Exact server declarations only: never import/start server.js, request ADC,
// contact GCP/Play, or claim this FIFO mock proves emulator contention behavior.
const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
function actualFunction(name) {
  const start = source.search(new RegExp(`^(?:async )?function ${name}\\(`, 'm'));
  const end = source.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, `Actual ${name} declaration required`);
  return source.slice(start, end + 2);
}
globalThis.fetch = async () => assert.fail('LIVE_NETWORK_FORBIDDEN');
const clone = value => value === undefined ? undefined : structuredClone(value);
class SerializedDb {
  constructor() { this.data = new Map(); this.tail = Promise.resolve(); this.reads = []; this.commits = []; this.failCommit = false; }
  snapshot(path) { return { exists: this.data.has(path), data: () => clone(this.data.get(path)) }; }
  collection(path) { return { doc: id => this.doc(`${path}/${id}`) }; }
  doc(path) { return { path, id: path.split('/').at(-1), collection: name => this.collection(`${path}/${name}`), get: async () => this.snapshot(path) }; }
  runTransaction(callback) {
    const run = this.tail.then(async () => {
      const writes = [], reads = [];
      const tx = {
        get: async ref => { assert.equal(writes.length, 0, 'All Firestore reads must precede writes'); reads.push(ref.path); this.reads.push(ref.path); return this.snapshot(ref.path); },
        set: (ref, data, options) => writes.push({ path: ref.path, data: clone(data), merge: options?.merge }),
        update: (ref, data) => { assert.ok(this.data.has(ref.path)); writes.push({ path: ref.path, data: clone(data), merge: true }); },
        create: (ref, data) => writes.push({ path: ref.path, data: clone(data), create: true }),
      };
      const result = await callback(tx);
      if (this.failCommit) throw Error('SYNTHETIC_COMMIT_FAILURE');
      for (const write of writes) if (write.create) assert.equal(this.data.has(write.path), false, 'create must be atomic');
      for (const write of writes) this.data.set(write.path, write.merge ? { ...this.data.get(write.path), ...write.data } : write.data);
      this.commits.push({ reads, writes });
      return result;
    });
    this.tail = run.catch(() => {});
    return run;
  }
}
const pkg = 'com.saintangelsstories.app', oldOrder = 'GPA.SYNTHETIC..0', newOrder = 'GPA.SYNTHETIC..1';
function runtime(environment = 'production') {
  const c = vm.createContext({ crypto, Date, recoveryShardFor, assertOwnedChild, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked,
    process: { env: { GOOGLE_PLAY_PACKAGE_NAME: pkg } }, RUNTIME_ENVIRONMENT: environment,
    STAGING_TEST_CREDITS_ENABLED: false, JOBS_COLLECTION: 'jobs', logEvent: () => {} });
  for (const name of ['billingLedgerRef', 'billingProfileRef', 'readBillingBuckets', 'idempotencyDocId', 'consumeStory', 'refundStory']) vm.runInContext(actualFunction(name), c);
  return c;
}
async function fixture({ environment = 'production' } = {}) {
  const db = new SerializedDb(), uid = 'synthetic-owner', token = 'PRIVATE_SYNTHETIC_TOKEN', tokenHash = purchaseTokenHash(token), c = runtime(environment);
  const profilePath = environment === 'staging' ? `users/${uid}/stagingBilling/profile` : `users/${uid}`;
  const ledgerPath = `users/${uid}/${environment === 'staging' ? 'stagingBilling' : 'billing'}/ledger`;
  db.data.set(`users/${uid}`, { uid, children: [{ id: 'owned-child' }] });
  let raw = { subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems: [{ productId: GOOGLE_PLAY_SKUS.subscription, latestSuccessfulOrderId: oldOrder, expiryTime: '2098-01-01T00:00:00Z' }],
    ...(environment === 'staging' ? { testPurchase: {} } : {}) };
  const playApi = { getSubscription: async () => clone(raw), acknowledgeSubscription: async () => assert.fail('Synthetic receipt already acknowledged') };
  const verify = () => verifyAndGrantPurchase({ db, uid, purchaseToken: token, productId: GOOGLE_PLAY_SKUS.subscription, purchaseType: 'subscription', packageName: pkg, playApi, environment });
  await verify();
  const ledger = () => db.data.get(ledgerPath), profile = () => db.data.get(profilePath);
  ledger().monthlyRemaining = 5; profile().monthlyRemaining = 5; profile().storiesRemaining = 5;
  ledger().starterCredits = 2; profile().starterCredits = 2; ledger().bonusCredits = 3; profile().bonusCredits = 3;
  const orderRef = id => googlePlayOrderRef(db, environment, pkg, id);
  const order = (id = oldOrder) => db.data.get(orderRef(id).path);
  const consume = async (options = {}) => c.consumeStory(uid, {}, db, { jobId: crypto.randomUUID(), ...options });
  const refund = (id, consumed = 'monthlyRemaining', options) => c.refundStory(uid, consumed, db, id, options);
  const voided = (id = oldOrder) => reconcileGooglePlayVoidedPurchase({ db, uid, packageName: pkg, environment,
    classified: { purchaseToken: token, orderId: id, productType: 1, refundType: 1 } });
  const state = value => { raw.subscriptionState = value; };
  const renew = async () => { raw.subscriptionState = 'SUBSCRIPTION_STATE_ACTIVE'; raw.lineItems[0].latestSuccessfulOrderId = newOrder; raw.lineItems[0].expiryTime = '2098-02-01T00:00:00Z'; await verify(); };
  const notify = () => processRtdnPurchase({ db, packageName: pkg, classified: { kind: 'subscription', action: 'on_hold', purchaseToken: token }, playApi, environment });
  return { db, c, uid, tokenHash, consume, refund, voided, ledger, profile, order, orderRef, verify, renew, state, notify, ledgerPath, profilePath, environment };
}
const intent = (f, id) => f.db.data.get(`storyCreditIntents/${id}`);
const marker = (f, id) => f.db.data.get(`creditRefunds/${id}`);
function assertSuppressed(f, id, reason) {
  const record = marker(f, id);
  assert.equal(record.disposition, 'suppressed'); assert.equal(record.reason, reason); assert.equal(record.creditRestored, false);
  assert.equal(Object.hasOwn(record, 'refundedAt'), false); assert.equal(intent(f, id).status, 'refund_suppressed');
  assert.equal(Object.hasOwn(intent(f, id), 'refundedAt'), false);
}
function assertNoBonusClawback(f) { assert.equal(f.ledger().bonusCredits, 3); assert.equal(f.ledger().starterCredits, 2); }

for (const environment of ['production', 'staging']) test(`confirmed current revocation suppresses duplicate refunds in ${environment}`, async () => {
  const f = await fixture({ environment }), debit = await f.consume();
  await f.voided();
  await Promise.all(Array.from({ length: 12 }, () => f.refund(debit.jobId)));
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.profile().monthlyRemaining, 0); assertNoBonusClawback(f);
  assertSuppressed(f, debit.jobId, 'revoked');
  assert.equal([...f.db.data.keys()].filter(path => path.startsWith('creditRefunds/')).length, 1);
});

test('grace/access order never replaces actual monthly source order/token', async () => {
  const f = await fixture(); f.ledger().subscriptionOrderId = newOrder;
  const debit = await f.consume(), receipt = intent(f, debit.jobId);
  assert.equal(receipt.consumedCycle, oldOrder); assert.equal(receipt.consumedTokenHash, f.tokenHash); assert.equal(receipt.packageName, pkg);
  assert.ok(f.db.commits.at(-1).reads.includes(f.orderRef(oldOrder).path));
});

test('delayed old revoked refund never becomes bonus or changes genuine newer renewal', async () => {
  const f = await fixture(), debit = await f.consume(); await f.renew(); f.ledger().monthlyRemaining = 9; f.profile().monthlyRemaining = 9;
  await f.voided(); await f.refund(debit.jobId);
  assert.equal(f.ledger().monthlyRemaining, 9); assert.equal(f.ledger().monthlyCreditOrderId, newOrder); assert.equal(f.ledger().monthlyCreditState, 'active');
  assertNoBonusClawback(f); assertSuppressed(f, debit.jobId, 'revoked');
  assert.ok(f.db.commits.at(-1).reads.includes(f.orderRef(oldOrder).path));
});

test('unrelated newer paid cycle preserves owed non-revoked old unit as bonus exactly once', async () => {
  const f = await fixture(), debit = await f.consume(); await f.renew();
  await Promise.all(Array.from({ length: 10 }, () => f.refund(debit.jobId)));
  assert.equal(f.ledger().monthlyRemaining, 30); assert.equal(f.ledger().bonusCredits, 4); assert.equal(f.profile().bonusCredits, 4);
  assert.equal(intent(f, debit.jobId).status, 'refunded');
});

for (const state of ['SUBSCRIPTION_STATE_ON_HOLD', 'SUBSCRIPTION_STATE_PAUSED']) test(`${state}: failed job is parked once and recovery restores only parked owed balance`, async () => {
  const f = await fixture(), debit = await f.consume(); f.state(state); await f.notify();
  assert.equal(f.ledger().monthlySuspendedRemaining, 4); assert.equal(f.ledger().monthlyCreditState, 'suspended');
  await Promise.all(Array.from({ length: 10 }, () => f.refund(debit.jobId)));
  assert.equal(f.ledger().monthlySuspendedRemaining, 5); assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.profile().monthlyRemaining, 0); assertNoBonusClawback(f);
  f.state('SUBSCRIPTION_STATE_ACTIVE'); await f.verify();
  assert.equal(f.ledger().monthlyRemaining, 5); assert.equal(f.ledger().monthlySuspendedRemaining, 0); assert.equal(f.ledger().monthlyCreditState, 'active');
  await f.refund(debit.jobId); assert.equal(f.ledger().monthlyRemaining, 5);
});

test('parked cap stays bounded without minting spendable bonus or falsely marking refund', async () => {
  const f = await fixture(), debit = await f.consume(); f.ledger().monthlyCreditState = 'suspended'; f.ledger().monthlyRemaining = 0; f.ledger().monthlySuspendedRemaining = 30;
  await assert.rejects(f.refund(debit.jobId), /SUSPENDED_CAP_REVIEW_REQUIRED/);
  assert.equal(f.ledger().monthlySuspendedRemaining, 30); assertNoBonusClawback(f); assert.equal(marker(f, debit.jobId), undefined);
});

test('same-cycle active refunds obey cap30 and existing overflow bonus policy', async () => {
  for (const amount of [4, 29, 30]) {
    const f = await fixture(), debit = await f.consume(); f.ledger().monthlyRemaining = amount; f.profile().monthlyRemaining = amount;
    await Promise.all([f.refund(debit.jobId), f.refund(debit.jobId)]);
    assert.equal(f.ledger().monthlyRemaining, Math.min(30, amount + 1)); assert.equal(f.ledger().bonusCredits, amount === 30 ? 4 : 3);
  }
});

for (const state of ['revoked', 'expired']) test(`private ${state} order overrides stale positive monthly bucket but independent pack can debit`, async () => {
  const f = await fixture(); f.order().state = state;
  const debit = await f.consume(); assert.equal(debit.consumed, 'starterCredits'); assert.equal(f.ledger().monthlyRemaining, 5);
  assert.equal(intent(f, debit.jobId).consumedCycle, null); assert.equal(intent(f, debit.jobId).consumedTokenHash, null);
  await f.refund(debit.jobId, debit.consumed); assertNoBonusClawback(f);
});

for (const state of ['suspended', 'revoked', 'expired']) test(`ledger ${state} never admits stale monthly credits and still admits independent bonus`, async () => {
  const f = await fixture(); f.ledger().monthlyCreditState = state; f.ledger().starterCredits = 0;
  const debit = await f.consume(); assert.equal(debit.consumed, 'bonusCredits'); assert.equal(f.ledger().monthlyRemaining, 5);
});

for (const state of ['partial_review', 'unresolved_void']) test(`${state} blocks monthly debit/refund without pretending confirmed revocation`, async () => {
  const f = await fixture(), debit = await f.consume(); f.order().state = state;
  await assert.rejects(f.refund(debit.jobId), /REFUND_REVIEW_REQUIRED/); assert.equal(marker(f, debit.jobId), undefined); assert.equal(intent(f, debit.jobId).status, 'consumed');
  assert.equal(f.ledger().monthlyRemaining, 4); assertNoBonusClawback(f);
  assert.equal((await f.consume()).consumed, 'starterCredits');
  f.order().state = 'paid'; await f.refund(debit.jobId); assert.equal(f.ledger().monthlyRemaining, 5);
});

test('pending refund-review audit alone is not confirmed and permits owed failed-job restoration', async () => {
  const f = await fixture(), debit = await f.consume();
  f.db.data.set('googlePlayReconciliation/pending-only', { uid: f.uid, orderId: oldOrder, kind: 'refund_review', state: 'review_pending' });
  await f.refund(debit.jobId); assert.equal(f.ledger().monthlyRemaining, 5); assert.equal(marker(f, debit.jobId).refundedAt > 0, true);
});

for (const mode of ['current', 'newer']) test(`expired consumed ${mode} order suppresses restoration and preserves independent paid credits`, async () => {
  const f = await fixture(), debit = await f.consume();
  if (mode === 'newer') await f.renew(); else { f.ledger().monthlyRemaining = 0; f.ledger().monthlyCreditState = 'expired'; }
  f.order().state = 'expired'; await f.refund(debit.jobId); assertSuppressed(f, debit.jobId, 'expired'); assertNoBonusClawback(f);
  assert.equal(f.ledger().monthlyRemaining, mode === 'newer' ? 30 : 0);
});

for (const mode of ['absent-order', 'numeric-same', 'numeric-newer', 'numeric-suspended', 'unknown-revoked']) test(`legacy ${mode} semantics do not guess provider order`, async () => {
  const f = await fixture(), debit = await f.consume(), record = intent(f, debit.jobId);
  delete record.consumedTokenHash; delete record.packageName;
  if (mode === 'absent-order') {
    record.consumedCycle = 'legacy-order-without-receipt'; f.ledger().monthlyCreditOrderId = record.consumedCycle; f.ledger().subscriptionOrderId = record.consumedCycle;
    delete f.ledger().monthlyCreditTokenHash; delete f.ledger().googlePlayPurchaseTokenHash; delete f.profile().googlePlayPurchaseTokenHash;
  } else {
    record.consumedCycle = mode === 'unknown-revoked' ? null : 1000; f.ledger().billingCycleStart = mode === 'numeric-newer' ? 2000 : 1000;
    if (mode === 'numeric-suspended') { f.ledger().monthlyCreditState = 'suspended'; f.ledger().monthlyRemaining = 0; f.ledger().monthlySuspendedRemaining = 4; }
    if (mode === 'unknown-revoked') f.ledger().monthlyCreditState = 'revoked';
  }
  f.db.reads.length = 0;
  if (mode === 'unknown-revoked') { await assert.rejects(f.refund(debit.jobId), /CYCLE_UNRESOLVED/); assert.equal(marker(f, debit.jobId), undefined); }
  else {
    await f.refund(debit.jobId);
    assert.equal(f.ledger().monthlyRemaining, mode === 'numeric-newer' ? 4 : mode === 'numeric-suspended' ? 0 : 5);
    assert.equal(f.ledger().bonusCredits, mode === 'numeric-newer' ? 4 : 3);
    if (mode === 'numeric-suspended') assert.equal(f.ledger().monthlySuspendedRemaining, 5);
  }
  if (mode !== 'absent-order') assert.equal(f.db.reads.some(path => path.startsWith('googlePlayOrders/')), false, 'Never look up numeric/null as a provider order');
});

const mismatchCases = [
  { name: 'intent environment', target: 'intent', change: { environment: 'staging' }, error: /ENVIRONMENT_MISMATCH/ },
  { name: 'intent owner', target: 'intent', change: { uid: 'other-owner' }, error: /OWNER_MISMATCH/ },
  { name: 'intent bucket', target: 'intent', change: { consumed: 'bonusCredits' }, error: /OWNER_MISMATCH/ },
  { name: 'intent token', target: 'intent', change: { consumedTokenHash: purchaseTokenHash('other-token') }, error: /TOKEN_MISMATCH/ },
  { name: 'intent package', target: 'intent', change: { packageName: 'other.package' }, error: /PACKAGE_MISMATCH/ },
  { name: 'order environment', target: 'order', change: { environment: 'staging' }, error: /ENVIRONMENT_MISMATCH/ },
  { name: 'order owner', target: 'order', change: { uid: 'other-owner' }, error: /OWNER_MISMATCH/ },
  { name: 'order token', target: 'order', change: { tokenHash: purchaseTokenHash('other-token') }, error: /TOKEN_MISMATCH/ },
  { name: 'order package', target: 'order', change: { packageName: 'other.package' }, error: /ORDER_MISMATCH/ },
  { name: 'order ID', target: 'order', change: { orderId: newOrder }, error: /ORDER_MISMATCH/ },
  { name: 'ledger environment', target: 'ledger', change: { environment: 'staging' }, error: /ENVIRONMENT_MISMATCH/ },
];
for (const row of mismatchCases) test(`${row.name} mismatch rejects refund atomically`, async () => {
  const f = await fixture(), debit = await f.consume(); Object.assign(row.target === 'intent' ? intent(f, debit.jobId) : row.target === 'order' ? f.order() : f.ledger(), row.change);
  const before = clone(f.ledger()); await assert.rejects(f.refund(debit.jobId), row.error);
  assert.deepEqual(f.ledger(), before); assert.equal(marker(f, debit.jobId), undefined);
});

for (const field of ['environment', 'uid', 'tokenHash', 'packageName']) test(`private order ${field} mismatch rejects debit before writes`, async () => {
  const f = await fixture(); f.order()[field] = field === 'environment' ? 'staging' : 'different-binding';
  const before = clone(f.ledger()), size = f.db.data.size; await assert.rejects(f.consume(), /MISMATCH/);
  assert.deepEqual(f.ledger(), before); assert.equal(f.db.data.size, size);
});

test('bound consumed receipt missing private order is unresolved, not refundable bonus', async () => {
  const f = await fixture(), debit = await f.consume(); await f.renew(); f.db.data.delete(f.orderRef(oldOrder).path);
  await assert.rejects(f.refund(debit.jobId), /ORDER_UNRESOLVED/); assert.equal(f.ledger().monthlyRemaining, 30); assertNoBonusClawback(f);
});

test('missing private current order blocks provider monthly admission while independent packs remain usable', async () => {
  const f = await fixture(); f.db.data.delete(f.orderRef(oldOrder).path);
  assert.equal((await f.consume()).consumed, 'starterCredits'); assert.equal(f.ledger().monthlyRemaining, 5);
});

test('accountDeleted private order suppresses owed credit, including minimal deletion tombstone', async () => {
  for (const minimal of [false, true]) {
    const f = await fixture(), debit = await f.consume();
    f.db.data.set(f.orderRef(oldOrder).path, { uid: null, environment: 'production', packageName: pkg, tokenHash: f.tokenHash, accountDeleted: true, ...(minimal ? {} : { orderId: oldOrder }) });
    await f.refund(debit.jobId); assertSuppressed(f, debit.jobId, 'account_deleted'); assert.equal(f.ledger().monthlyRemaining, 4); assertNoBonusClawback(f);
    assert.equal((await f.consume()).consumed, 'starterCredits');
  }
});

for (const mode of ['tombstone', 'missing-user', 'missing-ledger']) test(`${mode}: refund/debit never resurrect a missing paid account or ledger`, async () => {
  const f = await fixture(), debit = await f.consume();
  if (mode === 'tombstone') f.db.data.set(`accountDeletions/${f.uid}`, { status: 'in_progress' });
  if (mode === 'missing-user') f.db.data.delete(`users/${f.uid}`);
  if (mode === 'missing-ledger') f.db.data.delete(f.ledgerPath);
  const before = clone([...f.db.data]);
  if (mode === 'missing-ledger') await assert.rejects(f.refund(debit.jobId), /LEDGER_MISSING/); else await f.refund(debit.jobId);
  assert.deepEqual([...f.db.data], before); assert.equal(marker(f, debit.jobId), undefined);
  if (mode !== 'missing-ledger') await assert.rejects(f.consume(), /ACCOUNT_DELETING|ACCOUNT_NOT_FOUND/);
});

test('legacy starter refund updates existing root only and does not recreate missing ledger or claw packs', async () => {
  const f = await fixture(); f.db.data.delete(f.ledgerPath);
  await f.refund('synthetic-legacy-starter', 'starterCredits');
  assert.equal(f.profile().starterCredits, 3); assert.equal(f.profile().bonusCredits, 3); assert.equal(f.db.data.has(f.ledgerPath), false);
});

for (const mode of ['done', 'accepted', 'foreign-worker', 'expired-lease', 'completed-intent']) test(`${mode} finalization/lease gate remains before refund mutation`, async () => {
  const f = await fixture(), debit = await f.consume();
  const job = { uid: f.uid, consumed: debit.consumed, environment: 'production', status: 'running', workerId: 'owned-worker', leaseUntil: Date.now() + 60000 };
  if (mode === 'done') job.status = 'done';
  if (mode === 'accepted') job.acceptedResult = { story: 'Synthetic accepted checkpoint' };
  if (mode === 'expired-lease') job.leaseUntil = 1;
  if (mode === 'completed-intent') intent(f, debit.jobId).status = 'completed';
  f.db.data.set(`jobs/${debit.jobId}`, job);
  await assert.rejects(f.refund(debit.jobId, debit.consumed, { expectedWorkerId: mode === 'foreign-worker' ? 'foreign' : 'owned-worker' }), /FINALIZATION_PENDING|LEASE_LOST/);
  assert.equal(f.ledger().monthlyRemaining, 4); assert.equal(marker(f, debit.jobId), undefined);
});

for (const voidFirst of [true, false]) test(`serialized concurrent current void/refund (${voidFirst ? 'void' : 'refund'} commits first) ends zero without resurrection`, async () => {
  const f = await fixture(), debit = await f.consume();
  await Promise.all(voidFirst ? [f.voided(), f.refund(debit.jobId)] : [f.refund(debit.jobId), f.voided()]);
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(f.ledger().monthlySuspendedRemaining, 0); assert.equal(f.ledger().monthlyCreditState, 'revoked'); assertNoBonusClawback(f);
  if (voidFirst) assertSuppressed(f, debit.jobId, 'revoked'); else assert.ok(marker(f, debit.jobId).refundedAt);
  const refundCommit = f.db.commits.find(row => row.writes.some(write => write.path === `creditRefunds/${debit.jobId}`));
  assert.ok(refundCommit.reads.includes(f.orderRef(oldOrder).path)); assert.ok(refundCommit.reads.includes(f.ledgerPath));
});

test('transaction commit failure makes no partial credit/refund marker and actual retry succeeds once', async () => {
  const f = await fixture(), debit = await f.consume(); f.db.failCommit = true;
  await assert.rejects(f.refund(debit.jobId), /COMMIT_FAILURE/); assert.equal(f.ledger().monthlyRemaining, 4); assert.equal(marker(f, debit.jobId), undefined);
  f.db.failCommit = false; await Promise.all([f.refund(debit.jobId), f.refund(debit.jobId)]); assert.equal(f.ledger().monthlyRemaining, 5);
});

test('child ownership/idempotency owner and request gates remain atomic', async () => {
  const f = await fixture(), options = { jobId: crypto.randomUUID(), idempotencyKey: 'synthetic-commercial-idem', requestFingerprint: 'same', childId: 'owned-child' };
  await assert.rejects(f.consume({ ...options, childId: 'foreign-child' }), /CHILD_NOT_OWNED/);
  const results = await Promise.all([f.consume(options), f.consume(options)]);
  assert.equal(results.filter(row => row.reused).length, 1); assert.equal(f.ledger().monthlyRemaining, 4);
  await assert.rejects(f.consume({ ...options, requestFingerprint: 'changed' }), /REQUEST_MISMATCH/);
  await assert.rejects(f.c.consumeStory('foreign-owner', {}, f.db, options), /OWNER_MISMATCH/);
});

for (const invalid of ['', null, false, 0]) test(`explicit invalid environment ${JSON.stringify(invalid)} is never silently production`, async () => {
  for (const target of ['order', 'intent', 'ledger']) {
    const f = await fixture(), debit = await f.consume();
    (target === 'order' ? f.order() : target === 'intent' ? intent(f, debit.jobId) : f.ledger()).environment = invalid;
    await assert.rejects(f.refund(debit.jobId), /ENVIRONMENT_MISMATCH/); assert.equal(marker(f, debit.jobId), undefined);
  }
});

test('missing consumed-cycle provenance cannot refund current provider balance or create a bonus', async () => {
  const f = await fixture();
  await assert.rejects(f.refund('synthetic-missing-intent'), /CYCLE_UNRESOLVED/);
  assert.equal(f.ledger().monthlyRemaining, 5); assertNoBonusClawback(f); assert.equal(marker(f, 'synthetic-missing-intent'), undefined);
});

test('missing provider ledger cannot be recreated through new debit', async () => {
  const f = await fixture(); f.db.data.delete(f.ledgerPath);
  await assert.rejects(f.consume(), /LEDGER_MISSING/); assert.equal(f.db.data.has(f.ledgerPath), false);
});

test('numeric legacy cycle never guesses old revoked private order from a newer renewal', async () => {
  const f = await fixture(), debit = await f.consume(), record = intent(f, debit.jobId);
  record.consumedCycle = 1000; delete record.consumedTokenHash; delete record.packageName;
  await f.renew(); f.ledger().billingCycleStart = 2000; await f.voided();
  f.db.reads.length = 0; await f.refund(debit.jobId);
  assert.equal(f.db.reads.some(path => path.startsWith('googlePlayOrders/')), false);
  assert.equal(f.ledger().monthlyRemaining, 30); assert.equal(f.ledger().bonusCredits, 4);
  assert.equal(marker(f, debit.jobId).disposition, undefined, 'Unknown numeric provenance is not a confirmed old-order revocation');
});

test('confirmed same-cycle ledger revocation suppresses even when private receipt is missing', async () => {
  const f = await fixture(), debit = await f.consume(); f.db.data.delete(f.orderRef(oldOrder).path); f.ledger().monthlyCreditState = 'revoked'; f.ledger().monthlyRemaining = 0;
  assert.equal(await f.refund(debit.jobId), 'suppressed'); assertSuppressed(f, debit.jobId, 'revoked'); assertNoBonusClawback(f);
});

test('a fully fenced monthly bucket without independent credits declines admission without any debit', async () => {
  const f = await fixture(); f.order().state = 'revoked'; f.ledger().starterCredits = 0; f.ledger().bonusCredits = 0;
  const size = f.db.data.size, result = await f.consume();
  assert.equal(result.ok, false); assert.equal(f.ledger().monthlyRemaining, 5); assert.equal(f.db.data.size, size);
});

test('confirmed same-cycle ledger revocation reports revoked, never stale paid order state', async () => {
  const f = await fixture(), debit = await f.consume(); f.ledger().monthlyCreditState = 'revoked'; f.ledger().monthlyRemaining = 0;
  assert.equal(f.order().state, 'paid'); await f.refund(debit.jobId); assertSuppressed(f, debit.jobId, 'revoked');
});

// New proportional cases run the exact production declarations above together
// with the real entitlement service, never a mocked refund/consume callback.
function halfRefundEvidence(orderId = oldOrder) {
  return { orderId, state: 'PARTIALLY_REFUNDED', purchaseToken: 'PRIVATE_SYNTHETIC_TOKEN', lineItems: [{ productId: GOOGLE_PLAY_SKUS.subscription }],
    total: { currencyCode: 'GBP', units: '10', nanos: 0 }, orderHistory: { partialRefundEvents: [{ createTime: '2026-12-28T00:00:00Z', processTime: '2026-12-28T00:00:01Z',
      state: 'PROCESSED_SUCCESSFULLY', refundDetails: { total: { currencyCode: 'GBP', units: '5', nanos: 0 } } }] } };
}
async function partial(f, orderId = oldOrder) {
  return reconcileGooglePlayVoidedPurchase({ db: f.db, uid: f.uid, packageName: pkg, environment: f.environment,
    playApi: { getOrder: async () => halfRefundEvidence(orderId) }, classified: { kind: 'voided', purchaseToken: 'PRIVATE_SYNTHETIC_TOKEN', orderId, productType: 1, refundType: 2 } });
}
test('actual monthly partial permits remaining credits; failed pre-partial jobs restore only proportional valid units once', async () => {
  const f = await fixture(); f.ledger().monthlyRemaining = 10; f.profile().monthlyRemaining = 10;
  const first = await f.consume(), second = await f.consume(); assert.equal(f.ledger().monthlyRemaining, 8);
  assert.equal((await partial(f)).revokedCredits, 4); assert.equal(f.ledger().monthlyRemaining, 4);
  await Promise.all(Array.from({ length: 10 }, () => f.refund(first.jobId))); assert.equal(f.ledger().monthlyRemaining, 5);
  await Promise.all(Array.from({ length: 10 }, () => f.refund(second.jobId))); assert.equal(f.ledger().monthlyRemaining, 5);
  assert.equal(marker(f, second.jobId).reason, 'proportional_refund'); assert.equal(f.order().failedStoryRefundOrdinal, 2);
  const valid = await f.consume(); assert.equal(valid.consumed, 'monthlyRemaining'); await f.refund(valid.jobId); assert.equal(f.ledger().monthlyRemaining, 5);
  await f.verify(); assert.equal(f.ledger().monthlyRemaining, 5); await f.voided(); assert.equal(f.ledger().monthlyRemaining, 0);
  await f.refund(valid.jobId); assert.equal(f.ledger().monthlyRemaining, 0); assertNoBonusClawback(f);
});
for (const partialFirst of [true, false]) test(`actual partial/refund serialized race (${partialFirst ? 'partial' : 'refund'} first) stays bounded and full subsequently ends zero`, async () => {
  const f = await fixture(); const debit = await f.consume();
  await Promise.all(partialFirst ? [partial(f), f.refund(debit.jobId)] : [f.refund(debit.jobId), partial(f)]);
  assert.equal(f.ledger().monthlyRemaining >= 0 && f.ledger().monthlyRemaining <= 3, true); assertNoBonusClawback(f);
  await f.voided(); assert.equal(f.ledger().monthlyRemaining, 0); await f.refund(debit.jobId); assert.equal(f.ledger().monthlyRemaining, 0);
});
test('actual delayed partial on old order cannot alter newer paid monthly bucket or create revoked failed unit', async () => {
  const f = await fixture(); const first = await f.consume(), second = await f.consume(); await f.renew();
  await partial(f); await f.refund(first.jobId); await f.refund(second.jobId);
  assert.equal(f.ledger().monthlyRemaining, 30); assert.equal(f.ledger().bonusCredits, 4); assert.equal(marker(f, second.jobId).reason, 'proportional_refund');
});
async function starterFixture() {
  const f = await fixture(); f.ledger().monthlyRemaining = 0; f.profile().monthlyRemaining = 0;
  f.ledger().starterCredits = 0; f.profile().starterCredits = 0;
  const token = 'PRIVATE_STARTER_TOKEN', starterOrderId = 'GPA.STARTER';
  const product = { productId: GOOGLE_PLAY_SKUS.topup, orderId: starterOrderId, purchaseState: 0, consumptionState: 1, quantity: 4, refundableQuantity: 4 };
  const api = { getProduct: async () => clone(product) };
  await verifyAndGrantPurchase({ db: f.db, uid: f.uid, purchaseToken: token, productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'topup', packageName: pkg, playApi: api });
  const starterVoid = (full = false) => reconcileGooglePlayVoidedPurchase({ db: f.db, uid: f.uid, packageName: pkg, playApi: api,
    classified: { kind: 'voided', purchaseToken: token, orderId: starterOrderId, productType: 2, refundType: full ? 1 : 2 } });
  return { ...f, product, starterVoid, starterOrderId, starterTokenHash: purchaseTokenHash(token) };
}
test('actual starter debit uses private matching FIFO receipt; full void suppresses failed job without touching bonus', async () => {
  const f = await starterFixture(), debit = await f.consume(); assert.equal(debit.consumed, 'starterCredits');
  assert.equal(intent(f, debit.jobId).starterOrderId, f.starterOrderId); assert.equal(intent(f, debit.jobId).starterTokenHash, f.starterTokenHash);
  assert.equal(f.ledger().starterAllocations[0].remaining, 11); await f.starterVoid(true);
  assert.equal(await f.refund(debit.jobId, 'starterCredits'), 'suppressed'); assert.equal(f.ledger().starterCredits, 0); assert.equal(f.ledger().bonusCredits, 3);
  assert.equal(f.ledger().starterAllocations[0].remaining, 0);
});
test('actual starter partial and failed jobs apportion only matching unused credits and preserve valid post-partial units', async () => {
  const f = await starterFixture(), first = await f.consume(), second = await f.consume();
  f.product.refundableQuantity = 2; assert.equal((await f.starterVoid()).revokedCredits, 5); assert.equal(f.ledger().starterCredits, 5);
  await f.refund(first.jobId, 'starterCredits'); await f.refund(second.jobId, 'starterCredits'); assert.equal(f.ledger().starterCredits, 6);
  assert.equal(f.ledger().starterAllocations[0].remaining, 6); assert.equal(marker(f, second.jobId).reason, 'proportional_refund');
  const valid = await f.consume(); await f.refund(valid.jobId, 'starterCredits'); assert.equal(f.ledger().starterCredits, 6);
  await f.starterVoid(); assert.equal(f.ledger().starterCredits, 6); await f.starterVoid(true); assert.equal(f.ledger().starterCredits, 0); assert.equal(f.ledger().bonusCredits, 3);
});
for (const voidFirst of [true, false]) test(`actual starter full/refund race (${voidFirst ? 'void' : 'refund'} first) never resurrects consumed source`, async () => {
  const f = await starterFixture(), debit = await f.consume();
  await Promise.all(voidFirst ? [f.starterVoid(true), f.refund(debit.jobId, 'starterCredits')] : [f.refund(debit.jobId, 'starterCredits'), f.starterVoid(true)]);
  assert.equal(f.ledger().starterCredits, 0); assert.equal(f.ledger().starterAllocations[0].remaining, 0); assert.equal(f.ledger().bonusCredits, 3);
});
test('actual starter private order mismatch refuses debit atomically; no pooled fallback spends wrong source', async () => {
  const f = await starterFixture(); const source = f.db.data.get(f.orderRef(f.starterOrderId).path); source.uid = 'different-owner';
  const before = clone(f.ledger()); await assert.rejects(f.consume(), /STARTER_ORDER_MISMATCH/); assert.deepEqual(f.ledger(), before);
});
