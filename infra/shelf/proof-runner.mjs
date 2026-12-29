#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PROOF_CHECKS, verifyProof, readConfig } from './config.mjs';
import { assertCloudSpendingAuthorized } from '../../scripts/assert-cloud-spend-authorized.mjs';

const ownChecks = ['authAppCheck', 'workerOidc', 'queueSnapshotFreshness'];
export const EXTERNAL_PROOF_CHECKS = PROOF_CHECKS.filter(name => !ownChecks.includes(name));
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function inputFile(file, maximum = 1024 * 1024) {
  if (typeof file !== 'string' || !path.isAbsolute(file)) throw Error('SHELF_PROOF_ABSOLUTE_INPUT_REQUIRED');
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > maximum || stat.isSymbolicLink()) throw Error('SHELF_PROOF_INPUT_INVALID');
  return fs.readFileSync(file);
}
function secret(file) {
  const token = inputFile(file, 16384).toString().trim();
  if (!token || /\s/.test(token)) throw Error('SHELF_PROOF_TOKEN_INVALID');
  return token;
}
function assertOrigin(origin) {
  if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.run\.app$/.test(origin)) throw Error('SHELF_PROOF_ORIGIN_INVALID');
}
function assertNoCredentials(text, tokens) {
  if (tokens.some(token => text.includes(token))) throw Error('SHELF_PROOF_CREDENTIAL_IN_EVIDENCE');
}
function persist(file, text) {
  // mode on writeFileSync alone does not tighten a pre-existing file. Never
  // follow an output symlink, and restrict the descriptor before writing.
  const fd = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_NOFOLLOW, 0o600);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) throw Error('SHELF_PROOF_OUTPUT_INVALID');
    fs.fchmodSync(fd, 0o600);
    fs.ftruncateSync(fd, 0);
    fs.writeFileSync(fd, text);
  } finally { fs.closeSync(fd); }
}

/** Future-only network operations. External restore, delivery, capacity and
 * model/quality evidence must come from explicitly approved real drills. This
 * runner verifies their source/environment/age/digest; it cannot invent them. */
export async function runDeploymentProof({ config, environment, commit, output,
  fetchImpl = globalThis.fetch, authorize = assertCloudSpendingAuthorized, now = Date.now }) {
  authorize();
  if (!['staging', 'production'].includes(environment) || commit !== config.approvedCommit
    || !/^[a-f0-9]{40}$/.test(commit)) throw Error('SHELF_PROOF_SOURCE_SCOPE_INVALID');
  const c = config.environments[environment];
  // Validate both destinations before even the first health probe.
  assertOrigin(c.apiUrl); assertOrigin(c.workerUrl);
  const inputs = JSON.parse(inputFile(c.proofInputsFile).toString());
  const bytes = inputFile(inputs.externalProofFile);
  if (!/^[a-f0-9]{64}$/.test(inputs.externalProofSha256 || '') || digest(bytes) !== inputs.externalProofSha256) throw Error('SHELF_EXTERNAL_PROOF_DIGEST_MISMATCH');
  const external = verifyProof(inputs.externalProofFile, { commit, environment, checks: EXTERNAL_PROOF_CHECKS, now: now() });
  const auth = secret(inputs.firebaseIdTokenFile), appCheck = secret(inputs.appCheckTokenFile);
  const workerOidc = secret(inputs.workerIdTokenFile), schedulerOidc = secret(inputs.schedulerIdTokenFile);
  const tokens = [auth, appCheck, workerOidc, schedulerOidc];
  // Preserve only the validated contract, not arbitrary external metadata.
  const checks = Object.fromEntries(EXTERNAL_PROOF_CHECKS.map(name => [name,
    { passed: true, evidence: external.checks[name].evidence }]));
  assertNoCredentials(JSON.stringify(checks), tokens);
  const observations = [];
  const request = async (origin, route, expected, options = {}) => {
    authorize();
    assertOrigin(origin);
    const response = await fetchImpl(`${origin}${route}`, { redirect: 'error', ...options, signal: AbortSignal.timeout(30000) });
    if (!expected.includes(response.status)) throw Error(`SHELF_PROOF_HTTP_FAILED: ${route} status ${response.status}`);
    observations.push({ route, status: response.status, observedAt: new Date(now()).toISOString() });
    return response;
  };
  await request(c.apiUrl, '/health', [200]);
  await request(c.apiUrl, '/readiness', [200]);
  await request(c.apiUrl, '/generate', [401, 403], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const headers = { Authorization: `Bearer ${auth}`, 'X-Firebase-AppCheck': appCheck };
  await request(c.apiUrl, '/api/teddy-topup', [401, 403], { headers: { Authorization: headers.Authorization } });
  await request(c.apiUrl, '/api/teddy-topup', [401, 403], { headers: { 'X-Firebase-AppCheck': appCheck } });
  await request(c.apiUrl, '/api/teddy-topup', [200], { headers });
  await request(c.workerUrl, '/internal/story-worker', [401, 403], { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  // A valid private identity with an INVALID task must reach strict payload
  // validation, never generate a story, mint credits or debit an account.
  await request(c.workerUrl, '/internal/story-worker', [400], { method: 'POST',
    headers: { Authorization: `Bearer ${workerOidc}`, 'Content-Type': 'application/json' }, body: '{}' });
  const snapshotResponse = await request(c.workerUrl, '/internal/recovery/run', [200], { method: 'POST',
    headers: { Authorization: `Bearer ${schedulerOidc}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment, executor: 'queue-snapshot', limit: 20 }) });
  const snapshot = (await snapshotResponse.json())?.snapshot;
  const snapshotTime = typeof snapshot?.observedAt === 'string' ? Date.parse(snapshot.observedAt) : NaN;
  const snapshotAge = now() - snapshotTime;
  if (snapshot?.environment !== environment || snapshot.snapshotComplete !== true || snapshot.sampledShards !== 64
    || !Number.isFinite(snapshot.oldestPendingJobAgeSeconds) || snapshot.oldestPendingJobAgeSeconds < 0
    || !Number.isFinite(snapshotAge) || Math.abs(snapshotAge) > 60000) throw Error('SHELF_PROOF_SNAPSHOT_INVALID');
  // Do not persist response bodies, headers or unreviewed snapshot fields.
  const safeSnapshot = { environment: snapshot.environment, snapshotComplete: true, sampledShards: 64,
    oldestPendingJobAgeSeconds: snapshot.oldestPendingJobAgeSeconds, observedAt: snapshot.observedAt };
  const observedAt = new Date(now()).toISOString();
  const evidenceFile = `${output}.observations.json`;
  const observed = JSON.stringify({ commit, environment, synthetic: false, observedAt, observations,
    snapshot: safeSnapshot, externalProofSha256: digest(bytes) }, null, 2) + '\n';
  const evidence = `${evidenceFile}#sha256=${digest(observed)}`;
  for (const name of ownChecks) checks[name] = { passed: true, evidence };
  const result = { commit, environment, synthetic: false, observedAt, checks };
  const resultText = JSON.stringify(result, null, 2) + '\n';
  assertNoCredentials(observed, tokens); assertNoCredentials(resultText, tokens);
  persist(evidenceFile, observed);
  persist(output, resultText);
  verifyProof(output, { commit, environment, now: now() });
  return result;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const [environment, commit, output] = process.argv.slice(2);
  try {
    assertCloudSpendingAuthorized();
    const config = readConfig(process.env.SHELF_CONFIG_FILE);
    await runDeploymentProof({ config, environment, commit, output });
    console.log(`Verified approved ${environment} deployment evidence for ${commit}; no live four-million-user claim.`);
  } catch (error) { console.error(error.message); process.exitCode = 2; }
}
