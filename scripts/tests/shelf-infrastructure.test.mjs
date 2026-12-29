import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { readConfig, validateConfig, validateSecurity, assertApprovals, validateCommerce, fingerprint, verifyProof, PROOF_CHECKS, schedulerJobs, serviceEnvironment, gcloudPlan } from '../../infra/shelf/config.mjs';
import { collectPendingJobSnapshot, publishPendingJobSnapshot } from '../../infra/shelf/queue-observer.mjs';
import { monitoringResources } from '../../infra/shelf/monitoring.mjs';
import { upsertQueue, upsertSchedulers, applySecurity, applyMonitoring, enableCommerce, getOrMissing } from '../../infra/shelf/apply.mjs';
import { preflight, parseArgs } from '../shelf-preflight.mjs';
import { validateProofRunner } from '../../infra/shelf/cutover.mjs';
import { createHash } from 'node:crypto';

const repo = path.resolve(import.meta.dirname, '../..');
const template = () => readConfig(path.join(repo, 'infra/shelf/environments.json'));
const sha = '2f'.repeat(20);
const sha1 = '0123456789abcdef0123456789abcdef01234567';
const sha256 = '0123456789abcdef'.repeat(4);
function temporary(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-infra-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
function approvedConfig() {
  const c = template(); c.approvedCommit = sha; c.image = `${c.region}-docker.pkg.dev/${c.projectId}/shelf/api@sha256:${sha256}`;
  c.notificationChannel = `projects/${c.projectId}/notificationChannels/123`; c.monitoringOwnerEmail = 'owner@saintangelsstories.com';
  for (const key of Object.keys(c.approvals)) c.approvals[key] = true;
  for (const [environment, e] of Object.entries(c.environments)) { e.apiUrl = `https://api-${environment}-hash.a.run.app`; e.workerUrl = `https://worker-${environment}-hash.a.run.app`; e.schedulerServiceAccount = `shelf-${environment}-scheduler@${c.projectId}.iam.gserviceaccount.com`; e.replayServiceAccount = `shelf-${environment}-operator@${c.projectId}.iam.gserviceaccount.com`; }
  Object.assign(c.security, { firebaseAndroidAppId: `1:${c.projectNumber}:android:abcdef0123`, playAppSigningSha1: [sha1], playAppSigningSha256: [sha256], androidApiKeyResource: `projects/${c.projectNumber}/locations/global/keys/native`, webApiKeyResource: `projects/${c.projectNumber}/locations/global/keys/webview`, webAllowedReferrers: ['https://localhost/*', 'https://saintangelsstories.com/*'], registrationProof: 'owner/Play-console-app-signing-record', webCompatibilityProof: 'proof/native-webview-restricted-keys' });
  return c;
}
function fakeCloud(handler) {
  const calls = [];
  return { calls, async request(method, url, body) { calls.push({ method, url, body }); return handler(method, url, body); } };
}
function missing() { const e = new Error('missing'); e.status = 404; throw e; }

// Cloud tools are executable traps, never actual SDKs/network. Template generation
// and locked applies cannot even attempt authentication or read-only cloud calls.
test('all infrastructure entrypoints default dry-run and locked apply invokes zero external cloud tools', t => {
  const dir = temporary(t); const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  const record = path.join(dir, 'calls');
  for (const name of ['gcloud', 'firebase', 'docker', 'curl', 'gh']) fs.writeFileSync(path.join(bin, name), '#!/bin/sh\nprintf "%s\\n" "$0 $*" >> "$CLOUD_TRAP"\nexit 93\n', { mode: 0o700 });
  const env = { PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir, CLOUD_TRAP: record, NOW: '2099-01-01', EXPORT_DATE: '2099-01-01', ALLOW_BILLABLE_CLOUD_OPERATIONS: 'false' };
  const run = (cmd, args, extra = {}) => spawnSync(cmd, args, { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8', timeout: 15000 });
  for (const [cmd, args, extra] of [
    ['bash', ['scripts/deploy-shelf-ready.sh', '--output', path.join(dir, 'plan')], {}],
    ['node', ['scripts/shelf-preflight.mjs'], {}],
    ['bash', ['scripts/stage-production-monitoring.sh'], { SHELF_READY_CONFIG: path.join(repo, 'infra/shelf/environments.json'), MONITORING_OUTPUT_DIR: path.join(dir, 'monitoring') }],
    ['bash', ['scripts/backup-firestore-daily.sh'], {}],
  ]) { const r = run(cmd, args, extra); assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /DRY RUN/); }
  for (const args of [['--apply'], ['--apply', '--commerce']]) { const r = run('bash', ['scripts/deploy-shelf-ready.sh', ...args]); assert.notEqual(r.status, 0); assert.match(r.stderr, /CLOUD_SPEND_LOCKED|CLOUD_BUDGET_APPROVAL_REQUIRED/); }
  assert.equal(fs.existsSync(record), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'plan/staging-scheduler.json'))).length, 130);
});

test('template review is explicit but complete inputs and approvals fail closed', () => {
  assert.equal(validateConfig(template(), { complete: false }).schemaVersion, 1);
  assert.throws(() => validateConfig(template()), /approvedCommit/);
  assert.doesNotThrow(() => validateConfig(approvedConfig()));
  const c = approvedConfig(); c.approvals.iamReviewed = false;
  assert.throws(() => assertApprovals(c), /iamReviewed/);
  assert.throws(() => validateCommerce(approvedConfig()), /explicit owner approval/);
});

test('config rejects min>0, oversized worker concurrency/queue, swapped routing, mutable images and scheduler/replay identity reuse', () => {
  const mutations = [
    c => c.environments.production.workerBounds.minInstances = 1,
    c => c.environments.production.workerBounds.concurrency = 80,
    c => c.environments.production.queueBounds.maxConcurrentDispatches = 100,
    c => c.environments.production.queue = 'story-generation-staging',
    c => c.environments.production.workerUrl = c.environments.staging.workerUrl,
    c => c.image = c.image.replace(/@sha256:.+/, ':latest'),
    c => c.environments.production.schedulerServiceAccount = c.environments.production.runtimeServiceAccount,
    c => c.environments.production.replayServiceAccount = c.environments.production.schedulerServiceAccount,
    c => c.environments.production.workerUrl += '/internal/recovery/run',
  ];
  for (const mutation of mutations) { const c = approvedConfig(); mutation(c); assert.throws(() => validateConfig(c), /SHELF_CONFIG/); }
});

test('fingerprints and platform key restrictions require actual shaped owner input without attestation bypass', () => {
  assert.equal(fingerprint(sha1, 20), '01:23:45:67:89:AB:CD:EF:01:23:45:67:89:AB:CD:EF:01:23:45:67');
  for (const invalid of ['AA'.repeat(20), 'not-a-certificate', 'AB:12', sha256]) assert.throws(() => fingerprint(invalid, 20));
  for (const mutation of [s => s.playAppSigningSha256 = [], s => s.androidApiKeyResource = s.webApiKeyResource, s => s.webAllowedReferrers = ['*'], s => s.apiTargets.push('generativelanguage.googleapis.com'), s => s.registrationProof = 'TODO']) { const c = approvedConfig(); mutation(c.security); assert.throws(() => validateSecurity(c)); }
});

test('scheduler creates independent story and billing executors for every shard and separate snapshot, never replay', () => {
  const c = approvedConfig();
  for (const environment of ['staging', 'production']) {
    const jobs = schedulerJobs(c, environment); assert.equal(jobs.length, 130); assert.equal(new Set(jobs.map(j => j.id)).size, 130);
    const bodies = jobs.map(j => JSON.parse(Buffer.from(j.httpTarget.body, 'base64')));
    for (const executor of ['story-recovery', 'billing-outbox']) assert.deepEqual(bodies.filter(b => b.executor === executor).map(b => b.recoveryShard), Array.from({ length: 64 }, (_, i) => i));
    assert.equal(bodies.filter(b => b.executor === 'queue-snapshot').length, 1);
    assert.deepEqual(bodies.filter(b => b.executor === 'billing-voided'), [{ environment, executor: 'billing-voided', limit: 100 }]);
    for (const j of jobs) { assert.equal(j.httpTarget.httpMethod, 'POST'); assert.equal(j.httpTarget.uri, `${c.environments[environment].workerUrl}/internal/recovery/run`); assert.equal(j.httpTarget.oidcToken.audience, c.environments[environment].workerUrl); assert.equal(j.httpTarget.oidcToken.serviceAccountEmail, c.environments[environment].schedulerServiceAccount); assert.equal(j.attemptDeadline, '180s'); assert.doesNotMatch(JSON.stringify(j), /replay|dlq/i); }
  }
});

test('service config preserves strict Auth/AppCheck, Flash/helper budget defaults, billing false and min0 with independent API/worker bounds', () => {
  const c = approvedConfig();
  for (const environment of ['staging', 'production']) {
    for (const role of ['api', 'worker']) {
      const vars = serviceEnvironment(c, environment, role);
      assert.equal(vars.APP_ENV, environment); assert.equal(vars.STORY_ENVIRONMENT, environment);
      assert.equal(vars.REQUIRE_AUTH_FOR_AI_ROUTES, 'true'); assert.equal(vars.REQUIRE_APP_CHECK, 'true');
      assert.equal(vars.GOOGLE_PLAY_BILLING_ENABLED, 'false'); assert.equal(vars.GOOGLE_PLAY_RTDN_ENABLED, 'false');
      assert.equal(vars.GOOGLE_CLOUD_LOCATION, 'global');
      assert.equal(vars.GEMINI_MODEL, 'gemini-3.5-flash');
      assert.equal(vars.GEMINI_HELPER_MODEL, 'gemini-3.5-flash-lite');
      assert.equal(vars.AI_STORY_MAX_GBP, '0.10');
      assert.equal(vars.AI_STORY_BUDGET_POLICY, 'warning_only');
      assert.equal(vars.AI_GBP_PER_USD, '0.85');
      assert.equal(vars.AI_PRICE_VALID_UNTIL, '2027-01-26');
      assert.equal(vars.RECOVERY_REPLAY_SERVICE_ACCOUNT, c.environments[environment].replayServiceAccount); assert.equal(vars.STORY_QUEUE_ENABLED, 'true');
    }
    const deploy = gcloudPlan(c, environment, '/tmp/fixture').filter(a => a[0] === 'run' && a[1] === 'deploy'); assert.equal(deploy.length, 2);
    for (const args of deploy) { assert.ok(args.includes('--min=0')); assert.ok(args.includes('--min-instances=0')); assert.ok(args.includes('--max=3')); assert.ok(args.includes('--cpu-throttling')); assert.ok(args.includes('--cpu=1')); assert.doesNotMatch(args.join(' '), /--source|builds submit/); }
    assert.ok(deploy[0].includes('--concurrency=3')); assert.ok(deploy[0].includes('--timeout=180s')); assert.ok(deploy[0].includes('--invoker-iam-check')); assert.ok(deploy[1].includes('--concurrency=40')); assert.ok(deploy[1].includes('--timeout=195s'));
  }
});

test('all environment examples match shelf model/budget defaults and keep billing and RTDN disabled', () => {
  const vars = serviceEnvironment(approvedConfig(), 'staging', 'worker');
  const keys = ['GOOGLE_CLOUD_LOCATION', 'GEMINI_MODEL', 'GEMINI_HELPER_MODEL', 'AI_STORY_MAX_GBP', 'AI_STORY_BUDGET_POLICY', 'AI_GBP_PER_USD', 'AI_PRICE_VALID_UNTIL', 'REQUIRE_AUTH_FOR_AI_ROUTES', 'GOOGLE_PLAY_BILLING_ENABLED', 'GOOGLE_PLAY_RTDN_ENABLED'];
  for (const file of ['.env.example', 'deploy.env.example', 'local.env.example']) {
    const source = fs.readFileSync(path.join(repo, file), 'utf8');
    const entries = source.split('\n').filter(line => /^[A-Z_]+=/.test(line)).map(line => { const separator = line.indexOf('='); return [line.slice(0, separator), line.slice(separator + 1)]; });
    const example = Object.fromEntries(entries);
    for (const key of keys) {
      assert.equal(entries.filter(([name]) => name === key).length, 1, `${file}: unique ${key}`);
      assert.equal(example[key], vars[key], `${file}: ${key}`);
    }
    assert.match(source, /Explicit budgeting estimate only, not market FX or a provider GBP invoice rate/);
    assert.match(source, /Per-story 10p and shared per-user UTC month GBP 3\/30 are warning targets only/);
    assert.match(source, /Failed\/refunded\/retried work retains full allocation; no cost-target admission rejection/);
    assert.match(source, /Full 32768-input planning\/writer\/critic\/polish\/recritic: GBP 0\.12776996 at FX \.85/);
    assert.doesNotMatch(source, /BLOCKED:|monthly allocation ceiling|fit 5\.5p/);
  }
});

test('snapshot queries all64 shards under bounded concurrency and returns actual oldest durable pending job age', async () => {
  const calls = []; let inFlight = 0; let peak = 0;
  const result = await collectPendingJobSnapshot({ environment: 'staging', now: 2000000, concurrency: 4, queryOldestPending: async query => { calls.push(query); peak = Math.max(peak, ++inFlight); await new Promise(r => setImmediate(r)); inFlight--; return [0, 63].includes(query.recoveryShard) ? { environment: 'staging', recoveryShard: query.recoveryShard, status: 'pending', createdAt: query.recoveryShard === 63 ? 1000 : 1000000 } : null; } });
  assert.equal(calls.length, 64); assert.ok(peak <= 4); assert.ok(calls.every(q => q.limit === 1 && q.environment === 'staging')); assert.equal(new Set(calls.map(q => q.recoveryShard)).size, 64);
  assert.equal(result.oldestPendingJobAgeSeconds, 1999); assert.equal(result.snapshotComplete, true); assert.equal(result.sampledShards, 64); assert.equal(result.event, 'queue.snapshot'); assert.equal(result.observedAt, new Date(2000000).toISOString()); assert.equal('oldestTaskAgeSeconds' in result, false);
});

test('empty snapshots emit age0 heartbeat, partial/foreign/future/error reads never emit success', async () => {
  const emitted = []; const opts = { environment: 'production', now: 5000, queryOldestPending: async () => null };
  await publishPendingJobSnapshot(opts, record => emitted.push(record)); assert.equal(emitted.length, 1); assert.equal(emitted[0].oldestPendingJobAgeSeconds, 0);
  for (const queryOldestPending of [async () => { throw new Error('INDEX_NOT_READY'); }, async () => ({ environment: 'staging', recoveryShard: 0, status: 'pending', createdAt: 1 }), async ({ recoveryShard }) => ({ environment: 'production', recoveryShard, status: 'pending', createdAt: 6000 })]) await assert.rejects(publishPendingJobSnapshot({ ...opts, queryOldestPending }, record => emitted.push(record)));
  assert.equal(emitted.filter(record => record.event === 'queue.snapshot').length, 1);
  const failures = emitted.filter(record => record.event === 'queue.snapshot_failed'); assert.equal(failures.length, 3);
  for (const record of failures) { assert.equal(record.snapshotComplete, false); assert.equal(record.severity, 'ERROR'); assert.equal(record.environment, 'production'); assert.doesNotMatch(JSON.stringify(record), /INDEX_NOT_READY|createdAt/); }
});

test('monitoring covers exact queue depth and complete-snapshot freshness plus independent scheduler failures', () => {
  const c = approvedConfig();
  for (const environment of ['staging', 'production']) {
    const r = monitoringResources(c, environment); assert.equal(r.metrics.length, 2); assert.equal(r.deliveryProven, false);
    assert.equal(r.metrics[1].metricDescriptor.valueType, 'DISTRIBUTION'); assert.equal(r.metrics[1].valueExtractor, 'EXTRACT(jsonPayload.oldestPendingJobAgeSeconds)'); assert.equal(r.metrics[1].metricDescriptor.unit, 's'); assert.ok(r.metrics[1].bucketOptions.explicitBuckets.bounds.includes(900));
    const byId = Object.fromEntries(r.policies.map(p => [p.userLabels.policy_id, p]));
    for (const id of ['api-5xx', 'worker-5xx', 'api-latency', 'worker-latency', 'queue-depth', 'pending-oldest-age', 'snapshot-missing', 'scheduler-error', 'refund-pending', 'recovery-error', 'billing-outbox-error', 'terminal-archive', 'story-cost-warning']) assert.ok(byId[id], id);
    assert.equal(byId['story-cost-warning'].severity, 'WARNING');
    assert.match(byId['story-cost-warning'].conditions[0].conditionMatchedLog.filter, /jsonPayload.event="story.cost_warning"/);
    assert.match(byId['story-cost-warning'].documentation.content, /warning targets, not spending caps/);
    assert.match(byId['story-cost-warning'].documentation.content, /No automatic deletion, shutdown or financial mutation/);
    assert.match(byId['snapshot-missing'].conditions[0].conditionAbsent.filter, new RegExp(`shelf_${environment}_queue_snapshot`)); assert.equal(byId['snapshot-missing'].conditions[0].conditionAbsent.duration, '900s');
    assert.match(byId['pending-oldest-age'].conditions[0].conditionMatchedLog.filter, /oldestPendingJobAgeSeconds>900/); assert.match(r.metrics[0].filter, /snapshotComplete=true AND jsonPayload.sampledShards=64/);
    assert.doesNotMatch(JSON.stringify(r), /cloudtasks.googleapis.com\/queue\/oldest|task_attempt_delays/);
    for (const p of r.policies) assert.deepEqual(p.notificationChannels, [c.notificationChannel]);
  }
});

test('queue REST create/update uses documented retry duration fields and never creates fictional DLQ', async () => {
  const c = approvedConfig();
  const create = fakeCloud(method => method === 'GET' ? missing() : {}); await upsertQueue(create, c, 'production');
  const request = create.calls.find(call => call.method === 'POST'); assert.ok(request); assert.equal(request.body.retryConfig.maxRetryDuration, '1800s'); assert.equal(request.body.retryConfig.minBackoff, '1s'); assert.equal('maxBurstSize' in request.body.rateLimits, false); assert.doesNotMatch(JSON.stringify(create.calls), /dlq|deadLetter/i);
  const update = fakeCloud(method => method === 'GET' ? { state: 'RUNNING' } : {}); await upsertQueue(update, c, 'production'); assert.ok(update.calls.some(call => call.method === 'PATCH' && call.url.includes('updateMask=')));
  const paused = fakeCloud(() => ({ state: 'PAUSED' })); await assert.rejects(upsertQueue(paused, c, 'production'), /NOT_RUNNING/); assert.equal(paused.calls.length, 1);
  const rerouted = fakeCloud(() => ({ state: 'RUNNING', httpTarget: { uriOverride: { host: 'foreign-worker.run.app' } } })); await assert.rejects(upsertQueue(rerouted, c, 'production'), /ROUTING_OVERRIDE/); assert.equal(rerouted.calls.length, 1);
  const denied = fakeCloud(() => { const e = new Error('denied'); e.status = 403; throw e; }); await assert.rejects(upsertQueue(denied, c, 'production'), /denied/); assert.equal(denied.calls.length, 1);
});

test('Scheduler REST patches existing jobs without duplication, refuses paused state and never treats403 as absence', async () => {
  const c = approvedConfig(); const cloud = fakeCloud(method => method === 'GET' ? { state: 'ENABLED' } : {});
  await upsertSchedulers(cloud, c, 'staging'); assert.equal(cloud.calls.filter(a => a.method === 'PATCH').length, 130); assert.equal(cloud.calls.filter(a => a.method === 'POST').length, 0);
  const paused = fakeCloud(() => ({ state: 'PAUSED' })); await assert.rejects(upsertSchedulers(paused, c, 'staging'), /PAUSED/); assert.equal(paused.calls.length, 1);
  const denied = fakeCloud(() => { const e = new Error('denied'); e.status = 403; throw e; }); await assert.rejects(getOrMissing(denied, 'https://fixture'), /denied/);
});

function securityMock(config, overrides = {}) {
  return fakeCloud((method, url, body) => {
    if (url.includes('/androidApps/') && !url.endsWith('/sha')) return { appId: config.security.firebaseAndroidAppId, packageName: config.security.androidPackage, projectId: config.projectId, ...overrides.app };
    if (url.endsWith('/sha')) return { certificates: overrides.certificates || [{ certType: 'SHA_1', shaHash: sha1 }, { certType: 'SHA_256', shaHash: sha256 }] };
    if (url.includes('/playIntegrityConfig')) return method === 'GET' ? { deviceIntegrity: { minDeviceRecognitionLevel: 'MEETS_STRONG_INTEGRITY' }, accountDetails: { requireLicensed: true } } : body;
    if (url.includes('apikeys.googleapis.com')) return method === 'GET' ? { etag: 'fixture-etag', restrictions: overrides.restrictions || {} } : { name: 'operations/fixture', done: true, response: {} };
    return {};
  });
}
test('security apply validates registered Play signing certs, enforces Auth+Firestore and cannot lower stronger integrity', async () => {
  const c = approvedConfig(); const cloud = securityMock(c); await applySecurity(cloud, c);
  const patches = cloud.calls.filter(call => call.method === 'PATCH');
  const integrity = patches.find(call => call.url.includes('playIntegrityConfig')); assert.equal(integrity.body.appIntegrity.allowUnrecognizedVersion, false); assert.equal(integrity.body.deviceIntegrity.minDeviceRecognitionLevel, 'MEETS_STRONG_INTEGRITY'); assert.equal('accountDetails' in integrity.body, false);
  for (const service of ['identitytoolkit.googleapis.com', 'firestore.googleapis.com']) assert.ok(patches.some(call => call.url.includes(`/services/${service}?updateMask=enforcementMode`) && call.body.enforcementMode === 'ENFORCED'));
  const key = patches.find(call => call.body.restrictions?.androidKeyRestrictions); assert.equal(key.body.etag, 'fixture-etag'); assert.equal(key.body.restrictions.androidKeyRestrictions.allowedApplications[0].packageName, c.security.androidPackage); assert.equal(key.body.restrictions.androidKeyRestrictions.allowedApplications[0].sha1Fingerprint, fingerprint(sha1, 20)); assert.match(key.url, /updateMask=restrictions$/);
});

test('security apply refuses wrong registration/missing app-signing cert before any mutations', async () => {
  const c = approvedConfig();
  for (const overrides of [{ app: { packageName: 'wrong.package' } }, { certificates: [{ certType: 'SHA_1', shaHash: sha1 }] }]) { const cloud = securityMock(c, overrides); await assert.rejects(applySecurity(cloud, c)); assert.ok(cloud.calls.every(call => call.method === 'GET')); }
});

test('monitoring upsert is identity-scoped, rejects wrong owner channel, and creates neither duplicate policies nor SMS', async () => {
  const c = approvedConfig(); const saved = [];
  const cloud = fakeCloud((method, url, body) => {
    if (url.includes('/notificationChannels/')) return { type: 'email', enabled: true, verificationStatus: 'VERIFIED', labels: { email_address: c.monitoringOwnerEmail } };
    if (url.endsWith('/alertPolicies') && method === 'GET') return { alertPolicies: saved };
    if (url.endsWith('/alertPolicies') && method === 'POST') { saved.push({ ...body, name: `projects/${c.projectId}/alertPolicies/${saved.length + 1}` }); return {}; }
    if (url.includes('/metrics/') && method === 'GET') return {};
    return {};
  });
  await applyMonitoring(cloud, c, 'staging'); const initial = saved.length; assert.ok(initial >= 12);
  await applyMonitoring(cloud, c, 'staging'); assert.equal(saved.length, initial); assert.equal(cloud.calls.filter(a => a.method === 'PATCH' && a.url.includes('/alertPolicies/')).length, initial);
  const wrong = fakeCloud(() => ({ type: 'sms', enabled: true, labels: { email_address: c.monitoringOwnerEmail } })); await assert.rejects(applyMonitoring(wrong, c, 'staging'), /OWNER_CHANNEL/); assert.equal(wrong.calls.length, 1);
});

test('proofs reject synthetic, wrong source/environment, stale timestamp and unsupported pass without evidence', t => {
  const dir = temporary(t); const file = path.join(dir, 'proof.json'); const now = Date.parse('2027-02-01T12:00:00Z');
  const proof = { commit: sha, environment: 'staging', synthetic: false, observedAt: '2027-02-01T11:55:00Z', checks: Object.fromEntries(PROOF_CHECKS.map(name => [name, { passed: true, evidence: `proofs/${name}.json` }])) };
  fs.writeFileSync(file, JSON.stringify(proof)); assert.equal(verifyProof(file, { commit: sha, environment: 'staging', now }).synthetic, false);
  for (const change of [p => p.synthetic = true, p => p.commit = '1'.repeat(40), p => p.environment = 'production', p => p.observedAt = '2027-01-01T00:00:00Z', p => p.checks.authAppCheck.evidence = '', p => p.checks.workerOidc.passed = false]) { const p = structuredClone(proof); change(p); fs.writeFileSync(file, JSON.stringify(p)); assert.throws(() => verifyProof(file, { commit: sha, environment: 'staging', now })); }
});

test('proof runner requires executable reviewed bytes, not a string command or unchecked script', t => {
  const dir = temporary(t); const file = path.join(dir, 'proof-runner'); fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const c = approvedConfig(); c.proofRunner = { path: file, sha256: createHash('sha256').update(fs.readFileSync(file)).digest('hex') }; assert.equal(validateProofRunner(c).path, file);
  fs.appendFileSync(file, '# changed\n'); assert.throws(() => validateProofRunner(c), /MISMATCH/);
  const missingRunner = approvedConfig(); delete missingRunner.proofRunner;
  assert.throws(() => validateProofRunner(missingRunner), /REQUIRED/);
  assert.match(validateProofRunner(approvedConfig()).path, /infra\/shelf\/proof-runner\.mjs$/);
});

test('strict source preflight requires clean exact source and never authenticates', t => {
  const dir = temporary(t); execFileSync('git', ['init', '-q', dir]); execFileSync('git', ['-C', dir, 'config', 'user.email', 'test@local.invalid']); execFileSync('git', ['-C', dir, 'config', 'user.name', 'Local test']); fs.writeFileSync(path.join(dir, 'fixture'), 'approved\n'); execFileSync('git', ['-C', dir, 'add', 'fixture']); execFileSync('git', ['-C', dir, 'commit', '-qm', 'Local fixture']);
  const actual = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(); const c = approvedConfig(); c.approvedCommit = actual;
  assert.equal(preflight({ config: c, strict: true, expectedCommit: actual, cwd: dir }).cloudOperationsExecuted, false);
  assert.throws(() => preflight({ config: c, strict: true, expectedCommit: sha, cwd: dir }), /SOURCE_MISMATCH/);
  fs.appendFileSync(path.join(dir, 'fixture'), 'unreviewed'); assert.throws(() => preflight({ config: c, strict: true, expectedCommit: actual, cwd: dir }), /SOURCE_DIRTY/);
});

test('argument and workflow gates reject accidental applies and ordinary pushes never authenticate', () => {
  assert.equal(parseArgs([]).apply, false); for (const args of [['--apply=true'], ['--config'], ['--expected-commit', '--apply'], ['--unknown']]) assert.throws(() => parseArgs(args));
  for (const name of ['cloud-run-deploy.yml', 'shelf-ready-cutover.yml']) { const source = fs.readFileSync(path.join(repo, '.github/workflows', name), 'utf8'); assert.doesNotMatch(source, /^  push:/m); assert.match(source, /workflow_dispatch:/); const gate = source.indexOf('run: node scripts/assert-cloud-spend-authorized.mjs'); const auth = source.indexOf('uses: google-github-actions/auth@'); assert.ok(gate > 0 && gate < auth); assert.match(source, /ALLOW_BILLABLE_CLOUD_OPERATIONS \|\| 'false'/); assert.match(source, /expected_commit/); assert.doesNotMatch(source, /gcloud builds submit|--source[= ]/); }
});
