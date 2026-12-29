#!/usr/bin/env node
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readConfig, verifyProof, validateCommerce } from './config.mjs';
import { parseArgs, preflight, renderPlan } from '../../scripts/shelf-preflight.mjs';
import { guardedCloud, applySecurity, deployEnvironment, enableCommerce } from './apply.mjs';
import { assertCloudSpendingAuthorized } from '../../scripts/assert-cloud-spend-authorized.mjs';

export function validateProofRunner(config) {
  const builtinPath = fileURLToPath(new URL('./proof-runner.mjs', import.meta.url));
  const runner = config.proofRunner?.builtin === true ? { path: builtinPath,
    sha256: crypto.createHash('sha256').update(fs.readFileSync(builtinPath)).digest('hex') } : config.proofRunner;
  if (!runner || !/^\/[A-Za-z0-9_./-]+$/.test(runner.path) || !/^[a-f0-9]{64}$/.test(runner.sha256)) throw new Error('SHELF_PROOF_RUNNER_REQUIRED: owner-provided reviewed executable path and SHA256 required');
  fs.accessSync(runner.path, fs.constants.X_OK);
  const actual = crypto.createHash('sha256').update(fs.readFileSync(runner.path)).digest('hex');
  if (actual !== runner.sha256) throw new Error('SHELF_PROOF_RUNNER_MISMATCH');
  return runner;
}
export function runProof(config, environment, startedAt, configFile) {
  assertCloudSpendingAuthorized();
  const runner = validateProofRunner(config);
  execFileSync(runner.path, [environment, config.approvedCommit, config.environments[environment].proofFile], { stdio: 'inherit', timeout: 30 * 60 * 1000, env: { ...process.env, SHELF_CONFIG_FILE: configFile, SHELF_ENVIRONMENT: environment, SHELF_EXPECTED_COMMIT: config.approvedCommit, SHELF_API_URL: config.environments[environment].apiUrl, SHELF_WORKER_URL: config.environments[environment].workerUrl } });
  const proof = verifyProof(config.environments[environment].proofFile, { environment, commit: config.approvedCommit });
  if (Date.parse(proof.observedAt) < startedAt) throw new Error('SHELF_STALE_DEPLOYMENT_PROOF');
}
export async function cutover(args) {
  const config = readConfig(args.config);
  // Commerce proof validation happens after fresh environment deploy proofs,
  // but all owner/company/provider input fields are checked before cloud auth.
  preflight({ ...args, commerce: false, config });
  const output = args.output || fs.mkdtempSync('/tmp/shelf-cutover-');
  renderPlan(config, output);
  if (!args.apply) {
    console.log(`DRY RUN: plan written to ${output}; no cloud authentication or operations. Staging -> fresh approved proof -> production -> fresh approved proof -> optional commerce. Backups/PITR preserved.`);
    return;
  }
  validateProofRunner(config);
  if (!config.firebaseCliVersion || !/^\d+\.\d+\.\d+$/.test(config.firebaseCliVersion)) throw new Error('SHELF_FIREBASE_CLI_VERSION_REQUIRED');
  const version = execFileSync('firebase', ['--version'], { encoding: 'utf8' }).trim();
  if (version !== config.firebaseCliVersion) throw new Error('SHELF_FIREBASE_CLI_VERSION_MISMATCH: install the reviewed pinned local CLI before cutover');
  if (args.commerce) validateCommerce(config);
  const cloud = guardedCloud(config);
  // Explicitly authorized Firestore Rules/index deployment; never backup/PITR.
  // No implicit tool download or remote build. Index readiness is proved by hook.
  assertCloudSpendingAuthorized();
  execFileSync('firebase', ['deploy', '--only', 'firestore:rules,firestore:indexes', `--project=${config.projectId}`, '--non-interactive'], { stdio: 'inherit', env: { ...process.env, GOOGLE_CLOUD_QUOTA_PROJECT: config.projectId } });
  await applySecurity(cloud, config);
  for (const environment of ['staging', 'production']) {
    const startedAt = Date.now();
    console.log(`Applying ${environment} with billing/RTDN=false, min0. No launch-readiness verdict.`);
    await deployEnvironment(cloud, config, environment, output);
    runProof(config, environment, startedAt, args.config);
  }
  if (args.commerce) {
    await enableCommerce(cloud, config);
    console.log('Production server commerce settings updated only after source-bound provider/legal/native proofs. Native build/install and provider rollout remain separate owner actions.');
  }
  console.log('Approved sequence completed; retain real proof artifacts. No backups, PITR, retention, schedules for backups, or owner deletion decisions changed.');
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  cutover(parseArgs(process.argv.slice(2))).catch(error => { console.error(error.message); process.exitCode = 2; });
}
