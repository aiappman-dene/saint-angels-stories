import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import test from 'node:test';
import { initializeApp, deleteApp } from 'firebase-admin/app';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { RUNTIME_LIMITS } from '../../config/runtime-limits.js';
import { recoveryShardFor } from '../../services/job-shards.js';
import { normalizeContentLanguage } from '../../public/modules/story-locale.js';
import { assertDocumentId, assertUid, assertOwnedChild } from '../../services/security-contracts.js';
import { controlEverlastingThread } from '../../services/thread-controls.js';
import { googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked } from '../../services/google-play-entitlements.js';
import { startSecurityRulesEmulator } from './helpers/shelf-security-emulator.mjs';

// Do not import server.js: boot creates real clients/dispatchers. Execute exact
// current function source with the production Admin transaction API, on loopback.
const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const sourceSha256 = crypto.createHash('sha256').update(source).digest('hex');
async function settleAll(promises) {
  const outcomes = await Promise.allSettled(promises);
  const failed = outcomes.filter(row => row.status === 'rejected');
  if (failed.length) throw new AggregateError(failed.map(row => row.reason), `${failed.length} actual operations failed`);
  return outcomes.map(row => row.value);
}

function actualFunction(name) {
  const pattern = new RegExp(`(?:async )?function ${name}\\(`);
  const start = source.search(pattern);
  assert.ok(start >= 0, `Production function ${name} is required`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `Production function ${name} has a complete body`);
  return source.slice(start, end + 2);
}
function production(db, overrides = {}) {
  const context = vm.createContext({
    crypto, Date, Math, Number, String, Object, Array, Set, Map, Buffer, console,
    RUNTIME_LIMITS, FieldValue, recoveryShardFor, normalizeContentLanguage,
    assertDocumentId, assertUid, assertOwnedChild, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked,
    STAGING_TEST_CREDITS_ENABLED: false, RUNTIME_ENVIRONMENT: 'production',
    JOBS_COLLECTION: 'jobs', USER_LOCKS_COLLECTION: 'generationLocks',
    INSTANCE_ID: 'synthetic-integration-worker', JOB_LEASE_MS: 300000,
    JOB_STALE_MS: 600000, JOB_HEARTBEAT_MS: 100000,
    jobStore: new Map(), processingJobs: new Set(),
    getFirestoreDb: () => db, logEvent: () => {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    ...overrides,
  });
  for (const name of ['billingLedgerRef', 'billingProfileRef', 'readBillingBuckets', 'ensureSubscriptionFresh', 'idempotencyDocId',
    'consumeStory', 'refundStory', 'createJob', 'claimFirestoreJob', 'resolveJob', 'failJob']) {
    vm.runInContext(actualFunction(name), context, { filename: `actual-server-${name}.js` });
  }
  return context;
}

async function seed(db, uid, values = {}, ledgerValues = values) {
  await db.doc(`users/${uid}`).set({ uid, children: [{ id: 'child-001', name: 'Mira' }], ...values });
  await db.doc(`users/${uid}/billing/ledger`).set({ uid, ...ledgerValues });
}

const ctx = { mode: 'sleepy', length: 'short', cleanName: 'Synthetic', payload: {
  storyInputs: { name: 'Synthetic', age: '7', language: 'en-GB', childId: 'child-001', everlastingStory: false },
  pipeline: { mode: 'sleepy', rawMode: 'sleepy' },
} };

test('EMULATED actual accounting integration: 512 duplicate concurrent admissions and terminal conservation', { timeout: 300000 }, async t => {
  const emulator = await startSecurityRulesEmulator(fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'));
  const oldHost = process.env.FIRESTORE_EMULATOR_HOST;
  // Explicit loopback channel settings, no ADC/credential lookup or live host.
  // The SDK gives FIRESTORE_EMULATOR_HOST precedence over settings.host. Scope
  // the override to synchronous client configuration in this isolated test
  // process, then restore it before any async work or other test can run.
  let app, db;
  try {
    process.env.FIRESTORE_EMULATOR_HOST = emulator.host;
    app = initializeApp({ projectId: emulator.projectId }, `accounting-${crypto.randomUUID()}`);
    db = getFirestore(app);
    db.settings({ host: emulator.host, port: Number(emulator.host.split(':')[1]), ssl: false, ignoreUndefinedProperties: false });
  } finally {
    if (oldHost === undefined) delete process.env.FIRESTORE_EMULATOR_HOST;
    else process.env.FIRESTORE_EMULATOR_HOST = oldHost;
  }
  assert.equal(db._settings.servicePath, emulator.host.split(':')[0]);
  assert.equal(db._settings.port, Number(emulator.host.split(':')[1]));
  assert.equal(db._settings.ssl, false);
  const runTransaction = db.runTransaction.bind(db);
  // Admin SDK requires a host-realm Promise; callback remains exact VM function.
  db.runTransaction = (callback, options) => runTransaction(async tx => await callback(tx), options);
  try {
    const c = production(db);
    console.log(JSON.stringify({ evidence: 'tested_source', serverSourceSha256: sourceSha256, projectId: emulator.projectId, loopback: true }));
    assert.equal((await db.collection('storyIdempotency').limit(1).get()).empty, true,
      'a new private emulator must not inherit prior-pass reservations');
    await t.test('512 concurrently submitted actual debit/create requests charge 256 unique owners once and settle every intent', { timeout: 240000 }, async () => {
      const users = Array.from({ length: 256 }, (_, i) => ({ uid: `concurrent-${i}`, index: i,
        key: `synthetic-idempotency-${i.toString().padStart(4, '0')}`, proposed: [crypto.randomUUID(), crypto.randomUUID()] }));
      for (let offset = 0; offset < users.length; offset += 100) {
        const batch = db.batch();
        for (const user of users.slice(offset, offset + 100)) {
          batch.set(db.doc(`users/${user.uid}`), { uid: user.uid, starterCredits: 2 });
          batch.set(db.doc(`users/${user.uid}/billing/ledger`), { uid: user.uid, starterCredits: 2 });
        }
        await batch.commit();
      }
      let submitted = 0, settled = 0;
      const submissions = users.flatMap(user => user.proposed.map(async proposedJob => {
        submitted++;
        const consumed = await c.consumeStory(user.uid, {}, db, { idempotencyKey: user.key,
          jobId: proposedJob, requestFingerprint: `fixture-${user.index}` });
        assert.equal(consumed.ok, true);
        const jobId = consumed.jobId;
        assert.ok(jobId);
        if (!consumed.reused) await c.createJob({ uid: user.uid, db, consumed: consumed.consumed, ctx,
          jobId, idempotencyKey: user.key, requestFingerprint: `fixture-${user.index}` });
        settled++;
        return { uid: user.uid, jobId, reused: consumed.reused === true };
      }));
      assert.equal(submitted, 512, 'all submissions launched before awaiting any result');
      const results = await settleAll(submissions);
      assert.equal(settled, 512, 'every accepted submission settles, no silent drop');
      assert.equal(results.filter(row => row.reused).length, 256);
      assert.equal(new Set(results.map(row => row.jobId)).size, 256);
      const admittedJobs = await db.collection('jobs').get();
      const admittedIntents = await db.collection('storyCreditIntents').get();
      const reservations = await db.collection('storyIdempotency').get();
      assert.equal(admittedJobs.size, 256);
      assert.equal(admittedIntents.size, 256);
      assert.equal(reservations.size, 256);
      for (const user of users) {
        const duplicate = results.filter(row => row.uid === user.uid);
        assert.equal(duplicate.length, 2);
        assert.equal(duplicate[0].jobId, duplicate[1].jobId);
        assert.equal((await db.doc(`users/${user.uid}`).get()).data().starterCredits, 1);
        assert.equal((await db.doc(`users/${user.uid}/billing/ledger`).get()).data().starterCredits, 1);
      }
      // Real claim + resolve/refund/fail functions. No AI/provider function is
      // invoked: successful story text is a named fixed model-boundary fixture.
      await settleAll(users.map(async user => {
        const jobId = results.find(row => row.uid === user.uid).jobId;
        const claim = await c.claimFirestoreJob(jobId, db);
        assert.equal(claim.claimed, true);
        if (user.index % 2 === 0) {
          await c.resolveJob(jobId, 'Synthetic model-boundary fixture only.', 'Synthetic', db,
            { expectedWorkerId: 'synthetic-integration-worker' });
          await c.resolveJob(jobId, 'Synthetic model-boundary fixture only.', 'Synthetic', db,
            { expectedWorkerId: 'synthetic-integration-worker' });
        } else {
          await Promise.all([c.refundStory(user.uid, 'starterCredits', db, jobId, { expectedWorkerId: 'synthetic-integration-worker' }),
            c.refundStory(user.uid, 'starterCredits', db, jobId, { expectedWorkerId: 'synthetic-integration-worker' })]);
          await c.failJob(jobId, 'synthetic_model_failure', db, { refunded: true, expectedWorkerId: 'synthetic-integration-worker' });
        }
      }));
      const [jobs, intents, refunds] = await Promise.all(['jobs', 'storyCreditIntents', 'creditRefunds'].map(name => db.collection(name).get()));
      assert.equal(jobs.size, 256);
      assert.equal(intents.size, 256);
      assert.equal(refunds.size, 128);
      assert.equal(jobs.docs.filter(doc => doc.data().status === 'done').length, 128);
      assert.equal(jobs.docs.filter(doc => doc.data().status === 'failed').length, 128);
      assert.equal(intents.docs.filter(doc => doc.data().status === 'completed').length, 128);
      assert.equal(intents.docs.filter(doc => doc.data().status === 'refunded').length, 128);
      let remaining = 0;
      for (const user of users) {
        const balance = (await db.doc(`users/${user.uid}`).get()).data().starterCredits;
        const paid = (await db.doc(`users/${user.uid}/billing/ledger`).get()).data().starterCredits;
        assert.equal(balance, user.index % 2 === 0 ? 1 : 2);
        assert.equal(paid, balance);
        remaining += balance;
        const ownedJobs = jobs.docs.filter(doc => doc.data().uid === user.uid);
        const ownedIntents = intents.docs.filter(doc => doc.data().uid === user.uid);
        assert.equal(ownedJobs.length, 1);
        assert.equal(ownedIntents.length, 1);
        assert.equal(ownedJobs[0].id, ownedIntents[0].id);
        assert.equal(ownedJobs[0].data().recoveryShard, recoveryShardFor(ownedJobs[0].id));
        assert.equal(ownedIntents[0].data().recoveryShard, recoveryShardFor(ownedIntents[0].id));
      }
      assert.equal(remaining + 128, 512, 'initial credit = remaining credit + completed paid stories');
      assert.ok(jobs.docs.every(doc => ['done', 'failed'].includes(doc.data().status)), 'no nonterminal orphan jobs');
      assert.ok(intents.docs.every(doc => ['completed', 'refunded'].includes(doc.data().status)), 'no orphan/drop intents');
      console.log(JSON.stringify({ evidence: 'synthetic_accounting_conservation', concurrentSubmissions: 512,
        uniqueDebits: 256, jobs: jobs.size, intents: intents.size, completed: 128, refunded: 128,
        remainingCredits: remaining, initialCredits: 512, liveProviders: 0 }));
    });

    await t.test('calendar expiry cannot grant monthly credits or preserve expired paid access', async () => {
      const uid = 'calendar-expired';
      const initial = { isSubscribed: true, isPremium: true, monthlyRemaining: 6, storiesRemaining: 6, starterCredits: 2,
        subscriptionStartDate: '2020-01-01T00:00:00.000Z', subscriptionEndDate: '2020-02-01T00:00:00.000Z' };
      await seed(db, uid, initial, { monthlyRemaining: 6, starterCredits: 2, billingCycleEnd: 1 });
      await c.ensureSubscriptionFresh(uid, initial, db);
      await c.ensureSubscriptionFresh(uid, initial, db);
      const user = (await db.doc(`users/${uid}`).get()).data();
      const ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
      assert.equal(user.isSubscribed, false);
      assert.equal(user.isPremium, false);
      assert.equal(user.monthlyRemaining, 0);
      assert.equal(user.storiesRemaining, 0);
      assert.equal(ledger.monthlyRemaining, 0);
      assert.equal(user.starterCredits, 2);
      assert.equal(ledger.starterCredits, 2);
    });

    await t.test('actual debit enforces fresh child membership and idempotency owner/fingerprint bindings', async () => {
      const uid = 'binding-owner', otherUid = 'binding-other';
      await seed(db, uid, { starterCredits: 2 });
      await seed(db, otherUid, { starterCredits: 2 });
      const options = { jobId: crypto.randomUUID(), idempotencyKey: 'synthetic-binding-key-unique', requestFingerprint: 'same', childId: 'child-001' };
      await assert.rejects(c.consumeStory(uid, {}, db, { ...options, childId: 'not-owned-child' }), /CHILD_NOT_OWNED/);
      assert.equal((await db.doc(`users/${uid}`).get()).data().starterCredits, 2);
      const accepted = await c.consumeStory(uid, {}, db, options);
      assert.equal(accepted.ok, true);
      await assert.rejects(c.consumeStory(uid, {}, db, { ...options, requestFingerprint: 'changed' }), /IDEMPOTENCY_KEY_REQUEST_MISMATCH/);
      await assert.rejects(c.consumeStory(otherUid, {}, db, options), /IDEMPOTENCY_KEY_OWNER_MISMATCH/);
      assert.equal((await db.doc(`users/${uid}`).get()).data().starterCredits, 1);
      assert.equal((await db.doc(`users/${otherUid}`).get()).data().starterCredits, 2);
      await c.refundStory(uid, accepted.consumed, db, accepted.jobId);
      assert.equal((await db.doc(`users/${uid}`).get()).data().starterCredits, 2);
      assert.equal((await db.doc(`storyCreditIntents/${accepted.jobId}`).get()).data().status, 'refunded');
    });

    await t.test('cross-cycle and full-cap monthly refunds preserve one owed bonus exactly once', async () => {
      for (const changedCycle of [false, true]) {
        const uid = `monthly-refund-${changedCycle}`;
        const jobId = crypto.randomUUID();
        await seed(db, uid, { monthlyRemaining: 1, storiesRemaining: 1, bonusCredits: 2, subscriptionStartDate: 'cycle-a' },
          { monthlyRemaining: 1, bonusCredits: 2, subscriptionOrderId: 'cycle-a' });
        const debit = await c.consumeStory(uid, {}, db, { jobId, idempotencyKey: `monthly-key-${String(changedCycle).padEnd(16, 'x')}`, requestFingerprint: 'same' });
        assert.equal(debit.consumed, 'monthlyRemaining');
        assert.equal((await db.doc(`storyCreditIntents/${jobId}`).get()).data().consumedCycle, 'cycle-a');
        const renewed = changedCycle ? 10 : 30;
        await db.doc(`users/${uid}`).update({ monthlyRemaining: renewed, storiesRemaining: renewed });
        await db.doc(`users/${uid}/billing/ledger`).update({ monthlyRemaining: renewed,
          subscriptionOrderId: changedCycle ? 'cycle-b' : 'cycle-a' });
        await Promise.all(Array.from({ length: 4 }, () => c.refundStory(uid, 'monthlyRemaining', db, jobId)));
        const user = (await db.doc(`users/${uid}`).get()).data();
        const ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
        assert.equal(user.monthlyRemaining, renewed);
        assert.equal(user.storiesRemaining, renewed);
        assert.equal(ledger.monthlyRemaining, renewed);
        assert.equal(user.bonusCredits, 3);
        assert.equal(user.extraStoryCredits, 3);
        assert.equal(ledger.bonusCredits, 3);
        assert.equal((await db.doc(`storyCreditIntents/${jobId}`).get()).data().status, 'refunded');
        assert.equal((await db.collection('creditRefunds').where('uid', '==', uid).get()).size, 1);
      }
    });

    await t.test('staging cannot debit production paid credits or mutate the production root profile', async () => {
      const uid = 'staging-isolation';
      await seed(db, uid, { monthlyRemaining: 5, storiesRemaining: 5, starterCredits: 3, bonusCredits: 2, stagingTestCredits: 4, isPremium: true },
        { monthlyRemaining: 5, starterCredits: 3, bonusCredits: 2, subscriptionOrderId: 'paid-cycle' });
      const beforeUser = (await db.doc(`users/${uid}`).get()).data();
      const beforeLedger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
      const staging = production(db, { RUNTIME_ENVIRONMENT: 'staging', STAGING_TEST_CREDITS_ENABLED: true });
      const debit = await staging.consumeStory(uid, {}, db, { jobId: crypto.randomUUID(), idempotencyKey: 'synthetic-staging-isolation', requestFingerprint: 'same' });
      assert.equal(debit.consumed === 'monthlyRemaining' || debit.consumed === 'starterCredits' || debit.consumed === 'bonusCredits', false,
        'staging cannot spend a real paid production balance');
      assert.deepEqual((await db.doc(`users/${uid}`).get()).data(), beforeUser, 'staging may not mutate production profile, even stagingTestCredits');
      assert.deepEqual((await db.doc(`users/${uid}/billing/ledger`).get()).data(), beforeLedger, 'production paid ledger remains byte-equivalent');
    });

    await t.test('isolated staging paid and test balances debit/refund exactly once without root mirrors', async () => {
      for (const bucket of ['starterCredits', 'stagingTestCredits']) {
        const uid = `staging-own-${bucket}`, jobId = crypto.randomUUID();
        await seed(db, uid, { monthlyRemaining: 8, starterCredits: 5, bonusCredits: 2, isPremium: true },
          { monthlyRemaining: 8, starterCredits: 5, bonusCredits: 2 });
        const beforeUser = (await db.doc(`users/${uid}`).get()).data();
        const beforePaid = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
        await db.doc(`users/${uid}/stagingBilling/profile`).set({ uid, [bucket]: 2 });
        await db.doc(`users/${uid}/stagingBilling/ledger`).set({ uid, [bucket]: 2 });
        const staging = production(db, { RUNTIME_ENVIRONMENT: 'staging', STAGING_TEST_CREDITS_ENABLED: true });
        const debit = await staging.consumeStory(uid, {}, db, { jobId, idempotencyKey: `isolated-${bucket}-synthetic`, requestFingerprint: 'same' });
        assert.equal(debit.ok, true);
        assert.equal(debit.consumed, bucket);
        assert.equal((await db.doc(`users/${uid}/stagingBilling/profile`).get()).data()[bucket], 1);
        await Promise.all([staging.refundStory(uid, bucket, db, jobId), staging.refundStory(uid, bucket, db, jobId)]);
        assert.equal((await db.doc(`users/${uid}/stagingBilling/profile`).get()).data()[bucket], 2);
        assert.equal((await db.doc(`users/${uid}/stagingBilling/ledger`).get()).data()[bucket], 2);
        assert.deepEqual((await db.doc(`users/${uid}`).get()).data(), beforeUser);
        assert.deepEqual((await db.doc(`users/${uid}/billing/ledger`).get()).data(), beforePaid);
        assert.equal((await db.collection('creditRefunds').where('uid', '==', uid).get()).size, 1);
      }
    });

    await t.test('recovery-only actual claim cannot generate without a live owned checkpoint or after refund', async () => {
      const uid = 'recovery-claim-owner', jobId = crypto.randomUUID();
      await seed(db, uid, { starterCredits: 1 });
      const job = db.doc(`jobs/${jobId}`);
      await job.set({ uid, status: 'pending', environment: 'production', recoveryOwner: 'owned-lease', recoveryLeaseUntil: Date.now() + 60000 });
      assert.equal((await c.claimFirestoreJob(jobId, db, { recoveryOnly: true, recoveryLeaseOwner: 'owned-lease' })).claimed, false);
      await job.update({ acceptedResult: { story: 'Synthetic checkpoint' } });
      assert.equal((await c.claimFirestoreJob(jobId, db, { recoveryOnly: true, recoveryLeaseOwner: 'other-lease' })).claimed, false);
      assert.equal((await c.claimFirestoreJob(jobId, db)).claimed, false);
      await db.doc(`creditRefunds/${jobId}`).set({ uid, consumed: 'starterCredits', refundedAt: Date.now() });
      assert.equal((await c.claimFirestoreJob(jobId, db, { recoveryOnly: true, recoveryLeaseOwner: 'owned-lease' })).claimed, false);
      await db.doc(`creditRefunds/${jobId}`).delete();
      assert.equal((await c.claimFirestoreJob(jobId, db, { recoveryOnly: true, recoveryLeaseOwner: 'owned-lease' })).claimed, true);
      await c.resolveJob(jobId, 'Synthetic checkpoint', 'Synthetic', db, { expectedWorkerId: 'synthetic-integration-worker' });
      assert.equal((await job.get()).data().status, 'done');
    });

    await t.test('thread reset/delete block accepted checkpoint after lock expiry and succeed only after terminal completion', async () => {
      const uid = 'thread-control-checkpoint';
      const jobId = crypto.randomUUID(), childId = 'child-001';
      await seed(db, uid);
      const thread = db.doc(`users/${uid}/children/${childId}/everlastingThread/current`);
      await thread.set({ childId, chapterCount: 7, coreCanon: { coreDream: 'Stable' }, pendingChapter: { jobId } });
      await db.doc(`generationLocks/${uid}`).set({ uid, jobId, expiresAt: 1 });
      await db.doc(`jobs/${jobId}`).set({ uid, status: 'running', environment: 'production', leaseUntil: 1,
        acceptedResult: { story: 'synthetic accepted checkpoint' } });
      for (const action of ['reset', 'delete']) {
        await assert.rejects(controlEverlastingThread({ db, uid, childId, action }), /STORY_GENERATION_IN_PROGRESS/);
        assert.equal((await thread.get()).data().chapterCount, 7);
        assert.equal((await thread.get()).data().coreCanon.coreDream, 'Stable');
      }
      await db.doc(`jobs/${jobId}`).update({ status: 'done', acceptedResult: null });
      const reset = await controlEverlastingThread({ db, uid, childId, action: 'reset' });
      assert.equal(reset.thread.chapterCount, 0);
      assert.equal((await thread.get()).data().coreCanon, undefined);
      await controlEverlastingThread({ db, uid, childId, action: 'delete' });
      assert.equal((await thread.get()).exists, false);
    });
  } finally {
    await db.terminate();
    await deleteApp(app);
    await emulator.cleanup();
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, oldHost, 'synchronous client setup restores inherited emulator environment');
  }
});
