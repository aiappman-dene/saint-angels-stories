import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { protectArtifact } from '../android/private-debug-artifact.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'private-debug-artifact-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'private.apk');
  const encrypted = path.join(dir, 'private.apk.enc');
  const restored = path.join(dir, 'restored.apk');
  const key = randomBytes(32).toString('hex');
  const bytes = randomBytes(1024 * 1024 + 17);
  fs.writeFileSync(source, bytes);
  return { source, encrypted, restored, key, bytes };
}

test('private Debug artifact AES-GCM round trip retains exact bytes and private mode', async t => {
  const f = fixture(t);
  await protectArtifact('encrypt', f.source, f.encrypted, f.key);
  assert.notDeepEqual(fs.readFileSync(f.encrypted), f.bytes);
  await protectArtifact('decrypt', f.encrypted, f.restored, f.key);
  assert.deepEqual(fs.readFileSync(f.restored), f.bytes);
  assert.equal(fs.statSync(f.restored).mode & 0o777, 0o600);
});

test('private Debug encryption uses unique authenticated nonces', async t => {
  const f = fixture(t);
  await protectArtifact('encrypt', f.source, f.encrypted, f.key);
  await protectArtifact('encrypt', f.source, f.restored, f.key);
  assert.notDeepEqual(fs.readFileSync(f.encrypted), fs.readFileSync(f.restored));
});

test('tampered private artifact never publishes a decrypted output', async t => {
  const f = fixture(t);
  await protectArtifact('encrypt', f.source, f.encrypted, f.key);
  const bytes = fs.readFileSync(f.encrypted); bytes[100] ^= 1; fs.writeFileSync(f.encrypted, bytes);
  await assert.rejects(protectArtifact('decrypt', f.encrypted, f.restored, f.key), /protection failed/);
  assert.equal(fs.existsSync(f.restored), false);
  assert.equal(fs.existsSync(f.restored + '.partial'), false);
});

test('wrong private artifact key never publishes plaintext or key material', async t => {
  const f = fixture(t);
  await protectArtifact('encrypt', f.source, f.encrypted, f.key);
  await assert.rejects(protectArtifact('decrypt', f.encrypted, f.restored, randomBytes(32).toString('hex')), /protection failed/);
  assert.equal(fs.existsSync(f.restored), false);
});

test('missing keys and truncated artifacts fail closed', async t => {
  const f = fixture(t);
  await assert.rejects(protectArtifact('encrypt', f.source, f.encrypted, ''), /missing or invalid/);
  fs.writeFileSync(f.encrypted, 'not an encrypted APK');
  await assert.rejects(protectArtifact('decrypt', f.encrypted, f.restored, f.key), /protection failed/);
  assert.equal(fs.existsSync(f.restored), false);
});

test('public Debug workflow uploads only encrypted APK and native diagnostics', () => {
  const source = fs.readFileSync(new URL('../../.github/workflows/android-debug.yml', import.meta.url), 'utf8');
  const uploads = [...source.matchAll(/uses: actions\/upload-artifact@(?:v4|[0-9a-f]{40})[\s\S]*?(?=\n      - name:|$)/g)].map(m => m[0]);
  assert.equal(uploads.length, 2);
  for (const upload of uploads) {
    const line = upload.match(/^          path: (.+)$/m)?.[1];
    assert.ok(line?.endsWith('.enc'), 'No plaintext Debug APK, SDK logcat or test APK may be uploaded publicly');
    assert.doesNotMatch(upload, /ui-test-results\/\*\*/);
  }
  assert.ok(source.indexOf('name: Encrypt private Debug APK') < source.indexOf('name: Upload debug APK'));
  assert.ok(source.indexOf('name: Encrypt private native diagnostics') < source.indexOf('name: Upload opt-in emulator diagnostics'));
  const release = fs.readFileSync(new URL('../../.github/workflows/android-release.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(release, /SAINT_ANGELS_APP_CHECK_DEBUG_TOKEN|PRIVATE_DEBUG_ARTIFACT_KEY/);
});
