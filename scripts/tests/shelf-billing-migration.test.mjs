import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { GOOGLE_PLAY_SKUS, billingRecoveryShard, eventIdFor, classifyRtdnEvent } from '../../services/google-play-billing.js';
import { purchaseTokenHash, googlePlayOrderRef } from '../../services/google-play-entitlements.js';
import { migrateGooglePlayProviderActions, migrateGooglePlayRtdnFailedEvents, recordFailedRtdnEvent, recoverGooglePlayBilling, migrateGooglePlayKnownOrderRefundChecks } from '../../services/billing-recovery.js';
import { runMigrationCli, parseMigrationArgs, validateMigrationInputs, assertMigrationGates, assertMigrationSource } from '../migrate-google-play-recovery.mjs';

// Deliberately local: serial, atomic fake transactions enforce reads-before-
// writes. This is not a Firestore emulator or a Google Play integration test.
class MemoryDb {
  constructor() { this.data = new Map(); this.queue = Promise.resolve(); this.queries = []; this.writes = []; this.beforeCommit = null; }
  snapshot(key) { const value = this.data.get(key); return { exists: value !== undefined, data: () => value === undefined ? undefined : structuredClone(value) }; }
  collection(path) { return this.query(path); }
  query(path, limit = Infinity, after = null) {
    return { doc: id => ({ key: `${path}/${id}`, get: async () => this.snapshot(`${path}/${id}`) }),
      orderBy: field => { assert.equal(field, '__name__'); return this.query(path, limit, after); },
      limit: value => this.query(path, value, after), startAfter: value => this.query(path, limit, value),
      get: async () => {
        this.queries.push({ path, limit, after });
        return { docs: [...this.data].filter(([key]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/'))
          .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).filter(([key]) => after === null || key.slice(path.length + 1) > after)
          .slice(0, limit).map(([key]) => ({ id: key.slice(path.length + 1), data: () => this.snapshot(key).data() })) };
      } };
  }
  runTransaction(callback) {
    const job = this.queue.then(async () => {
      const writes = [];
      const tx = { get: async ref => { assert.equal(writes.length, 0, 'transaction read after write'); return this.snapshot(ref.key); },
        set: (ref, value, opts = {}) => writes.push({ key: ref.key, value: structuredClone(value), merge: opts.merge }),
        create: (ref, value) => writes.push({ key: ref.key, value: structuredClone(value), create: true }) };
      const result = await callback(tx);
      if (this.beforeCommit) await this.beforeCommit(writes);
      for (const item of writes) if (item.create && this.data.has(item.key)) throw Error('ALREADY_EXISTS');
      for (const item of writes) this.data.set(item.key, item.merge ? { ...this.data.get(item.key), ...item.value } : item.value);
      this.writes.push(...writes); return result;
    });
    this.queue = job.catch(() => {}); return job;
  }
}
const pkg = 'com.saintangelsstories.app', commit = 'a'.repeat(40), now = 1_000_000;
const blockedDb = { collection() { assert.fail('disabled function accessed DB'); } };
const migrationOptions = { enabled: true, environment: 'production', packageName: pkg, now, sourceCommit: commit };
function legacy({ db = new MemoryDb(), name = 'normal', environment = 'production', kind = 'subscription', code = kind === 'topup' ? 1 : 2, owner = true, sourcePatch = {} } = {}) {
  const token = `LOCAL_PRIVATE_TOKEN_${name}`, uid = `local-owner-${name}`, tokenHash = purchaseTokenHash(token);
  const notification = { version: '1.0', packageName: pkg, eventTimeMillis: '12345' };
  if (kind === 'subscription') notification.subscriptionNotification = { version: '1.0', notificationType: code, purchaseToken: token };
  if (kind === 'topup') notification.oneTimeProductNotification = { version: '1.0', notificationType: code, purchaseToken: token, sku: GOOGLE_PLAY_SKUS.topup };
  if (kind === 'voided') notification.voidedPurchaseNotification = { purchaseToken: token, orderId: 'GPA.LOCAL', productType: 1, refundType: 1 };
  if (kind === 'refund_review') notification.pendingRefundReviewNotification = { purchaseToken: token, orderId: 'GPA.LOCAL' };
  const messageId = `local-message-${name}`, eventId = eventIdFor(messageId, notification), key = `rtdnFailedEvents/${eventId}`;
  const evidence = { eventId, messageId, notification, error: `original private failure ${token}`, updatedAt: 123, ...sourcePatch };
  db.data.set(key, structuredClone(evidence));
  if (owner) db.data.set(`googlePlayPurchaseTokens/${tokenHash}`, { uid, environment, tokenHash, packageName: pkg,
    productId: kind === 'topup' ? GOOGLE_PLAY_SKUS.topup : GOOGLE_PLAY_SKUS.subscription });
  db.data.set(`users/${uid}`, { starterCredits: 9, monthlyRemaining: 7 });
  return { db, key, eventId, tokenHash, token, uid, evidence,
    source: () => db.data.get(key), owner: () => db.data.get(`googlePlayPurchaseTokens/${tokenHash}`),
    retry: () => db.data.get(`googlePlayRtdnRetries/${environment}-${eventId}`) };
}
function provider({ db = new MemoryDb(), name = 'provider', environment = 'production', state = 'pending', attempts = 3 } = {}) {
  const token = `LOCAL_PROVIDER_TOKEN_${name}`, tokenHash = purchaseTokenHash(token), uid = `local-${name}`;
  const actionKey = `${tokenHash}-consume`, grantKey = `grant-${tokenHash}`, key = `googlePlayProviderActions/${actionKey}`;
  const owner = { uid, environment, tokenHash, packageName: pkg, productId: GOOGLE_PLAY_SKUS.topup };
  const grant = { uid, environment, tokenHash, productId: GOOGLE_PLAY_SKUS.topup, action: 'grant', credits: 3 };
  db.data.set(`googlePlayPurchaseTokens/${tokenHash}`, owner);
  db.data.set(`googlePlayEntitlements/${grantKey}`, grant);
  db.data.set(key, { uid, tokenHash, purchaseToken: token, packageName: pkg, productId: GOOGLE_PLAY_SKUS.topup,
    kind: 'consume', grantEventKey: grantKey, state, attempts, nextAttemptAt: 2_000_000, leaseId: 'original-lease', leaseUntil: 3_000_000 });
  db.data.set(`users/${uid}`, { starterCredits: 8 });
  return { db, key, actionKey, uid, token, tokenHash, owner, grant, action: () => db.data.get(key) };
}
const migrateLegacy = f => migrateGooglePlayRtdnFailedEvents({ db: f.db, ...migrationOptions });
const migrateProvider = f => migrateGooglePlayProviderActions({ db: f.db, ...migrationOptions });
const assertOriginal = f => { const { recoveryMigration, ...original } = f.source(); assert.deepEqual(original, f.evidence); };
const retryRows = db => [...db.data].filter(([key]) => key.startsWith('googlePlayRtdnRetries/'));

test('both migrations default disabled, require literal boolean, and reject unsafe page bounds before DB access', async () => {
  for (const migrate of [migrateGooglePlayProviderActions, migrateGooglePlayRtdnFailedEvents]) {
    for (const enabled of [undefined, false, 'true', 'false', 1, {}, null]) assert.equal((await migrate({ db: blockedDb, enabled })).disabled, true);
    for (const bad of [{ limit: 0 }, { limit: 101 }, { limit: '1' }, { after: '' }, { after: 'bad/path' }, { now: NaN }, { sourceCommit: 'bad' }, { environment: 'dev' }]) {
      await assert.rejects(migrate({ db: blockedDb, ...migrationOptions, ...bad }), /INVALID/);
    }
  }
});

for (const kind of ['subscription', 'topup']) test(`baseline ${kind}: classify actual legacy shape and derive owner/environment from token registry`, async () => {
  const f = legacy({ kind });
  const before = structuredClone([...f.db.data].filter(([key]) => !key.startsWith('rtdnFailedEvents/')));
  const result = await migrateLegacy(f), retry = f.retry();
  assert.equal(result.migrated, 1); assert.equal(result.scanned, 1); assert.equal(result.nextCursor, null);
  assert.equal(retry.state, 'pending'); assert.equal(retry.attempts, 0); assert.equal(retry.environment, 'production');
  assert.equal(retry.uid, f.uid); assert.equal(retry.tokenHash, f.tokenHash); assert.equal(retry.packageName, pkg);
  assert.deepEqual(retry.classified, classifyRtdnEvent(f.evidence.notification));
  assert.equal(retry.recoveryShard, billingRecoveryShard(`production-${f.eventId}`));
  assert.equal(retry.lastError, 'LEGACY_RTDN_FAILURE'); assert.equal(retry.recoveryMigration.sourceCommit, commit);
  assertOriginal(f);
  assert.deepEqual([...f.db.data].filter(([key]) => !key.startsWith('rtdnFailedEvents/') && !key.startsWith('googlePlayRtdnRetries/')), before);
  assert.doesNotMatch(JSON.stringify(result), /LOCAL_PRIVATE_TOKEN|local-owner|original private failure|purchaseToken|notification/);
  assert.ok(f.db.writes.every(w => w.key.startsWith('rtdnFailedEvents/') || w.key.startsWith('googlePlayRtdnRetries/')));
});

for (const missing of ['owner', 'uid', 'environment', 'packageName', 'productId']) test(`legacy missing authoritative ${missing}: review only, no guessed environment/UID or replay`, async () => {
  const f = legacy({ owner: missing !== 'owner' });
  if (missing !== 'owner') delete f.owner()[missing];
  await migrateLegacy(f);
  assert.equal(f.source().recoveryMigration.status, 'review_required'); assert.equal(retryRows(f.db).length, 0);
  assert.equal(f.source().environment, undefined); assert.equal(f.source().uid, undefined); assertOriginal(f);
});

for (const mismatch of ['package', 'product', 'uid', 'environment', 'hash']) test(`legacy ${mismatch} association conflict retains evidence and cannot queue a retry`, async () => {
  const f = legacy({ kind: 'topup' });
  if (mismatch === 'package') f.owner().packageName = 'other.package';
  if (mismatch === 'product') f.owner().productId = GOOGLE_PLAY_SKUS.subscription;
  if (mismatch === 'uid') { f.evidence.uid = 'not-owner'; f.source().uid = 'not-owner'; }
  if (mismatch === 'environment') { f.evidence.environment = 'production'; f.source().environment = 'production'; f.owner().environment = 'staging'; }
  if (mismatch === 'hash') f.owner().tokenHash = 'wrong';
  await migrateLegacy(f);
  assert.equal(f.source().recoveryMigration.status, 'review_required'); assert.equal(retryRows(f.db).length, 0); assertOriginal(f);
});

test('legacy foreign environment remains untouched; staging requires explicit authoritative staging registry', async () => {
  const f = legacy({ environment: 'staging' });
  assert.equal((await migrateLegacy(f)).results[0].outcome, 'foreign_environment'); assert.deepEqual(f.source(), f.evidence);
  const result = await migrateGooglePlayRtdnFailedEvents({ db: f.db, ...migrationOptions, environment: 'staging' });
  assert.equal(result.migrated, 1); assert.equal(f.retry().environment, 'staging'); assertOriginal(f);
});

for (const kind of ['voided']) test(`legacy ${kind} is durable review_required; financial policy is not silently resolved`, async () => {
  const f = legacy({ kind }); await migrateLegacy(f);
  assert.equal(f.retry().state, 'pending'); assert.equal(f.retry().reason, 'legacy_migration');
  assert.equal(f.source().recoveryMigration.status, 'migrated'); assert.equal(f.retry().recoveryAt, 0);
  assertOriginal(f); assert.equal(f.db.data.get(`users/${f.uid}`).monthlyRemaining, 7);
});

for (const action of [2, 3]) test(`disputed/canceled/rewarded topup ${action} stays review_required with unchanged credits`, async () => {
  const f = legacy({ kind: 'topup', code: action });
  await migrateLegacy(f); assert.equal(f.retry().state, action === 2 ? 'pending' : 'review_required'); assert.equal(f.retry().reason, action === 2 ? 'legacy_migration' : 'financial_policy_pending'); assertOriginal(f);
});

test('malformed, unsupported, multiple-kind, or tampered event payloads never queue provider work', async () => {
  for (const mutate of [f => { f.source().eventId = 'wrong'; }, f => { f.source().notification.packageName = 'wrong.package'; },
    f => { f.source().notification.subscriptionNotification.notificationType = 999; }, f => { f.source().notification.testNotification = {}; },
    f => { f.source().messageId = null; }, f => { delete f.source().notification.subscriptionNotification.purchaseToken; }]) {
    const f = legacy(); mutate(f); const evidence = structuredClone(f.source()); await migrateLegacy(f);
    const { recoveryMigration, ...retained } = f.source();
    assert.equal(recoveryMigration.status, 'review_required'); assert.deepEqual(retained, evidence); assert.equal(retryRows(f.db).length, 0);
  }
});

test('legacy page scan is <=100, resumes using document cursor and commits idempotently', async () => {
  const db = new MemoryDb(); for (let i = 0; i < 107; i++) legacy({ db, name: `page-${i}` });
  const first = await migrateGooglePlayRtdnFailedEvents({ db, ...migrationOptions, limit: 100 });
  assert.equal(first.scanned, 100); assert.ok(first.nextCursor); assert.equal(retryRows(db).length, 100);
  const second = await migrateGooglePlayRtdnFailedEvents({ db, ...migrationOptions, limit: 100, after: first.nextCursor });
  assert.equal(second.scanned, 7); assert.equal(second.nextCursor, null); assert.equal(retryRows(db).length, 107);
  const before = structuredClone([...db.data]), writes = db.writes.length;
  await migrateGooglePlayRtdnFailedEvents({ db, ...migrationOptions, now: now + 10 });
  assert.deepEqual([...db.data], before); assert.equal(db.writes.length, writes);
  assert.ok(db.queries.every(q => q.limit <= 100));
});

for (const state of ['pending', 'in_flight', 'complete', 'canceled', 'review_required']) test(`existing durable ${state} retry preserves attempts, backoff, lease and terminal evidence byte-for-byte`, async () => {
  const f = legacy();
  const recorded = await recordFailedRtdnEvent({ db: f.db, eventId: f.eventId, classified: classifyRtdnEvent(f.evidence.notification), packageName: pkg, environment: 'production', now });
  const key = `googlePlayRtdnRetries/${recorded.eventKey}`, row = f.db.data.get(key);
  Object.assign(row, { state, attempts: 7, nextAttemptAt: now + 99, recoveryAt: now + 100, leaseId: 'current-worker', leaseUntil: now + 60000 });
  if (state === 'complete' || state === 'canceled') row.classified = null;
  const before = structuredClone(row); await migrateLegacy(f);
  assert.deepEqual(f.db.data.get(key), before); assert.equal(f.source().recoveryMigration.status, 'existing'); assertOriginal(f);
});

test('conflicting durable retry cannot be overwritten by legacy migration', async () => {
  const f = legacy(); await recordFailedRtdnEvent({ db: f.db, eventId: f.eventId, classified: classifyRtdnEvent(f.evidence.notification), packageName: pkg, environment: 'production' });
  f.retry().payloadHash = 'mismatch'; const before = structuredClone(f.retry()); await migrateLegacy(f);
  assert.deepEqual(f.retry(), before); assert.equal(f.source().recoveryMigration.reason, 'legacy_retry_conflict'); assertOriginal(f);
});

test('legacy source retry metadata and live lease are retained, never reset to attempt zero', async () => {
  const f = legacy({ sourcePatch: { attempts: 5, state: 'in_flight', nextAttemptAt: 7777777, leaseId: 'legacy-live', leaseUntil: 8888888 } });
  await migrateLegacy(f);
  assert.equal(f.retry().attempts, 5); assert.equal(f.retry().state, 'in_flight'); assert.equal(f.retry().nextAttemptAt, 7777777);
  assert.equal(f.retry().leaseUntil, 8888888); assert.equal(f.retry().leaseId, 'legacy-live'); assert.equal(f.retry().recoveryAt, 8888888); assertOriginal(f);
});

test('legacy max attempts and invalid attempt metadata become review; deleted/superseded owners never queue active retries', async () => {
  for (const mode of ['max', 'invalid', 'deleted', 'superseded']) {
    const f = legacy({ name: mode, sourcePatch: mode === 'max' ? { attempts: 8 } : mode === 'invalid' ? { attempts: '2' } : {} });
    if (mode === 'deleted') f.db.data.set(`accountDeletions/${f.uid}`, { status: 'complete' });
    if (mode === 'superseded') f.owner().supersededBy = 'newer-hash';
    await migrateLegacy(f);
    if (mode === 'invalid') assert.equal(retryRows(f.db).length, 0);
    else assert.equal(f.retry().state, mode === 'max' ? 'review_required' : 'canceled');
    assertOriginal(f);
  }
});

test('source marker and target retry creation are atomic under injected local commit failure', async () => {
  const f = legacy(); f.db.beforeCommit = () => { throw Error('LOCAL_COMMIT_FAILURE'); };
  await assert.rejects(migrateLegacy(f), /LOCAL_COMMIT_FAILURE/);
  assert.deepEqual(f.source(), f.evidence); assert.equal(retryRows(f.db).length, 0);
  f.db.beforeCommit = null; assert.equal((await migrateLegacy(f)).migrated, 1);
});

for (const environment of ['production', 'staging']) test(`provider missing environment/UID derives ${environment} only from durable owner+grant`, async () => {
  const f = provider({ environment }); delete f.action().uid;
  const before = structuredClone(f.action());
  assert.equal((await migrateGooglePlayProviderActions({ db: f.db, ...migrationOptions, environment })).migrated, 1);
  assert.equal(f.action().uid, f.uid); assert.equal(f.action().environment, environment);
  for (const key of ['attempts', 'nextAttemptAt', 'leaseId', 'leaseUntil', 'purchaseToken']) assert.deepEqual(f.action()[key], before[key]);
  const data = structuredClone([...f.db.data]), writes = f.db.writes.length;
  await migrateGooglePlayProviderActions({ db: f.db, ...migrationOptions, environment, now: now + 100 });
  assert.deepEqual([...f.db.data], data); assert.equal(f.db.writes.length, writes);
});

test('provider wholly untagged legacy receipt is quarantined instead of invented production provenance', async () => {
  const f = provider(); delete f.owner.environment; delete f.grant.environment;
  const before = structuredClone(f.action()); await migrateProvider(f);
  assert.equal(f.action().environment, undefined); assert.equal(f.action().state, 'review_required');
  assert.equal(f.action().recoveryMigration.reason, 'migration_environment_unresolved');
  for (const key of ['attempts', 'nextAttemptAt', 'leaseId', 'leaseUntil', 'purchaseToken']) assert.deepEqual(f.action()[key], before[key]);
});

test('provider explicit owner OR grant environment suffices only with matching durable package/product/owner receipt', async () => {
  for (const missing of ['owner', 'grant']) {
    const f = provider(); delete (missing === 'owner' ? f.owner : f.grant).environment;
    assert.equal((await migrateProvider(f)).migrated, 1); assert.equal(f.action().environment, 'production');
  }
});

for (const mutation of ['owner', 'grant', 'package', 'product', 'env_conflict', 'uid_conflict', 'token']) test(`provider ${mutation} mismatch quarantines while retaining original retry/lease/token evidence`, async () => {
  const f = provider();
  if (mutation === 'owner') f.db.data.delete(`googlePlayPurchaseTokens/${f.tokenHash}`);
  if (mutation === 'grant') f.db.data.delete(`googlePlayEntitlements/${f.action().grantEventKey}`);
  if (mutation === 'package') delete f.owner.packageName;
  if (mutation === 'product') f.grant.productId = 'other';
  if (mutation === 'env_conflict') f.grant.environment = 'staging';
  if (mutation === 'uid_conflict') f.action().uid = 'not-owner';
  if (mutation === 'token') f.action().purchaseToken = 'wrong-token';
  const before = structuredClone(f.action()); await migrateProvider(f);
  assert.equal(f.action().state, 'review_required');
  for (const key of ['attempts', 'nextAttemptAt', 'leaseId', 'leaseUntil', 'purchaseToken']) assert.deepEqual(f.action()[key], before[key]);
  assert.equal(f.db.data.get(`users/${f.uid}`).starterCredits, 8);
});

test('provider migration preserves active lease, persisted recovery schedule, max retries and deleted-account evidence', async () => {
  for (const mode of ['active', 'pending', 'max', 'deleted']) {
    const f = provider({ state: mode === 'active' ? 'in_flight' : 'pending', attempts: mode === 'max' ? 8 : 4 });
    if (mode === 'deleted') f.db.data.set(`accountDeletions/${f.uid}`, { status: 'completed' });
    f.action().recoveryAt = 9_000_000; const before = structuredClone(f.action()); await migrateProvider(f);
    assert.equal(f.action().state, mode === 'max' ? 'review_required' : mode === 'deleted' ? 'canceled' : before.state);
    assert.equal(f.action().recoveryAt, mode === 'max' || mode === 'deleted' ? 0 : 9_000_000);
    for (const key of ['attempts', 'nextAttemptAt', 'leaseId', 'leaseUntil', 'purchaseToken']) assert.deepEqual(f.action()[key], before[key]);
  }
});

test('provider pages are bounded/cursor-resumable and never rewrite foreign explicit environment', async () => {
  const db = new MemoryDb(); for (let i = 0; i < 7; i++) provider({ db, name: `provider-${i}` });
  const foreign = provider({ db, name: 'foreign', environment: 'staging' }); foreign.action().environment = 'staging';
  const before = structuredClone(foreign.action()); let after = null, count = 0;
  do { const page = await migrateGooglePlayProviderActions({ db, ...migrationOptions, limit: 3, after }); count += page.scanned; after = page.nextCursor; } while (after);
  assert.equal(count, 8); assert.deepEqual(foreign.action(), before); assert.ok(db.queries.every(q => q.limit === 3));
});

const cliArgs = ['--apply', '--enable', '--source', 'legacy-rtdn', '--environment', 'production', '--project', 'local-project', '--package', pkg, '--expected-commit', commit, '--limit', '10'];
const cliEnv = { GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED: 'true', GOOGLE_PLAY_BILLING_ENABLED: 'true', GOOGLE_PLAY_RTDN_ENABLED: 'true', STORY_ENVIRONMENT: 'production', GOOGLE_PLAY_PACKAGE_NAME: pkg };

test('default CLI dry plan is fully local and does not load runtime or authenticate', async () => {
  const result = await runMigrationCli({ assertSpend: () => assert.fail('dry plan spend guard'), assertSource: () => assert.fail('dry plan source'), loadRuntime: () => assert.fail('dry plan network import') });
  assert.equal(result.dryRun, true); assert.equal(result.cloudOperationsExecuted, false); assert.equal(result.pageLimit, 100);
});

test('actual executable stays dry by default and refuses apply while spend-locked before credential setup', () => {
  const script = fileURLToPath(new URL('../migrate-google-play-recovery.mjs', import.meta.url));
  const env = { ...process.env, ...cliEnv, ALLOW_BILLABLE_CLOUD_OPERATIONS: 'true', GOOGLE_APPLICATION_CREDENTIALS: '/does-not-exist/SECRET.json' };
  const dry = spawnSync(process.execPath, [script], { env, encoding: 'utf8' }); assert.equal(dry.status, 0); assert.equal(JSON.parse(dry.stdout).dryRun, true);
  const locked = spawnSync(process.execPath, [script, ...cliArgs], { env, encoding: 'utf8' });
  // This regression is deliberately dated: the real clock must stay enforced.
  if (Date.now() < Date.parse('2027-01-26T00:00:00Z')) { assert.equal(locked.status, 2); assert.equal(locked.stderr.trim(), 'CLOUD_SPEND_LOCKED'); }
  else assert.equal(locked.status, 2); // clean-source/input authorization still required
  assert.doesNotMatch(locked.stderr, /SECRET|credential|token|firebase|ENOENT/);
});

test('apply spend failure happens before source, auth, DB, or any runtime/module loader', async () => {
  const order = [];
  await assert.rejects(runMigrationCli({ args: cliArgs, env: cliEnv, assertSpend() { order.push('spend'); throw Error('CLOUD_SPEND_LOCKED'); },
    assertSource() { assert.fail('source before spend'); }, loadRuntime() { assert.fail('runtime before spend'); } }), /CLOUD_SPEND_LOCKED/);
  assert.deepEqual(order, ['spend']);
});

test('apply explicit enable/billing/RTDN/environment/project gates all refuse before runtime setup', async () => {
  for (const patch of [{ GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED: 'false' }, { GOOGLE_PLAY_BILLING_ENABLED: 'false' }, { GOOGLE_PLAY_RTDN_ENABLED: 'false' },
    { STORY_ENVIRONMENT: undefined }, { STORY_ENVIRONMENT: 'staging' }, { GOOGLE_PLAY_PACKAGE_NAME: 'other.package' },
    { GOOGLE_CLOUD_PROJECT: 'wrong-project' }, { FIRESTORE_EMULATOR_HOST: 'localhost:8080' }]) {
    await assert.rejects(runMigrationCli({ args: cliArgs, env: { ...cliEnv, ...patch }, assertSpend() {}, assertSource() { assert.fail('source before gates'); }, loadRuntime() { assert.fail('runtime before gates'); } }), /GOOGLE_PLAY_MIGRATION_/);
  }
  assert.throws(() => assertMigrationGates({ ...parseMigrationArgs(cliArgs), enable: 'true' }, cliEnv), /EXPLICIT_ENABLE_REQUIRED/);
  assert.throws(() => assertMigrationGates({ ...parseMigrationArgs(cliArgs), enable: false }, cliEnv), /EXPLICIT_ENABLE_REQUIRED/);
});

test('CLI bounds, missing explicit inputs, duplicate options and source-commit mismatch fail before runtime', async () => {
  for (const args of [['--unknown'], ['--apply', '--apply'], ['--limit', '-1'], ['--limit', '1.5'], ['--source'], ['--environment', 'production', '--environment', 'staging']]) assert.throws(() => parseMigrationArgs(args), /INPUT_INVALID/);
  for (const patch of [{ limit: 101 }, { environment: 'dev' }, { expectedCommit: 'HEAD' }, { project: '' }, { packageName: '' }, { after: 'bad/path' }, { source: 'all' }]) assert.throws(() => validateMigrationInputs({ ...parseMigrationArgs(cliArgs), ...patch }), /INPUT_INVALID/);
  assert.throws(() => assertMigrationSource('0'.repeat(40)), /SOURCE_MISMATCH/);
  const root = fileURLToPath(new URL('../..', import.meta.url));
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const dirty = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal'], { cwd: root, encoding: 'utf8' }).trim();
  if (dirty) assert.throws(() => assertMigrationSource(head), /SOURCE_DIRTY/);
  else assert.equal(assertMigrationSource(head), undefined);
  await assert.rejects(runMigrationCli({ args: cliArgs, env: cliEnv, assertSpend() {}, assertSource() { throw Error('GOOGLE_PLAY_MIGRATION_SOURCE_MISMATCH'); }, loadRuntime() { assert.fail('must not import'); } }), /SOURCE_MISMATCH/);
});

test('future entrypoint runs exactly one bounded actual local migration and closes runtime without logging private data', async () => {
  const f = legacy(), order = [];
  const result = await runMigrationCli({ args: cliArgs, env: cliEnv,
    assertSpend() { order.push('spend'); }, assertSource(value) { assert.equal(value, commit); order.push('source'); },
    async loadRuntime(options) { order.push('runtime'); assert.equal(options.limit, 10);
      return { db: f.db, async migrate(input) { order.push('migrate'); assert.equal(input.sourceCommit, commit); return migrateGooglePlayRtdnFailedEvents(input); }, async close() { order.push('close'); } }; } });
  assert.deepEqual(order, ['spend', 'source', 'runtime', 'migrate', 'close']); assert.equal(result.scanned, 1); assert.equal(result.nextCursor, null);
  assert.equal(f.db.queries.length, 1); assert.equal(f.retry().state, 'pending'); assert.doesNotMatch(JSON.stringify(result), /LOCAL_PRIVATE_TOKEN|local-owner|notification|error/);
});

test('future CLI closes runtime on migration failure and does not expose unsafe legacy cursor', async () => {
  let closed = false;
  await assert.rejects(runMigrationCli({ args: cliArgs, env: cliEnv, assertSpend() {}, assertSource() {}, loadRuntime: async () => ({ db: {}, migrate: async () => { throw Error('LOCAL_FAILURE'); }, close: async () => { closed = true; } }) }), /LOCAL_FAILURE/);
  assert.equal(closed, true);
  const result = await runMigrationCli({ args: cliArgs, env: cliEnv, assertSpend() {}, assertSource() {}, loadRuntime: async () => ({ db: {}, migrate: async () => ({ scanned: 1, migrated: 0, results: [], nextCursor: 'private-email@example.invalid' }), close: async () => {} }) });
  assert.equal(result.nextCursor, null); assert.equal(result.cursorRequiresPrivateReview, true); assert.doesNotMatch(JSON.stringify(result), /private-email/);
});

test('CLI imports only local guard and Node modules before authorization; real clock cannot be overridden by CLI', () => {
  const text = fs.readFileSync(new URL('../migrate-google-play-recovery.mjs', import.meta.url), 'utf8');
  const staticImports = text.split('\n').filter(line => /^import /.test(line));
  assert.ok(staticImports.every(line => /from '(node:[^']+|\.\/assert-cloud-spend-authorized\.mjs)'/.test(line)));
  assert.match(text, /assertSpend\(\);\s*validateMigrationInputs\(options\);\s*assertMigrationGates\(options, env\);\s*assertSource\(options.expectedCommit\);\s*const runtime = await loadRuntime\(options\)/);
  assert.throws(() => parseMigrationArgs(['--now', '2099-01-01']), /INPUT_INVALID/);
});

for (const failing of ['provider', 'rtdn']) for (const synchronous of [false, true]) test(`combined billing drains other executor before safe ${failing} ${synchronous ? 'sync' : 'async'} failure`, async () => {
  let release, started = 0, finished = false, returned = false;
  const gate = new Promise(resolve => { release = resolve; });
  const slow = async () => { started++; await gate; finished = true; return { results: [] }; };
  const fail = synchronous ? () => { started++; throw Error('PRIVATE token uid provider URL'); } : async () => { started++; throw Error('PRIVATE token uid provider URL'); };
  const promise = recoverGooglePlayBilling({ environment: 'production', shard: 0, enabled: true, rtdnEnabled: true,
    providerRecovery: failing === 'provider' ? fail : slow, rtdnRecovery: failing === 'rtdn' ? fail : slow,
    emit: () => assert.fail('no partial success alert') });
  const observed = promise.then(() => { returned = true; }, error => { returned = true; assert.equal(error.message, 'GOOGLE_PLAY_BILLING_RECOVERY_FAILED'); });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(started, 2); assert.equal(returned, false); assert.equal(finished, false);
  release(); await observed; assert.equal(finished, true); assert.equal(returned, true);
});

test('combined billing consumes both rejected executor promises and leaves no unhandled rejection', async () => {
  const unhandled = []; const capture = reason => unhandled.push(reason); process.on('unhandledRejection', capture);
  try {
    await assert.rejects(recoverGooglePlayBilling({ providerRecovery: async () => { throw Error('PRIVATE_A'); }, rtdnRecovery: async () => { await new Promise(resolve => setImmediate(resolve)); throw Error('PRIVATE_B'); } }), /^Error: GOOGLE_PLAY_BILLING_RECOVERY_FAILED$/);
    await new Promise(resolve => setImmediate(resolve)); assert.equal(unhandled.length, 0);
  } finally { process.off('unhandledRejection', capture); }
});


test('competing local legacy migrations atomically create one retry and retain one stable source marker', async () => {
  const f = legacy(); const pages = await Promise.all(Array.from({ length: 20 }, () => migrateLegacy(f)));
  assert.equal(retryRows(f.db).length, 1); assert.equal(pages.filter(p => p.migrated === 1).length, 1);
  assert.equal(f.retry().attempts, 0); assert.equal(f.db.writes.filter(w => w.create).length, 1); assertOriginal(f);
});

test('legacy recoveryAt persists independently from due/lease evidence and malformed lease metadata is quarantined', async () => {
  const f = legacy({ sourcePatch: { attempts: 2, nextAttemptAt: 1_234_567, recoveryAt: 2_345_678 } });
  await migrateLegacy(f); assert.equal(f.retry().recoveryAt, 2_345_678); assert.equal(f.retry().nextAttemptAt, 1_234_567); assertOriginal(f);
  for (const sourcePatch of [{ state: 'in_flight', leaseUntil: now + 5000 }, { state: 'pending', leaseId: 'live-worker', leaseUntil: now + 5000 },
    { attempts: -1 }, { recoveryAt: '123' }, { nextAttemptAt: -1 }]) {
    const bad = legacy({ sourcePatch }); await migrateLegacy(bad);
    assert.equal(bad.source().recoveryMigration.status, 'review_required'); assert.equal(retryRows(bad.db).length, 0); assertOriginal(bad);
  }
});

for (const missing of ['owner', 'grant']) test(`staging provider ${missing} environment missing stays review rather than conflicting with runtime compatibility`, async () => {
  const f = provider({ environment: 'staging' }); delete (missing === 'owner' ? f.owner : f.grant).environment;
  await migrateGooglePlayProviderActions({ db: f.db, ...migrationOptions, environment: 'staging' });
  assert.equal(f.action().state, 'review_required'); assert.equal(f.action().environment, undefined);
  assert.equal(f.action().recoveryMigration.reason, 'migration_environment_unresolved');
});

test('provider existing terminal review cannot become pending, and completed action can retain null token without receipt fabrication', async () => {
  for (const state of ['complete', 'canceled', 'review_required']) {
    const f = provider({ state, attempts: 7 }); if (state !== 'review_required') f.action().purchaseToken = null;
    const before = structuredClone(f.action()); await migrateProvider(f);
    assert.equal(f.action().state, state); assert.equal(f.action().recoveryAt, 0);
    for (const key of ['attempts', 'leaseId', 'leaseUntil', 'nextAttemptAt', 'purchaseToken']) assert.deepEqual(f.action()[key], before[key]);
  }
});

test('provider package input scopes migration and quarantine retains the original reason', async () => {
  const f = provider(); const before = structuredClone(f.action());
  const foreign = await migrateGooglePlayProviderActions({ db: f.db, ...migrationOptions, packageName: 'other.application' });
  assert.equal(foreign.results[0].outcome, 'foreign_package'); assert.deepEqual(f.action(), before);
  delete f.owner.environment; delete f.grant.environment; f.action().reason = 'original_retry_reason';
  await migrateProvider(f); assert.equal(f.action().recoveryMigration.originalReason, 'original_retry_reason');
});

test('provider-actions CLI source also invokes one actual bounded local page under the full gate order', async () => {
  const f = provider(); const args = [...cliArgs]; args[args.indexOf('legacy-rtdn')] = 'provider-actions';
  const result = await runMigrationCli({ args, env: { ...cliEnv, GOOGLE_PLAY_RTDN_ENABLED: 'false' }, assertSpend() {}, assertSource() {},
    loadRuntime: async () => ({ db: f.db, migrate: migrateGooglePlayProviderActions, close: async () => {} }) });
  assert.equal(result.source, 'provider-actions'); assert.equal(result.migrated, 1); assert.equal(f.action().environment, 'production'); assert.equal(f.db.queries.length, 1);
});


test('legacy Firestore map key reordering preserves the original server event ID while validating current notification shape', async () => {
  const f = legacy();
  const sorted = value => value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, sorted(value[key])])) : value;
  f.source().notification = sorted(f.source().notification);
  assert.notEqual(eventIdFor(f.source().messageId, f.source().notification), f.eventId, 'fixture must model baseline insertion-order hash changing after map serialization');
  const original = structuredClone(f.source());
  const result = await migrateLegacy(f); assert.equal(result.migrated, 1); assert.equal(f.retry().eventId, f.eventId);
  const { recoveryMigration, ...retained } = f.source(); assert.deepEqual(retained, original);
});


test('legacy pending review with invented purchaseToken remains quarantined; current schema uses pendingRefundToken and order registry', async () => {
  const f = legacy({ kind: 'refund_review' }); await migrateLegacy(f);
  assert.equal(f.retry(), undefined); assert.equal(f.source().recoveryMigration.status, 'review_required');
  assert.equal(f.source().recoveryMigration.reason, 'legacy_payload_invalid_or_unsupported'); assertOriginal(f);
});


test('validated legacy financial-policy-only terminal retry resumes through durable outbox, without resetting attempts or integrity reviews', async () => {
  for (const reason of ['financial_policy_pending', 'integrity_failure', 'max_attempts']) {
    const f = legacy({ kind: 'voided', sourcePatch: { recoveryMigration: { version: 1, status: 'review_required', reason: 'financial_policy_pending' } } });
    const classified = classifyRtdnEvent(f.evidence.notification);
    const recorded = await recordFailedRtdnEvent({ db: f.db, eventId: f.eventId, classified, packageName: pkg });
    Object.assign(f.retry(), { state: 'review_required', reason, attempts: reason === 'max_attempts' ? 8 : 2, nextAttemptAt: 500, recoveryAt: 0, leaseId: null, leaseUntil: 0 });
    await migrateLegacy(f);
    assert.equal(f.retry().state, reason === 'financial_policy_pending' ? 'pending' : 'review_required');
    assert.equal(f.retry().attempts, reason === 'max_attempts' ? 8 : 2);
    assert.equal(f.source().recoveryMigration.status, reason === 'financial_policy_pending' ? 'migrated' : 'existing');
    assert.equal(recorded.eventKey, `production-${f.eventId}`);
  }
});

test('known-order financial check migration is one bounded idempotent page with durable owner and no financial/provider mutation', async () => {
  const f = legacy();
  const orderId = 'GPA.LEGACY', ref = googlePlayOrderRef(f.db, 'production', pkg, orderId);
  f.db.data.set(ref.key, { uid: f.uid, tokenHash: f.tokenHash, packageName: pkg, productId: GOOGLE_PLAY_SKUS.subscription, orderId, state: 'partial_review' });
  const options = { db: f.db, ...migrationOptions };
  const result = await migrateGooglePlayKnownOrderRefundChecks(options);
  assert.equal(result.migrated, 1); assert.equal(f.db.data.get(ref.key).refundCheckState, 'active'); assert.equal(f.db.data.get(ref.key).refundCheckAt, 0);
  assert.equal(f.db.data.get(ref.key).environment, 'production'); assert.equal(f.db.data.get(`users/${f.uid}`).monthlyRemaining, 7);
  const before = structuredClone([...f.db.data]); await migrateGooglePlayKnownOrderRefundChecks(options); assert.deepEqual([...f.db.data], before);
  assert.ok(f.db.queries.every(q => q.limit <= 100));
  assert.equal((await migrateGooglePlayKnownOrderRefundChecks({ db: blockedDb })).disabled, true);
});
