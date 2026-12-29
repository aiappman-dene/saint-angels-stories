import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const root = new URL('../../', import.meta.url);
test('Android workflows prepare local-only emulator tools before npm test', () => {
  for (const name of ['android-debug.yml', 'android-release.yml']) {
    const source = fs.readFileSync(new URL(`.github/workflows/${name}`, root), 'utf8');
    assert.ok(source.indexOf('bash scripts/prepare-local-emulator-tests.sh') < source.indexOf('run: npm test'));
  }
});

test('actual emulator setup pins dependencies and downloads only the emulator with cloud credentials removed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shelf-emulator-ci-'));
  try {
    const bin = path.join(dir, 'bin'), calls = path.join(dir, 'calls'), envFile = path.join(dir, 'env');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'npm'), '#!/bin/bash\nprintf "npm %s\\n" "$*" >> "$CALLS"\n', { mode: 0o700 });
    fs.writeFileSync(path.join(bin, 'node'), `#!/bin/bash
set -euo pipefail
for name in GOOGLE_APPLICATION_CREDENTIALS FIREBASE_TOKEN GOOGLE_OAUTH_ACCESS_TOKEN CLOUDSDK_AUTH_ACCESS_TOKEN CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE; do
  test -z "\${!name:-}" || exit 99
done
printf 'node %s\\n' "$*" >> "$CALLS"
`, { mode: 0o700 });
    const result = spawnSync('bash', [new URL('scripts/prepare-local-emulator-tests.sh', root).pathname], {
      encoding: 'utf8', env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, RUNNER_TEMP: dir,
        GITHUB_ENV: envFile, CALLS: calls, GOOGLE_APPLICATION_CREDENTIALS: 'local-forbidden-fixture',
        FIREBASE_TOKEN: 'local-forbidden-fixture', GOOGLE_OAUTH_ACCESS_TOKEN: 'local-forbidden-fixture',
        CLOUDSDK_AUTH_ACCESS_TOKEN: 'local-forbidden-fixture', CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE: 'local-forbidden-fixture' },
    });
    assert.equal(result.status, 0, result.stderr);
    const observed = fs.readFileSync(calls, 'utf8');
    assert.match(observed, /@firebase\/rules-unit-testing@5\.0\.2 firebase@12\.19\.0 firebase-tools@15\.0\.0/);
    assert.match(observed, /setup:emulators:firestore --non-interactive/);
    assert.doesNotMatch(observed, /login|deploy|gcloud|saint-angels-stories --project/);
    const env = fs.readFileSync(envFile, 'utf8');
    assert.match(env, /OPERATIONS_EMULATOR_TOOLS=.*\/tools\/node_modules/);
    assert.match(env, /JAVA_TOOL_OPTIONS=-Xmx1536m/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'saint-angels-emulator-tests/config/configstore/firebase-tools.json'))).usage, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
