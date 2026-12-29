import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readConfig, validateConfig, assertApprovals, serviceEnvironment, gcloudPlan } from '../../infra/shelf/config.mjs';
import { validateProofRunner, cutover } from '../../infra/shelf/cutover.mjs';
import { parseArgs, preflight } from '../shelf-preflight.mjs';
import { assertCloudSpendingAuthorized, CLOUD_SPEND_UNLOCK_UTC } from '../assert-cloud-spend-authorized.mjs';

const root = new URL('../../', import.meta.url);
const repo = fileURLToPath(root);
const read = name => readFileSync(new URL(name, root), 'utf8');
const workflow = name => read(`.github/workflows/${name}`);
const release = workflow('android-release.yml');
const backup = workflow('build-android-aab.yml');
const cloud = workflow('cloud-run-deploy.yml');
const withoutComments = source => source.split('\n').filter(line => !/^\s*#/.test(line)).join('\n');

function steps(source) {
  return [...source.matchAll(/^      - name: (.+)\n([\s\S]*?)(?=^      - |^  [\w-]+:|$(?![\s\S]))/gm)]
    .map(match => ({ name: match[1], body: match[2] }));
}
function script(source, name) {
  const step = steps(source).find(item => item.name === name);
  assert.ok(step, `Missing step ${name}`);
  const lines = step.body.split('\n');
  const inline = lines.find(line => /^        run: (?!\|)/.test(line));
  if (inline) return inline.slice('        run: '.length);
  const start = lines.findIndex(line => line === '        run: |');
  assert.ok(start >= 0, `Missing script ${name}`);
  const code = [];
  for (const line of lines.slice(start + 1)) {
    if (line && !line.startsWith('          ')) break;
    code.push(line.slice(10));
  }
  return code.join('\n');
}
function job(name) {
  const block = withoutComments(cloud).match(new RegExp(`^  ${name}:\\n[\\s\\S]*?(?=^  [\\w-]+:|$(?![\\s\\S]))`, 'm'));
  assert.ok(block, `Missing job ${name}`);
  return block[0];
}
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ci-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const releaseValidation = script(release, 'Validate release secrets');
const backupValidation = script(backup, 'Validate required release inputs');

function validate(code, overrides = {}) {
  return spawnSync('bash', ['-c', code], {
    encoding: 'utf8', timeout: 10000,
    env: {
      PATH: process.env.PATH,
      CLOUD_RUN_URL: 'https://production.example.invalid',
      GOOGLE_SERVICES_JSON: '{}', KEYSTORE_BASE64: 'fixture',
      KEYSTORE_PASSWORD: 'fixture', KEY_ALIAS: 'fixture', KEY_PASSWORD: 'fixture',
      PLAY_UPLOAD_CERT_SHA256: 'A'.repeat(64),
      OTA_ENABLED: 'false', OTA_MANIFEST_URL: '', GITHUB_ENV: '/dev/null',
      ...overrides,
    },
  });
}

test('both Android workflows default absent OTA configuration to false without overriding configured values', () => {
  for (const source of [release, backup]) {
    assert.match(source, /OTA_ENABLED: \$\{\{ vars\.OTA_ENABLED \|\| secrets\.OTA_ENABLED \|\| 'false' \}\}/);
  }
});

test('all workflow multiline shell scripts parse, including the previously malformed OTA else branch', () => {
  for (const name of ['android-release.yml', 'build-android-aab.yml', 'cloud-run-deploy.yml', 'validate.yml']) {
    const source = workflow(name);
    for (const step of steps(source).filter(item => item.body.includes('        run: |'))) {
      const result = spawnSync('bash', ['-n'], { input: script(source, step.name), encoding: 'utf8' });
      assert.equal(result.status, 0, `${name}: ${step.name}: ${result.stderr}`);
    }
  }
});

test('actual Android validation scripts accept disabled OTA and configured true, reject invalid and contradictory settings', () => {
  for (const code of [releaseValidation, backupValidation]) {
    assert.equal(validate(code).status, 0);
    assert.equal(validate(code, { OTA_ENABLED: 'true', OTA_MANIFEST_URL: 'https://updates.example.invalid/manifest.json' }).status, 0);
    for (const overrides of [
      { OTA_ENABLED: 'TRUE' }, { OTA_ENABLED: 'garbage' },
      { OTA_ENABLED: 'true', OTA_MANIFEST_URL: '' },
      { OTA_ENABLED: 'false', OTA_MANIFEST_URL: 'https://updates.example.invalid/manifest.json' },
      { CLOUD_RUN_URL: 'http://production.example.invalid' },
      { CLOUD_RUN_URL: 'https://staging.example.invalid' },
    ]) assert.notEqual(validate(code, overrides).status, 0, JSON.stringify(overrides));
  }
});

test('both Android validation scripts fail closed on missing release secrets', () => {
  for (const code of [releaseValidation, backupValidation]) {
    for (const key of ['CLOUD_RUN_URL', 'GOOGLE_SERVICES_JSON', 'KEYSTORE_PASSWORD', 'KEY_ALIAS', 'KEY_PASSWORD', 'PLAY_UPLOAD_CERT_SHA256']) {
      assert.notEqual(validate(code, { [key]: '' }).status, 0, `Missing ${key}`);
    }
  }
  assert.notEqual(validate(backupValidation, { KEYSTORE_BASE64: '' }).status, 0);
});

test('disabled OTA cannot authenticate, prepare gcloud, or upload a bundle', () => {
  const uploadSteps = steps(release).filter(item => /self-hosted OTA upload|self-hosted OTA bundle/.test(item.name));
  assert.equal(uploadSteps.length, 3);
  for (const step of uploadSteps) assert.match(step.body, /if: env\.OTA_ENABLED == 'true' &&/);
});

test('both release toolchains use Java 21 as required by the installed Capacitor module', () => {
  assert.match(release, /java-version: "21"/);
  assert.match(backup, /java-version: "21"/);
  assert.match(read('node_modules/@capacitor/android/capacitor/build.gradle'), /JavaVersion\.VERSION_21/);
});

test('cloud workflow is manual-only and its default plan has no cloud auth or credentials', () => {
  const source = withoutComments(cloud);
  const events = source.match(/^on:\n([\s\S]*?)(?=^\S)/m)?.[1];
  assert.ok(events);
  assert.deepEqual([...events.matchAll(/^  ([\w-]+):/gm)].map(match => match[1]), ['workflow_dispatch']);
  assert.match(events, /verify_only:[\s\S]*?type: boolean\n        default: true/);
  assert.match(job('plan'), /if: github\.event_name == 'workflow_dispatch' && inputs\.verify_only == true/);
  assert.match(job('deploy'), /if: github\.event_name == 'workflow_dispatch' && inputs\.verify_only == false/);
  assert.match(job('deploy'), /environment: production/);
  assert.match(job('deploy'), /id-token: write/);
  assert.doesNotMatch(source.slice(0, source.indexOf('jobs:')), /id-token: write/);
  assert.doesNotMatch(job('plan'), /google-github-actions|id-token|secrets\.|workload_identity_provider|service_account|\bgcloud\b|\bfirebase\b|\bdocker\b|\bcurl\b/);
  assert.equal(script(job('plan'), 'Local preflight (no cloud credentials or requests)'), 'node scripts/shelf-preflight.mjs --output /tmp/shelf-plan');
  assert.match(workflow('validate.yml'), /on:\n  workflow_dispatch:/);
});

test('deploy requires date/spend, exact dispatch source, strict config and reviewed proof runner before authentication', () => {
  const deploy = job('deploy');
  const gate = deploy.indexOf('run: node scripts/assert-cloud-spend-authorized.mjs');
  const config = deploy.indexOf('name: Complete source/config preflight before authentication');
  const auth = deploy.indexOf('uses: google-github-actions/auth@');
  assert.ok(gate >= 0 && gate < config && config < auth);
  assert.doesNotMatch(deploy.slice(0, config), /google-github-actions/);
  assert.match(deploy, /ALLOW_BILLABLE_CLOUD_OPERATIONS: \$\{\{ vars\.ALLOW_BILLABLE_CLOUD_OPERATIONS \|\| 'false' \}\}/);
  assert.match(deploy, /EXPECTED_COMMIT: \$\{\{ inputs\.expected_commit \}\}/);
  assert.match(deploy, /SHELF_READY_CONFIG_JSON: \$\{\{ secrets\.SHELF_READY_CONFIG_JSON \}\}/);
  const code = script(deploy, 'Complete source/config preflight before authentication');
  assert.match(code, /set -euo pipefail/);
  assert.match(deploy, /DISPATCH_SHA: \$\{\{ github\.sha \}\}/);
  assert.match(code, /test -n "\$EXPECTED_COMMIT" && test "\$EXPECTED_COMMIT" = "\$DISPATCH_SHA"/);
  assert.match(code, /test "\$\(git rev-parse HEAD\)" = "\$EXPECTED_COMMIT"/);
  assert.match(code, /test -n "\$SHELF_READY_CONFIG_JSON"/);
  assert.match(code, /umask 077/);
  assert.match(code, /node scripts\/shelf-preflight\.mjs --strict --config \/tmp\/shelf-owner\.json --expected-commit "\$EXPECTED_COMMIT"/);
  assert.match(code, /validateProofRunner\(readConfig\("\/tmp\/shelf-owner\.json"\)\)/);
  assert.ok(deploy.indexOf('validateProofRunner(readConfig(') < auth);
  assert.equal(script(deploy, 'Deploy approved prebuilt image to both environments'), 'bash scripts/deploy-shelf-ready.sh --apply --config /tmp/shelf-owner.json --expected-commit "$EXPECTED_COMMIT" --output /tmp/shelf-plan');
  assert.match(deploy, /name: Remove local owner configuration\n        if: always\(\)/);
  assert.match(read('scripts/deploy-shelf-ready.sh'), /^exec node infra\/shelf\/cutover\.mjs "\$@"$/m);
});

test('real spend API uses the UTC boundary and exact explicit approval, not exported dates', () => {
  assert.equal(CLOUD_SPEND_UNLOCK_UTC, '2027-01-26T00:00:00.000Z');
  assert.throws(() => assertCloudSpendingAuthorized({ now: '2027-01-25T23:59:59.999Z', approved: 'true' }), /CLOUD_SPEND_LOCKED/);
  assert.throws(() => assertCloudSpendingAuthorized({ now: 'invalid', approved: 'true' }), /CLOUD_SPEND_LOCKED/);
  for (const approved of ['false', 'TRUE', '', true]) {
    assert.throws(() => assertCloudSpendingAuthorized({ now: CLOUD_SPEND_UNLOCK_UTC, approved }), /CLOUD_BUDGET_APPROVAL_REQUIRED/);
  }
  assert.equal(assertCloudSpendingAuthorized({ now: CLOUD_SPEND_UNLOCK_UTC, approved: 'true' }), true);
});

function approvedConfig() {
  const c = readConfig(new URL('infra/shelf/environments.json', root));
  const digest = '0123456789abcdef'.repeat(4);
  c.approvedCommit = '2f'.repeat(20);
  c.image = `${c.region}-docker.pkg.dev/${c.projectId}/shelf/api@sha256:${digest}`;
  c.notificationChannel = `projects/${c.projectId}/notificationChannels/123`;
  c.monitoringOwnerEmail = 'owner@saintangelsstories.com';
  for (const key of Object.keys(c.approvals)) c.approvals[key] = true;
  for (const [environment, e] of Object.entries(c.environments)) {
    e.apiUrl = `https://api-${environment}-hash.a.run.app`;
    e.workerUrl = `https://worker-${environment}-hash.a.run.app`;
    e.schedulerServiceAccount = `shelf-${environment}-scheduler@${c.projectId}.iam.gserviceaccount.com`;
    e.replayServiceAccount = `shelf-${environment}-operator@${c.projectId}.iam.gserviceaccount.com`;
  }
  Object.assign(c.security, {
    firebaseAndroidAppId: `1:${c.projectNumber}:android:abcdef0123`,
    playAppSigningSha1: ['0123456789abcdef0123456789abcdef01234567'], playAppSigningSha256: [digest],
    androidApiKeyResource: `projects/${c.projectNumber}/locations/global/keys/native`,
    webApiKeyResource: `projects/${c.projectNumber}/locations/global/keys/webview`,
    webAllowedReferrers: ['https://localhost/*'],
    registrationProof: 'owner/Play-console-app-signing-record', webCompatibilityProof: 'proof/native-webview-restricted-keys',
  });
  return c;
}

test('real strict preflight validates owner config, approvals and exact source before cloud use', () => {
  const c = approvedConfig();
  assert.doesNotThrow(() => validateConfig(c));
  assert.throws(() => preflight({ config: readConfig(new URL('infra/shelf/environments.json', root)), strict: true, cwd: repo }), /SHELF_CONFIG/);
  const unapproved = structuredClone(c); unapproved.approvals.iamReviewed = false;
  assert.throws(() => assertApprovals(unapproved), /iamReviewed/);
  assert.throws(() => preflight({ config: unapproved, strict: true, cwd: repo }), /iamReviewed/);
  assert.throws(() => preflight({ config: c, strict: true, cwd: repo }), /SHELF_SOURCE_MISMATCH/);
  for (const image of [c.image.replace(/@sha256:.+/, ':latest'), c.image.replace(c.region, 'us-central1')]) {
    assert.throws(() => validateConfig({ ...c, image }), /immutable digest/);
  }
});

test('proof runner checks real executable bytes and cutover retains staging-then-proof sequencing', t => {
  const dir = temporary(t); const path = join(dir, 'proof-runner');
  writeFileSync(path, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  const config = { proofRunner: { path, sha256: createHash('sha256').update(readFileSync(path)).digest('hex') } };
  assert.equal(validateProofRunner(config).path, path);
  writeFileSync(path, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  assert.throws(() => validateProofRunner(config), /SHELF_PROOF_RUNNER_MISMATCH/);
  assert.throws(() => validateProofRunner({}), /SHELF_PROOF_RUNNER_REQUIRED/);
  const body = withoutComments(cutover.toString());
  assert.ok(body.indexOf('preflight(') < body.indexOf('guardedCloud('));
  assert.ok(body.indexOf('validateProofRunner(') < body.indexOf('guardedCloud('));
  assert.match(body, /for \(const environment of \['staging', 'production'\]\) \{[\s\S]*?await deployEnvironment\(cloud, config, environment, output\);\s*runProof\(config, environment, startedAt, args\.config\);/);
});

test('actual service/deploy plans use immutable prebuilt images, min0, strict security and private worker OIDC without Cloud Build', () => {
  const c = approvedConfig();
  for (const environment of ['staging', 'production']) {
    const commands = gcloudPlan(c, environment, '/tmp/fixture');
    const deploy = commands.filter(args => args[0] === 'run' && args[1] === 'deploy');
    assert.equal(deploy.length, 2);
    for (const [index, role] of ['worker', 'api'].entries()) {
      const args = deploy[index]; const vars = serviceEnvironment(c, environment, role);
      assert.equal(args[2], c.environments[environment][role]);
      for (const flag of [`--image=${c.image}`, '--min=0', '--min-instances=0', '--cpu=1', '--cpu-throttling']) assert.ok(args.includes(flag), flag);
      assert.ok(args.includes(role === 'worker' ? '--no-allow-unauthenticated' : '--allow-unauthenticated'));
      assert.ok(args.includes(role === 'worker' ? '--invoker-iam-check' : '--no-invoker-iam-check'));
      assert.equal(vars.APP_ENV, environment);
      assert.equal(vars.REQUIRE_AUTH_FOR_AI_ROUTES, 'true');
      assert.equal(vars.REQUIRE_APP_CHECK, 'true');
      assert.equal(vars.GOOGLE_PLAY_BILLING_ENABLED, 'false');
      assert.equal(vars.GOOGLE_PLAY_RTDN_ENABLED, 'false');
      assert.equal(vars.GOOGLE_CLOUD_LOCATION, 'global');
      assert.equal(vars.GEMINI_MODEL, 'gemini-3.5-flash');
      assert.equal(vars.GEMINI_HELPER_MODEL, 'gemini-3.5-flash-lite');
      assert.equal(vars.AI_STORY_MAX_GBP, '0.10');
      assert.equal(vars.AI_STORY_BUDGET_POLICY, 'warning_only');
      assert.equal(vars.AI_GBP_PER_USD, '0.85');
      assert.equal(vars.AI_PRICE_VALID_UNTIL, '2027-01-26');
      assert.equal(vars.WORKER_OIDC_AUDIENCE, c.environments[environment].workerUrl);
      assert.equal(vars.WORKER_OIDC_SERVICE_ACCOUNT, c.environments[environment].taskServiceAccount);
    }
    assert.doesNotMatch(JSON.stringify(commands), /--source(?:[= ]|\")|builds[\", ]+submit|docker[\", ]+build/);
  }
  for (const source of [cloud, read('infra/shelf/apply.mjs'), read('infra/shelf/cutover.mjs')].map(withoutComments)) {
    assert.doesNotMatch(source, /gcloud builds submit|--source[= ]|docker build|build-push-action|cloudbuild\.googleapis/);
  }
});

test('actual local plan entrypoints need no auth and invoke zero cloud/build tools even with future exported dates', t => {
  const dir = temporary(t); const log = join(dir, 'calls');
  for (const name of ['gcloud', 'firebase', 'docker', 'curl', 'wget', 'gh', 'npm', 'npx']) {
    writeFileSync(join(dir, name), '#!/bin/sh\nprintf "%s\\n" "$0 $*" >> "$CLOUD_TRAP"\nexit 93\n', { mode: 0o700 });
  }
  // Whitelist only local process essentials: no inherited ADC, tokens, proxies or cloud auth.
  const env = { PATH: `${dir}:${dirname(process.execPath)}:/usr/bin:/bin`, HOME: dir, CLOUD_TRAP: log,
    ALLOW_BILLABLE_CLOUD_OPERATIONS: 'false', NOW: '2099-01-01', EXPORT_DATE: '2099-01-01' };
  const run = (command, args) => spawnSync(command, args, { cwd: repo, env, encoding: 'utf8', timeout: 15000 });
  const direct = join(dir, 'workflow-plan');
  const preflightResult = run(process.execPath, ['scripts/shelf-preflight.mjs', '--output', direct]);
  assert.equal(preflightResult.status, 0, preflightResult.stderr);
  assert.match(preflightResult.stdout, /"cloudOperationsExecuted": false/);
  assert.match(preflightResult.stdout, /"schedulerJobsPerEnvironment": 130/);
  assert.match(preflightResult.stdout, /"dryRun": true/);
  const wrapper = join(dir, 'cutover-plan');
  const cutoverResult = run('/bin/bash', ['scripts/deploy-shelf-ready.sh', '--output', wrapper]);
  assert.equal(cutoverResult.status, 0, cutoverResult.stderr);
  assert.match(cutoverResult.stdout, /DRY RUN.*no cloud authentication or operations/);
  const locked = run('/bin/bash', ['scripts/deploy-shelf-ready.sh', '--apply', '--output', join(dir, 'blocked')]);
  assert.notEqual(locked.status, 0);
  assert.match(locked.stderr, /CLOUD_SPEND_LOCKED|CLOUD_BUDGET_APPROVAL_REQUIRED/);
  assert.equal(existsSync(log), false, 'No cloud/auth/build binary may be attempted');
  assert.equal(parseArgs([]).apply, false);
  for (const output of [direct, wrapper]) {
    const plan = JSON.parse(readFileSync(join(output, 'plan.json'), 'utf8'));
    assert.deepEqual(Object.keys(plan), ['staging', 'production']);
    for (const environment of Object.keys(plan)) {
      assert.equal(plan[environment].schedulerJobs, 130);
      assert.equal(JSON.parse(readFileSync(join(output, `${environment}-scheduler.json`), 'utf8')).length, 130);
      for (const role of ['api', 'worker']) {
        const vars = JSON.parse(readFileSync(join(output, `${environment}-${role}-env.json`), 'utf8'));
        assert.equal(vars.GOOGLE_PLAY_BILLING_ENABLED, 'false');
        assert.equal(vars.GOOGLE_PLAY_RTDN_ENABLED, 'false');
        assert.equal(vars.REQUIRE_AUTH_FOR_AI_ROUTES, 'true');
        assert.equal(vars.REQUIRE_APP_CHECK, 'true');
        assert.equal(vars.GOOGLE_CLOUD_LOCATION, 'global');
        assert.equal(vars.GEMINI_MODEL, 'gemini-3.5-flash');
        assert.equal(vars.GEMINI_HELPER_MODEL, 'gemini-3.5-flash-lite');
        assert.equal(vars.AI_STORY_MAX_GBP, '0.10');
        assert.equal(vars.AI_STORY_BUDGET_POLICY, 'warning_only');
        assert.equal(vars.AI_GBP_PER_USD, '0.85');
        assert.equal(vars.AI_PRICE_VALID_UNTIL, '2027-01-26');
      }
    }
  }
});
