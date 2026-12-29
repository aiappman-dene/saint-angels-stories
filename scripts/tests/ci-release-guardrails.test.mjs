import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('../../', import.meta.url);
const workflow = name => readFileSync(new URL(`.github/workflows/${name}`, root), 'utf8');
const release = workflow('android-release.yml');
const backup = workflow('build-android-aab.yml');
const cloud = workflow('cloud-run-deploy.yml');

function steps(source) {
  return [...source.matchAll(/^      - name: (.+)\n([\s\S]*?)(?=^      - name: |$(?![\s\S]))/gm)]
    .map(match => ({ name: match[1], body: match[2] }));
}
function script(source, name) {
  const step = steps(source).find(item => item.name === name);
  assert.ok(step, `Missing step ${name}`);
  const lines = step.body.split('\n');
  const start = lines.findIndex(line => line === '        run: |');
  assert.ok(start >= 0, `Missing script ${name}`);
  const code = [];
  for (const line of lines.slice(start + 1)) {
    if (line && !line.startsWith('          ')) break;
    code.push(line.slice(10));
  }
  return code.join('\n');
}

const releaseValidation = script(release, 'Validate release secrets');
const backupValidation = script(backup, 'Validate required release inputs');
const health = script(cloud, 'Set BASE_URL and verify health');

function validate(code, overrides = {}) {
  return spawnSync('bash', ['-c', code], {
    encoding: 'utf8',
    env: {
      ...process.env,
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

test('disabled OTA cannot authenticate, prepare gcloud, or upload a bundle', () => {
  const uploadSteps = steps(release).filter(item => /self-hosted OTA upload|self-hosted OTA bundle/.test(item.name));
  assert.equal(uploadSteps.length, 3);
  for (const step of uploadSteps) assert.match(step.body, /if: env\.OTA_ENABLED == 'true' &&/);
});

test('both release toolchains use Java 21 as required by the installed Capacitor module', () => {
  assert.match(release, /java-version: "21"/);
  assert.match(backup, /java-version: "21"/);
  assert.match(readFileSync(new URL('node_modules/@capacitor/android/capacitor/build.gradle', root), 'utf8'), /JavaVersion\.VERSION_21/);
});

test('OIDC token minting uses IAM Credentials, the exact worker audience and email without broad impersonation', () => {
  assert.doesNotMatch(cloud, /print-identity-token|--impersonate-service-account/);
  assert.match(health, /print-access-token/);
  assert.match(health, /\$RUNTIME_SERVICE_ACCOUNT:generateIdToken/);
  assert.match(health, /includeEmail/);
  assert.match(health, /audience.*\$WORKER_URL/);
  assert.match(health, /::add-mask::\$WORKER_TOKEN/);
  assert.match(cloud, /roles\/iam\.serviceAccountOpenIdTokenCreator/);
});

test('manual verification defaults to read-only and all deployment steps are guarded', () => {
  assert.match(cloud, /verify_only:[\s\S]*?type: boolean\n        default: true/);
  for (const name of ['Configure Docker authentication', 'Deploy Firestore rules and indexes', 'Build and push container', 'Deploy Cloud Run service']) {
    assert.match(steps(cloud).find(item => item.name === name).body, /if: env\.VERIFY_ONLY != 'true'/);
  }
  assert.match(workflow('validate.yml'), /on:\n  workflow_dispatch:/);
  assert.equal((cloud.match(/--min=0/g) || []).length, 2);
  assert.equal((cloud.match(/GOOGLE_PLAY_BILLING_ENABLED=false/g) || []).length, 2);
  assert.equal((cloud.match(/GOOGLE_PLAY_RTDN_ENABLED=false/g) || []).length, 2);
  assert.match(cloud, /--no-allow-unauthenticated/);
  assert.match(cloud, /REQUIRE_AUTH_FOR_AI_ROUTES=true.*REQUIRE_APP_CHECK=true/);
  assert.match(cloud, /GEMINI_MODEL=gemini-3\.5-flash/);
});

test('actual read-only health script mints and uses a token with no resource mutations; deploy branch still updates both URLs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ci-health-'));
  try {
    const log = join(dir, 'calls');
    writeFileSync(join(dir, 'gcloud'), `#!/bin/bash
printf 'gcloud %s\\n' "$*" >> "$CALL_LOG"
case "$*" in
  'run services describe saint-angels-stories-api '*) printf 'https://api.example.invalid\\n' ;;
  'run services describe saint-angels-stories-worker '*) printf 'https://worker.example.invalid\\n' ;;
  'auth print-access-token') printf 'fixture-access-token\\n' ;;
  'run services update '*) test "$VERIFY_ONLY" != true ;;
  *) echo 'Unexpected or unsafe gcloud command' >&2; exit 66 ;;
esac
`, { mode: 0o700 });
    writeFileSync(join(dir, 'curl'), `#!/bin/bash
printf 'curl %s\\n' "$*" >> "$CALL_LOG"
case "$*" in
  *':generateIdToken'*) printf '{"token":"fixture-runtime-id-token"}\\n' ;;
  *) printf 'OK\\n' ;;
esac
`, { mode: 0o700 });
    for (const verify of ['true', 'false']) {
      writeFileSync(log, '');
      const result = spawnSync('bash', ['-c', health], {
        encoding: 'utf8',
        env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, CALL_LOG: log,
          VERIFY_ONLY: verify, PROJECT_ID: 'fixture-project', REGION: 'europe-west2',
          SERVICE: 'saint-angels-stories-api', WORKER_SERVICE: 'saint-angels-stories-worker',
          RUNTIME_SERVICE_ACCOUNT: 'runtime@fixture-project.iam.gserviceaccount.com',
          GITHUB_STEP_SUMMARY: '/dev/null' },
      });
      assert.equal(result.status, 0, result.stderr);
      const calls = readFileSync(log, 'utf8');
      assert.equal((calls.match(/gcloud run services update /g) || []).length, verify === 'true' ? 0 : 2);
      assert.match(calls, /\{"audience":"https:\/\/worker\.example\.invalid","includeEmail":true\}/);
      assert.match(calls, /runtime@fixture-project\.iam\.gserviceaccount\.com:generateIdToken/);
      assert.match(calls, /Authorization: Bearer fixture-runtime-id-token https:\/\/worker\.example\.invalid\/health/);
      assert.doesNotMatch(calls, /docker|gcloud run deploy|firebase.*deploy|storage cp/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
