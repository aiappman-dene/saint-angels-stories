import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runDeploymentProof, EXTERNAL_PROOF_CHECKS } from '../../infra/shelf/proof-runner.mjs';
import { PROOF_CHECKS, verifyProof, readConfig, validateConfig, schedulerJobs } from '../../infra/shelf/config.mjs';
import { validateProofRunner } from '../../infra/shelf/cutover.mjs';
import { runInternalRecovery } from '../../services/internal-operations.js';

// No live HTTP, credentials, cloud SDKs, provider calls or billable operations.
// Every run below injects both authorize and fetch, except the locked CLI test.
const repo = fileURLToPath(new URL('../../', import.meta.url));
const runnerPath = path.join(repo, 'infra/shelf/proof-runner.mjs');
const commit = '2f'.repeat(20);
const now = Date.parse('2027-02-01T12:00:00.000Z');
const sha256 = value => createHash('sha256').update(value).digest('hex');
const ownChecks = ['authAppCheck', 'workerOidc', 'queueSnapshotFreshness'];
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value) + '\n', { mode: 0o600 });

function fixture(t, environment = 'staging') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-proof-runner-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const inputsFile = path.join(dir, 'inputs.json');
  const externalFile = path.join(dir, 'external.json');
  const output = path.join(dir, 'proof.json');
  const tokens = { firebaseIdTokenFile: 'local-fixture.firebase.id-token', appCheckTokenFile: 'local-fixture.app-check.token', workerIdTokenFile: 'local-fixture.worker.oidc-token', schedulerIdTokenFile: 'local-fixture.scheduler.oidc-token' };
  const inputs = { externalProofFile: externalFile, externalProofSha256: '' };
  for (const [key, token] of Object.entries(tokens)) {
    inputs[key] = path.join(dir, `${key}.txt`);
    fs.writeFileSync(inputs[key], `${token}\n`, { mode: 0o600 });
  }
  // Deliberately fake evidence. Passing these local contract tests is not a
  // provider proof or permission to run the real entrypoint while locked.
  const external = { commit, environment, synthetic: false, observedAt: new Date(now - 1000).toISOString(), checks: Object.fromEntries(EXTERNAL_PROOF_CHECKS.map(name => [name, { passed: true, evidence: `local-fixture-artifacts/${environment}/${name}.json` }])) };
  const config = { approvedCommit: commit, environments: { [environment]: { apiUrl: `https://api-${environment}-hash.a.run.app`, workerUrl: `https://worker-${environment}-hash.a.run.app`, proofInputsFile: inputsFile, proofFile: output } } };
  const calls = []; let authorizations = 0;
  const state = {
    dir, inputsFile, externalFile, output, config, environment, inputs, external, tokens, calls,
    snapshot: { event: 'queue.snapshot', severity: 'INFO', environment, snapshotComplete: true, sampledShards: 64, oldestPendingJobAgeSeconds: 4.5, observedAt: new Date(now).toISOString(), timestamp: new Date(now).toISOString() },
    authorize() { authorizations++; },
    get authorizations() { return authorizations; },
    saveInputs() { writeJson(inputsFile, inputs); },
    saveExternal() { writeJson(externalFile, external); inputs.externalProofSha256 = sha256(fs.readFileSync(externalFile)); state.saveInputs(); },
    async fetchImpl(url, options) {
      calls.push({ url, options, authorizations });
      const index = calls.length - 1;
      const status = state.statuses?.[index] ?? [200, 200, 401, 403, 401, 200, 403, 400, 200][index];
      if (state.onFetch) return state.onFetch({ url, options, index, status });
      return { status, async json() { return state.snapshotBody ?? { snapshot: state.snapshot }; } };
    },
    run(overrides = {}) { return runDeploymentProof({ config, environment, commit, output, now: () => now, authorize: state.authorize, fetchImpl: state.fetchImpl, ...overrides }); },
    noEvidence() { assert.equal(fs.existsSync(output), false); assert.equal(fs.existsSync(`${output}.observations.json`), false); },
  };
  state.saveExternal();
  return state;
}

function persisted(f) {
  return { result: JSON.parse(fs.readFileSync(f.output, 'utf8')), observed: JSON.parse(fs.readFileSync(`${f.output}.observations.json`, 'utf8')) };
}

test('authorization lock precedes all config/input/clock reads and HTTP', async () => {
  let calls = 0;
  await assert.rejects(runDeploymentProof({
    config: new Proxy({}, { get() { throw Error('CONFIG_READ_BEFORE_LOCK'); } }),
    environment: 'staging', commit, output: '/unused-proof.json',
    authorize() { throw Error('LOCAL_SPEND_LOCK'); },
    now() { throw Error('CLOCK_READ_BEFORE_LOCK'); },
    fetchImpl() { calls++; throw Error('NETWORK_BEFORE_LOCK'); },
  }), /LOCAL_SPEND_LOCK/);
  assert.equal(calls, 0);
});

test('builtin CLI locks before reading missing config despite spoofed future environment dates', t => {
  const f = fixture(t);
  const result = spawnSync(process.execPath, [runnerPath, 'staging', commit, f.output], {
    cwd: repo, encoding: 'utf8', timeout: 10000,
    env: { ...process.env, SHELF_CONFIG_FILE: path.join(f.dir, 'absent.json'), ALLOW_BILLABLE_CLOUD_OPERATIONS: 'false', NOW: '2099-01-01', EXPORT_DATE: '2099-01-01' },
  });
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /CLOUD_SPEND_LOCKED|CLOUD_BUDGET_APPROVAL_REQUIRED/);
  assert.doesNotMatch(result.stderr, /ENOENT|fetch failed/);
  f.noEvidence();
});

test('authorization is rechecked before each request and a revoked grant stops immediately', async t => {
  const f = fixture(t); let authorizations = 0;
  await assert.rejects(f.run({ authorize() { if (++authorizations === 3) throw Error('LOCAL_GRANT_REVOKED'); } }), /LOCAL_GRANT_REVOKED/);
  assert.equal(f.calls.length, 1);
  f.noEvidence();
});

for (const [name, overrides] of [
  ['unapproved source', { commit: '3e'.repeat(20) }],
  ['unsupported environment', { environment: 'commerce' }],
  ['missing environment', { environment: undefined }],
  ['short source', { commit: 'abc123' }],
]) test(`rejects ${name} before any input or HTTP`, async t => {
  const f = fixture(t);
  f.config.environments = new Proxy({}, { get() { throw Error('INPUT_SCOPE_READ'); } });
  await assert.rejects(f.run(overrides), /SHELF_PROOF_SOURCE_SCOPE_INVALID/);
  assert.equal(f.calls.length, 0); f.noEvidence();
});

test('configured approved source must itself be a full immutable lowercase SHA', async t => {
  const f = fixture(t); f.config.approvedCommit = 'ABC123';
  await assert.rejects(f.run({ commit: 'ABC123' }), /SHELF_PROOF_SOURCE_SCOPE_INVALID/);
  assert.equal(f.calls.length, 0); f.noEvidence();
});

for (const [name, mutate, error] of [
  ['wrong source', f => { f.external.commit = '3e'.repeat(20); }, /source-bound/],
  ['wrong environment', f => { f.external.environment = 'production'; }, /environment-scoped/],
  ['synthetic proof', f => { f.external.synthetic = true; }, /non-synthetic/],
  ['missing synthetic flag', f => { delete f.external.synthetic; }, /non-synthetic/],
  ['stale proof', f => { f.external.observedAt = new Date(now - 86400001).toISOString(); }, /previous 24 hours/],
  ['future proof', f => { f.external.observedAt = new Date(now + 1).toISOString(); }, /previous 24 hours/],
  ['invalid timestamp', f => { f.external.observedAt = 'not-a-date'; }, /previous 24 hours/],
  ['missing timestamp', f => { delete f.external.observedAt; }, /previous 24 hours/],
  ['missing check evidence', f => { f.external.checks.restoreIntegrity.evidence = ''; }, /restoreIntegrity/],
  ['placeholder check evidence', f => { f.external.checks.restoreIntegrity.evidence = 'TODO'; }, /restoreIntegrity/],
]) test(`external evidence rejects ${name} before HTTP`, async t => {
  const f = fixture(t); mutate(f); f.saveExternal();
  await assert.rejects(f.run(), error); assert.equal(f.calls.length, 0); f.noEvidence();
});

for (const name of EXTERNAL_PROOF_CHECKS) {
  test(`external ${name} failed check is never replaced with an invented pass`, async t => {
    const f = fixture(t); f.external.checks[name].passed = false; f.saveExternal();
    await assert.rejects(f.run(), new RegExp(name)); assert.equal(f.calls.length, 0); f.noEvidence();
  });
  test(`external ${name} missing check fails closed`, async t => {
    const f = fixture(t); delete f.external.checks[name]; f.saveExternal();
    await assert.rejects(f.run(), new RegExp(name)); assert.equal(f.calls.length, 0); f.noEvidence();
  });
}

for (const [name, mutate] of [
  ['changed bytes', f => fs.appendFileSync(f.externalFile, ' ')],
  ['missing digest', f => { delete f.inputs.externalProofSha256; f.saveInputs(); }],
  ['malformed digest', f => { f.inputs.externalProofSha256 = 'not-a-digest'; f.saveInputs(); }],
  ['wrong digest', f => { f.inputs.externalProofSha256 = '0'.repeat(64); f.saveInputs(); }],
]) test(`rejects external evidence ${name} before HTTP`, async t => {
  const f = fixture(t); mutate(f);
  await assert.rejects(f.run(), /SHELF_EXTERNAL_PROOF_DIGEST_MISMATCH/);
  assert.equal(f.calls.length, 0); f.noEvidence();
});

for (const [name, mutate, error] of [
  ['relative input file', f => { f.config.environments.staging.proofInputsFile = 'inputs.json'; }, /ABSOLUTE_INPUT_REQUIRED/],
  ['symlink input file', f => { const link = path.join(f.dir, 'inputs-link.json'); fs.symlinkSync(f.inputsFile, link); f.config.environments.staging.proofInputsFile = link; }, /INPUT_INVALID/],
  ['directory input', f => { f.config.environments.staging.proofInputsFile = f.dir; }, /INPUT_INVALID/],
  ['oversized input', f => fs.writeFileSync(f.inputsFile, ' '.repeat(1024 * 1024 + 1)), /INPUT_INVALID/],
  ['malformed input JSON', f => fs.writeFileSync(f.inputsFile, '{'), /SyntaxError/],
  ['relative external file', f => { f.inputs.externalProofFile = 'external.json'; f.saveInputs(); }, /ABSOLUTE_INPUT_REQUIRED/],
  ['symlink external file', f => { const link = path.join(f.dir, 'external-link.json'); fs.symlinkSync(f.externalFile, link); f.inputs.externalProofFile = link; f.saveInputs(); }, /INPUT_INVALID/],
  ['missing credential', f => { delete f.inputs.workerIdTokenFile; f.saveInputs(); }, /ABSOLUTE_INPUT_REQUIRED/],
  ['relative credential', f => { f.inputs.appCheckTokenFile = 'credential.txt'; f.saveInputs(); }, /ABSOLUTE_INPUT_REQUIRED/],
  ['symlink credential', f => { const link = path.join(f.dir, 'token-link.txt'); fs.symlinkSync(f.inputs.schedulerIdTokenFile, link); f.inputs.schedulerIdTokenFile = link; f.saveInputs(); }, /INPUT_INVALID/],
  ['empty credential', f => fs.writeFileSync(f.inputs.firebaseIdTokenFile, '\n'), /TOKEN_INVALID/],
  ['whitespace credential', f => fs.writeFileSync(f.inputs.appCheckTokenFile, 'invalid token'), /TOKEN_INVALID/],
  ['oversized credential', f => fs.writeFileSync(f.inputs.workerIdTokenFile, 't'.repeat(16385)), /INPUT_INVALID/],
]) test(`rejects ${name} before HTTP`, async t => {
  const f = fixture(t); mutate(f);
  await assert.rejects(f.run(), error); assert.equal(f.calls.length, 0); f.noEvidence();
});

for (const role of ['api', 'worker']) {
  for (const origin of ['http://worker.a.run.app', 'https://worker.a.run.app/other', 'https://worker.a.run.app:443', 'https://worker.a.run.app?token=secret', 'https://worker.a.run.app.attacker.test', 'https://worker..a.run.app']) {
    test(`rejects unsafe ${role} origin ${origin} before HTTP`, async t => {
      const f = fixture(t); f.config.environments.staging[`${role}Url`] = origin;
      await assert.rejects(f.run(), /SHELF_PROOF_ORIGIN_INVALID/);
      assert.equal(f.calls.length, 0); f.noEvidence();
    });
  }
}

for (const environment of ['staging', 'production']) test(`successful ${environment} fake proof matches config, route and evidence contracts`, async t => {
  const f = fixture(t, environment); const result = await f.run();
  assert.equal(f.calls.length, 9); assert.equal(f.authorizations, 10);
  for (const [index, call] of f.calls.entries()) {
    assert.equal(call.authorizations, index + 2);
    assert.equal(call.options.redirect, 'error');
    assert.ok(call.options.signal instanceof AbortSignal);
    assert.equal(call.options.signal.aborted, false);
  }
  const { apiUrl, workerUrl } = f.config.environments[environment];
  const requests = f.calls.map(({ url, options }) => ({ url, method: options.method || 'GET', headers: options.headers || {}, body: options.body }));
  assert.deepEqual(requests, [
    { url: `${apiUrl}/health`, method: 'GET', headers: {}, body: undefined },
    { url: `${apiUrl}/readiness`, method: 'GET', headers: {}, body: undefined },
    { url: `${apiUrl}/generate`, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    { url: `${apiUrl}/api/teddy-topup`, method: 'GET', headers: { Authorization: `Bearer ${f.tokens.firebaseIdTokenFile}` }, body: undefined },
    { url: `${apiUrl}/api/teddy-topup`, method: 'GET', headers: { 'X-Firebase-AppCheck': f.tokens.appCheckTokenFile }, body: undefined },
    { url: `${apiUrl}/api/teddy-topup`, method: 'GET', headers: { Authorization: `Bearer ${f.tokens.firebaseIdTokenFile}`, 'X-Firebase-AppCheck': f.tokens.appCheckTokenFile }, body: undefined },
    { url: `${workerUrl}/internal/story-worker`, method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    { url: `${workerUrl}/internal/story-worker`, method: 'POST', headers: { Authorization: `Bearer ${f.tokens.workerIdTokenFile}`, 'Content-Type': 'application/json' }, body: '{}' },
    { url: `${workerUrl}/internal/recovery/run`, method: 'POST', headers: { Authorization: `Bearer ${f.tokens.schedulerIdTokenFile}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ environment, executor: 'queue-snapshot', limit: 20 }) },
  ]);
  const saved = persisted(f);
  assert.deepEqual(saved.result, result);
  assert.deepEqual(Object.keys(result.checks).sort(), [...PROOF_CHECKS].sort());
  assert.deepEqual(EXTERNAL_PROOF_CHECKS, PROOF_CHECKS.filter(name => !ownChecks.includes(name)));
  assert.equal(result.commit, commit); assert.equal(result.environment, environment); assert.equal(result.synthetic, false);
  assert.equal(result.observedAt, new Date(now).toISOString());
  assert.equal(saved.observed.observations.length, 9);
  assert.equal(saved.observed.externalProofSha256, f.inputs.externalProofSha256);
  for (const check of EXTERNAL_PROOF_CHECKS) assert.deepEqual(result.checks[check], f.external.checks[check]);
  for (const check of ownChecks) {
    assert.equal(result.checks[check].passed, true);
    const [artifact, hash] = result.checks[check].evidence.split('#sha256=');
    assert.equal(artifact, `${f.output}.observations.json`);
    assert.equal(hash, sha256(fs.readFileSync(artifact)));
  }
  assert.deepEqual(verifyProof(f.output, { commit, environment, now }), result);
  const contents = fs.readFileSync(f.output, 'utf8') + fs.readFileSync(`${f.output}.observations.json`, 'utf8');
  for (const value of Object.values(f.tokens)) assert.equal(contents.includes(value), false);
  assert.doesNotMatch(contents, /Authorization|Bearer |X-Firebase-AppCheck/);
  for (const file of [f.output, `${f.output}.observations.json`]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

for (const [name, index, status] of [
  ['unhealthy API', 0, 503], ['unready API', 1, 503],
  ['unauthenticated generation accepted', 2, 200],
  ['Auth-only accepted without App Check', 3, 200], ['App Check-only accepted without Auth', 4, 200],
  ['valid Auth/App Check denied', 5, 401], ['valid Auth/App Check redirects', 5, 302],
  ['worker accepts absent OIDC', 6, 400], ['worker authenticates absent OIDC', 6, 204],
  ['valid OIDC never reaches payload validation', 7, 401], ['valid OIDC accepts invalid payload', 7, 204],
  ['Scheduler OIDC rejected', 8, 403],
]) test(`failed route proof: ${name}`, async t => {
  const f = fixture(t); f.statuses = []; f.statuses[index] = status;
  await assert.rejects(f.run(), /SHELF_PROOF_HTTP_FAILED/);
  assert.equal(f.calls.length, index + 1); f.noEvidence();
});

test('both 401 and 403 are valid negative Auth/App Check and no-OIDC outcomes', async t => {
  for (const status of [401, 403]) {
    const f = fixture(t); f.statuses = [200, 200, status, status, status, 200, status, 400, 200];
    await f.run(); assert.equal(f.calls.length, 9);
  }
});

test('network failure and invalid snapshot JSON stop without evidence', async t => {
  for (const stage of ['fetch', 'json']) {
    const f = fixture(t);
    f.onFetch = ({ index, status }) => {
      if (stage === 'fetch') throw Error('LOCAL_NETWORK_FAILURE');
      return { status, async json() { assert.equal(index, 8); throw Error('LOCAL_INVALID_JSON'); } };
    };
    await assert.rejects(f.run(), /LOCAL_NETWORK_FAILURE|LOCAL_INVALID_JSON/); f.noEvidence();
  }
});

for (const [name, mutate] of [
  ['foreign environment', s => { s.environment = 'production'; }],
  ['incomplete snapshot', s => { s.snapshotComplete = false; }],
  ['missing completion flag', s => { delete s.snapshotComplete; }],
  ['63 shards', s => { s.sampledShards = 63; }],
  ['65 shards', s => { s.sampledShards = 65; }],
  ['string shard count', s => { s.sampledShards = '64'; }],
  ['negative age', s => { s.oldestPendingJobAgeSeconds = -1; }],
  ['NaN age', s => { s.oldestPendingJobAgeSeconds = NaN; }],
  ['infinite age', s => { s.oldestPendingJobAgeSeconds = Infinity; }],
  ['string age', s => { s.oldestPendingJobAgeSeconds = '4'; }],
  ['missing age', s => { delete s.oldestPendingJobAgeSeconds; }],
  ['invalid timestamp', s => { s.observedAt = 'not-a-date'; }],
  ['NaN timestamp', s => { s.observedAt = NaN; }],
  ['missing timestamp', s => { delete s.observedAt; }],
  ['null timestamp', s => { s.observedAt = null; }],
  ['numeric timestamp', s => { s.observedAt = now; }],
  ['stale snapshot', s => { s.observedAt = new Date(now - 60001).toISOString(); }],
  ['excessively future snapshot', s => { s.observedAt = new Date(now + 60001).toISOString(); }],
]) test(`snapshot rejects ${name}`, async t => {
  const f = fixture(t); mutate(f.snapshot);
  await assert.rejects(f.run(), /SHELF_PROOF_SNAPSHOT_INVALID/);
  assert.equal(f.calls.length, 9); f.noEvidence();
});

for (const [name, body] of [['missing', {}], ['null snapshot', { snapshot: null }], ['null response', null]]) test(`snapshot rejects ${name} response`, async t => {
  const f = fixture(t);
  f.onFetch = ({ status }) => ({ status, async json() { return body; } });
  await assert.rejects(f.run(), /SHELF_PROOF_SNAPSHOT_INVALID/); f.noEvidence();
});

test('empty complete snapshot age0 and exact one-minute clock-skew boundaries are accepted', async t => {
  for (const offset of [-60000, 0, 60000]) {
    const f = fixture(t); f.snapshot.oldestPendingJobAgeSeconds = 0; f.snapshot.observedAt = new Date(now + offset).toISOString();
    await f.run(); assert.equal(persisted(f).observed.snapshot.oldestPendingJobAgeSeconds, 0);
  }
});

test('snapshot request uses exact configured Scheduler limit20 and no shard', async t => {
  const f = fixture(t); await f.run();
  const config = readConfig(path.join(repo, 'infra/shelf/environments.json'));
  assert.doesNotThrow(() => validateConfig(config, { complete: false }));
  const job = schedulerJobs(config, 'staging').find(item => item.id === 'shelf-staging-queue-snapshot');
  const schedulerInput = JSON.parse(Buffer.from(job.httpTarget.body, 'base64').toString());
  assert.deepEqual(JSON.parse(f.calls[8].options.body), schedulerInput);
  assert.deepEqual(schedulerInput, { environment: 'staging', executor: 'queue-snapshot', limit: 20 });
});

test('runner snapshot request interoperates with actual local recovery API and all64 shard queries', async t => {
  const f = fixture(t); const queries = []; const emitted = [];
  f.external.observedAt = new Date().toISOString(); f.saveExternal();
  const db = { collection(name) {
    assert.equal(name, 'jobs'); const filters = {};
    return {
      where(key, operator, value) { assert.equal(operator, '=='); filters[key] = value; return this; },
      orderBy(key, direction) { assert.equal(key, 'createdAt'); assert.equal(direction, 'asc'); return this; },
      limit(limit) { assert.equal(limit, 1); return this; },
      async get() { queries.push({ ...filters }); return { empty: true, docs: [] }; },
    };
  } };
  const argumentsFor = input => ({ input, db, environment: 'staging',
    storyRecovery: { run() { throw Error('STORY_RECOVERY_MUST_NOT_RUN'); } },
    billingRecovery() { throw Error('BILLING_RECOVERY_MUST_NOT_RUN'); },
    emit(record) { emitted.push(record); },
  });
  f.onFetch = ({ options, index, status }) => ({ status, async json() {
    assert.equal(index, 8);
    return runInternalRecovery(argumentsFor(JSON.parse(options.body)));
  } });
  await f.run({ now: Date.now });
  assert.equal(queries.length, 64);
  assert.deepEqual(queries.map(query => query.recoveryShard).sort((a, b) => a - b), Array.from({ length: 64 }, (_, shard) => shard));
  assert.ok(queries.every(query => query.environment === 'staging' && query.status === 'pending'));
  assert.equal(emitted.length, 1); assert.equal(emitted[0].event, 'queue.snapshot');
  assert.equal(persisted(f).observed.snapshot.sampledShards, 64);
  assert.equal(persisted(f).observed.snapshot.oldestPendingJobAgeSeconds, 0);
  for (const input of [
    { environment: 'staging', executor: 'queue-snapshot', limit: 1000 },
    { environment: 'staging', executor: 'queue-snapshot', limit: 20, recoveryShard: 0 },
  ]) await assert.rejects(runInternalRecovery(argumentsFor(input)), { message: 'INVALID_RECOVERY_REQUEST', status: 400 });
  assert.equal(queries.length, 64);
});

test('unexpected snapshot and external metadata cannot leak credentials into persisted evidence', async t => {
  const f = fixture(t);
  f.snapshot.Authorization = `Bearer ${f.tokens.schedulerIdTokenFile}`;
  f.snapshot.rawResponse = { auth: f.tokens.firebaseIdTokenFile, appCheck: f.tokens.appCheckTokenFile };
  f.external.checks.extraUnreviewedCheck = { passed: true, evidence: f.tokens.workerIdTokenFile };
  f.external.checks.restoreIntegrity.rawToken = f.tokens.firebaseIdTokenFile;
  f.external.credential = f.tokens.appCheckTokenFile;
  f.saveExternal();
  await f.run();
  const contents = fs.readFileSync(f.output, 'utf8') + fs.readFileSync(`${f.output}.observations.json`, 'utf8');
  for (const value of Object.values(f.tokens)) assert.equal(contents.includes(value), false);
  assert.doesNotMatch(contents, /extraUnreviewedCheck|rawResponse|rawToken|Authorization/);
  assert.deepEqual(Object.keys(persisted(f).result.checks).sort(), [...PROOF_CHECKS].sort());
});

test('credentials embedded in an external artifact reference are rejected before writing evidence', async t => {
  const f = fixture(t); f.external.checks.restoreIntegrity.evidence = `artifacts/restore?token=${f.tokens.firebaseIdTokenFile}`; f.saveExternal();
  await assert.rejects(f.run(), /SHELF_PROOF_CREDENTIAL_IN_EVIDENCE/); f.noEvidence();
});

test('existing permissive evidence files are tightened to owner-only permissions', async t => {
  const f = fixture(t);
  for (const file of [f.output, `${f.output}.observations.json`]) { fs.writeFileSync(file, 'old evidence'); fs.chmodSync(file, 0o644); }
  await f.run();
  for (const file of [f.output, `${f.output}.observations.json`]) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

for (const suffix of ['', '.observations.json']) {
  for (const type of ['symlink', 'hardlink']) test(`persist refuses ${type} at ${suffix || 'proof output'} without changing its target`, async t => {
    const f = fixture(t); const target = path.join(f.dir, 'untouched-target');
    fs.writeFileSync(target, 'do not change\n'); fs.chmodSync(target, 0o644);
    if (type === 'symlink') fs.symlinkSync(target, `${f.output}${suffix}`);
    else fs.linkSync(target, `${f.output}${suffix}`);
    await assert.rejects(f.run(), type === 'symlink' ? /ELOOP/ : /SHELF_PROOF_OUTPUT_INVALID/);
    assert.equal(fs.readFileSync(target, 'utf8'), 'do not change\n');
    assert.equal(fs.statSync(target).mode & 0o777, 0o644);
  });
}

test('builtin cutover validation resolves the executable checked-in runner and its actual digest without execution', () => {
  const config = readConfig(path.join(repo, 'infra/shelf/environments.json'));
  assert.deepEqual(config.proofRunner, { builtin: true });
  const result = validateProofRunner(config);
  assert.equal(result.path, runnerPath); assert.equal(result.sha256, sha256(fs.readFileSync(runnerPath)));
  fs.accessSync(result.path, fs.constants.X_OK);
  assert.match(fs.readFileSync(result.path, 'utf8'), /^#!\/usr\/bin\/env node\n/);
  assert.deepEqual(validateProofRunner({ proofRunner: { path: result.path, sha256: result.sha256 } }), result);
  assert.throws(() => validateProofRunner({ proofRunner: { path: result.path, sha256: '0'.repeat(64) } }), /MISMATCH/);
  assert.throws(() => validateProofRunner({ proofRunner: { builtin: false } }), /REQUIRED/);
});
