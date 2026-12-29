import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, existsSync, cpSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../../', import.meta.url));
const workflow = readFileSync(join(root, '.github/workflows/validate.yml'), 'utf8');
const runner = join(root, 'scripts/android/run-native-offline-check.sh');
const operations = readFileSync(join(root, 'scripts/tests/global-operations.test.mjs'), 'utf8');
const emulatedNames = [...operations.matchAll(/^emuTest\("([^"]+)",/gm)].map(match => match[1]);
function script(name) {
  const block = workflow.split(`      - name: ${name}\n`)[1]?.split(/\n      - (?:name:|uses:)/)[0];
  assert.ok(block, `Missing workflow step: ${name}`);
  const code = block.split('        run: |\n')[1];
  assert.ok(code, `Missing multiline script: ${name}`);
  return code.split('\n').map(line => line.startsWith('          ') ? line.slice(10) : line).join('\n');
}
function put(path, content, executable = false) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content, { mode: executable ? 0o700 : 0o600 });
}
function temporary(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'sa-final-ci-fixture-'));
  try { return fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
function shell(code, cwd, overrides = {}) {
  return spawnSync('bash', ['-c', code], {
    cwd, encoding: 'utf8', timeout: 45000,
    env: { ...process.env, ...overrides }, maxBuffer: 4 * 1024 * 1024,
  });
}
function goodTranscript() {
  return `${emulatedNames.map((name, i) => `ok ${i + 1} - EMULATED ${name}`).join('\n')}\n1..${emulatedNames.length}\n# tests ${emulatedNames.length}\n# pass ${emulatedNames.length}\n# fail 0\n# cancelled 0\n# skipped 0\n# todo 0\n`;
}
function ciFixture(dir) {
  const tools = join(dir, 'temp/operations-emulator-tools/node_modules');
  const env = {
    RUNNER_TEMP: join(dir, 'temp'), GITHUB_WORKSPACE: dir, GITHUB_ENV: join(dir, 'github-env'),
    OPERATIONS_EMULATOR_TOOLS: tools, PATH: `${dir}/bin:${process.env.PATH}`,
    CALL_LOG: join(dir, 'calls'), FIXTURE_TRANSCRIPT: join(dir, 'transcript'),
    // Deliberately present in the caller; the helper must remove all of them.
    GOOGLE_APPLICATION_CREDENTIALS: 'fixture-not-a-credential', FIREBASE_TOKEN: 'fixture-not-a-token',
    GOOGLE_OAUTH_ACCESS_TOKEN: 'fixture-not-a-token', CLOUDSDK_AUTH_ACCESS_TOKEN: 'fixture-not-a-token',
    CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE: 'fixture-not-a-credential',
  };
  for (const [name, version] of [['@firebase/rules-unit-testing', '5.0.2'], ['firebase', '12.19.0'], ['firebase-tools', '15.0.0']]) {
    put(join(tools, name, 'package.json'), JSON.stringify({ version }));
  }
  put(join(dir, 'scripts/tests/global-operations.test.mjs'), operations);
  put(join(dir, 'bin/npm'), '#!/bin/bash\nprintf "%s\\n" "$*" >> "$CALL_LOG"\n', true);
  put(join(tools, '.bin/firebase'), `#!/bin/bash
set -eu
for key in GOOGLE_APPLICATION_CREDENTIALS FIREBASE_TOKEN GOOGLE_OAUTH_ACCESS_TOKEN CLOUDSDK_AUTH_ACCESS_TOKEN CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE; do
  test -z "\${!key:-}" || exit 89
done
printf 'firebase %s\\n' "$*" >> "$CALL_LOG"
test "$XDG_CONFIG_HOME" = "$RUNNER_TEMP/operations-emulator-config"
grep -q '"usage":false' "$XDG_CONFIG_HOME/configstore/firebase-tools.json"
cat "$FIXTURE_TRANSCRIPT"
exit "\${FIXTURE_FIREBASE_STATUS:-0}"
`, true);
  const prepared = shell(script('Prepare standalone loopback emulator tooling'), dir, env);
  assert.equal(prepared.status, 0, prepared.stderr);
  put(env.FIXTURE_TRANSCRIPT, goodTranscript());
  return { env, tools, run: (command = 'test', extra = {}) => shell('bash "$RUNNER_TEMP/run-emulated-validation.sh" ' + command, dir, { ...env, ...extra }) };
}

test('validation keeps public free manual CI, existing checks and isolated Java21 demo emulator', () => {
  assert.match(workflow, /on:\n  workflow_dispatch:/);
  assert.match(workflow, /if: github\.event\.repository\.private == false\n    runs-on: ubuntu-latest/);
  assert.match(workflow, /permissions:\n  contents: read/);
  assert.match(workflow, /persist-credentials: false/);
  assert.match(workflow, /java-version: "21"/);
  assert.match(workflow, /OPERATIONS_EMULATOR_TESTS: "true"/);
  assert.match(workflow, /FIRESTORE_EMULATOR_HOST: 127\.0\.0\.1:8187/);
  assert.match(workflow, /run-emulated-validation\.sh" test/);
  assert.match(workflow, /run-emulated-validation\.sh" build/);
  for (const check of ['scripts/test-localized-screens.py', 'Required runbook files present', 'No secrets committed', 'No hardcoded secrets in source', 'Public images present', 'Health endpoint defined in server', 'Firestore rules present and non-empty']) assert.ok(workflow.includes(check), check);
  assert.match(workflow, /name: Upload full validation logs even on failure\n        if: always\(\)/);
  assert.match(workflow, /validation-results\/\*\*/);
  assert.doesNotMatch(workflow, /google-github-actions\/auth|gcloud |^\s*run: firebase login|^\s*run: firebase deploy|\$\{\{\s*secrets\./m);
  assert.ok(emulatedNames.length >= 19);
  const packageJson = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.match(packageJson.scripts.test, /scripts\/tests\/\*\.test\.mjs/);
  for (const match of workflow.matchAll(/^      - name: (.+)\n/gm)) {
    const block = workflow.split(match[0])[1].split(/\n      - (?:name:|uses:)/)[0];
    if (!block.includes('        run: |')) continue;
    const parsed = spawnSync('bash', ['-n'], { input: script(match[1]), encoding: 'utf8' });
    assert.equal(parsed.status, 0, `${match[1]}: ${parsed.stderr}`);
  }
  assert.equal(spawnSync('bash', ['-n', runner], { encoding: 'utf8' }).status, 0);
});

test('actual CI preparation writes temp tools/config only with exact dependency versions and loopback ports', () => temporary(dir => {
  const { env } = ciFixture(dir);
  const calls = readFileSync(env.CALL_LOG, 'utf8');
  assert.match(calls, /install --prefix .*\/temp\/operations-emulator-tools --no-audit --no-fund --save-exact @firebase\/rules-unit-testing@5\.0\.2 firebase@12\.19\.0 firebase-tools@15\.0\.0/);
  assert.equal(existsSync(join(dir, 'package.json')), false);
  assert.equal(existsSync(join(dir, 'package-lock.json')), false);
  const config = JSON.parse(readFileSync(join(env.RUNNER_TEMP, 'operations-emulator.json'), 'utf8'));
  assert.deepEqual(config.firestore, { rules: join(dir, 'firestore.rules'), indexes: join(dir, 'firestore.indexes.json') });
  assert.deepEqual(config.emulators, { firestore: { host: '127.0.0.1', port: 8187 }, hub: { host: '127.0.0.1', port: 4487 }, logging: { host: '127.0.0.1', port: 4587 }, ui: { enabled: false }, singleProjectMode: true });
  assert.equal(readFileSync(join(dir, 'validation-results/firebase-emulator-config.json'), 'utf8'), readFileSync(join(env.RUNNER_TEMP, 'operations-emulator.json'), 'utf8'));
}));

test('actual CI helper requires every emulator result, zero bad counters and retains complete logs for test AND build', () => temporary(dir => {
  const fixture = ciFixture(dir);
  for (const command of ['test', 'build']) {
    const result = fixture.run(command);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, new RegExp(`Strict validation: ${emulatedNames.length} emulator tests passed`));
    assert.equal(readFileSync(join(dir, `validation-results/npm-${command}.log`), 'utf8'), goodTranscript());
  }
  assert.match(readFileSync(fixture.env.CALL_LOG, 'utf8'), /firebase emulators:exec --only firestore --project demo-saint-angels-operations --config .* --non-interactive npm run test/);
  assert.match(readFileSync(fixture.env.CALL_LOG, 'utf8'), /--non-interactive npm run build/);
  put(fixture.env.FIXTURE_TRANSCRIPT, goodTranscript() + 'ok 99 - EMULATED independent shelf security suite\n');
  assert.equal(fixture.run().status, 0, 'Additional passing emulator suites must not masquerade as missing operations tests');
  const bad = [
    ...['fail', 'cancelled', 'skipped', 'todo'].map(metric => goodTranscript().replace(`# ${metric} 0`, `# ${metric} 1`)),
    goodTranscript().replace('# skipped 0\n', ''),
    goodTranscript().replaceAll(/^# .+\n/gm, ''),
    goodTranscript().replace(/^ok 1 - EMULATED .+\n/m, ''),
    goodTranscript() + `ok 99 - EMULATED ${emulatedNames[0]}\n`,
    goodTranscript() + 'ok 99 - fixture # TODO unfinished\n',
    goodTranscript() + 'ok 99 - fixture # SKIP unavailable\n',
    goodTranscript() + 'not ok 99 - fixture\n',
    '# tests 1\n# fail 1\n# cancelled 0\n# skipped 0\n# todo 0\n' + goodTranscript(),
  ];
  for (const transcript of bad) {
    put(fixture.env.FIXTURE_TRANSCRIPT, transcript);
    const result = fixture.run();
    assert.notEqual(result.status, 0, `Wrongly accepted: ${transcript}`);
    assert.equal(readFileSync(join(dir, 'validation-results/npm-test.log'), 'utf8'), transcript);
  }
  put(fixture.env.FIXTURE_TRANSCRIPT, goodTranscript());
  assert.equal(fixture.run('deploy').status, 2);
}));

test('actual CI helper preserves upstream failure despite tee and fails when evidence cannot be saved', () => temporary(dir => {
  const fixture = ciFixture(dir);
  assert.equal(fixture.run('test', { FIXTURE_FIREBASE_STATUS: '37' }).status, 37);
  put(join(dir, 'bin/tee'), '#!/bin/bash\ncat > "$1"\nexit 42\n', true);
  assert.equal(fixture.run().status, 42);
  assert.equal(fixture.run('test', { FIXTURE_FIREBASE_STATUS: '37' }).status, 37);
}));

// This adb executable is a local command-contract fixture, not Android runtime
// evidence. It rejects every unrecognized command and never contacts a device.
const adbFixture = `#!/usr/bin/env node
const fs = require('node:fs'), path = require('node:path');
const a = process.argv.slice(2), cmd = a.join(' '), mode = process.env.FIXTURE_MODE;
const stateFile = path.join(process.env.FIXTURE_ROOT, 'state.json');
const s = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile)) : { round: 0, instrument: 0, blocked: false, alive: false };
fs.appendFileSync(process.env.CALL_LOG, cmd + '\\n');
function done(text = '', code = 0) { fs.writeFileSync(stateFile, JSON.stringify(s)); if (text) process.stdout.write(text + '\\n'); process.exit(code); }
if (cmd === 'root' || cmd === 'wait-for-device') done();
if (cmd === 'shell id' || cmd === 'shell su 0 id') done('uid=0(root) gid=0(root)');
if (cmd === 'shell getprop ro.kernel.qemu') done('1');
if (cmd === 'shell sh -s') {
  const script = fs.readFileSync(0, 'utf8');
  if (!script.includes('for tool in iptables ip6tables')) done('', 71);
  if (mode === 'firewall-fail') done('fixture IPv6 install denied', 1);
  s.blocked = true;
  done('OFFLINE_FIREWALL_READY ipv4=deny ipv6=deny root=verified before_app_launch=true');
}
if (cmd === 'shell dumpsys webviewupdate') done('Fixture WebView');
if (/^shell su 0 (iptables|ip6tables)/.test(cmd)) {
  if (mode === 'firewall-dropped' && s.instrument > 0) done('-P OUTPUT ACCEPT');
  if (cmd.endsWith('-S OUTPUT')) done('-P OUTPUT ACCEPT\\n-A OUTPUT -j SA_OFFLINE');
  if (cmd.endsWith('-S SA_OFFLINE')) done('-N SA_OFFLINE\\n-A SA_OFFLINE -o lo -j RETURN\\n-A SA_OFFLINE -j REJECT');
  if (cmd.includes('-L SA_OFFLINE')) done('Fixture firewall counters');
}
if (a[0] === 'install') { if (!s.blocked) done('installed before denial', 72); done('Success'); }
if (cmd === 'shell pm clear com.saintangelsstories.app') {
  s.round++; s.alive = false;
  fs.rmSync(path.join(process.env.FIXTURE_ROOT, 'device-evidence'), { recursive: true, force: true });
  done(mode === 'clear-fail' ? 'Failed' : 'Success');
}
if (cmd === 'logcat -c') done();
if (cmd === 'logcat -d -v threadtime') done('Fixture log round ' + s.round);
if (cmd === 'exec-out screencap -p') done('fixture screenshot ' + s.round);
if (cmd === 'shell am start -W -n com.saintangelsstories.app/.MainActivity') { s.alive = mode !== 'missing-prestop'; done('Status: ok'); }
if (cmd === 'shell pidof com.saintangelsstories.app') {
  if (s.stopped && mode === 'pidof-error') { process.stderr.write('fixture adb disconnected'); done('', 2); }
  if (s.stopped && mode === 'pidof-empty-success') done();
  if (s.stopped && mode === 'pidof-output-failure') done('9876', 1);
  if (s.alive) done('1234');
  done('', 1);
}
if (cmd === 'shell am force-stop com.saintangelsstories.app') { s.alive = mode === 'surviving-process'; s.stopped = true; done(); }
if (cmd.startsWith('shell am instrument ')) {
  if (!s.blocked) done('launch before denial', 73);
  const phase = a[a.indexOf('offlinePhase') + 1];
  if (phase === 'process-restart' && !s.stopped) done('not stopped', 74);
  s.instrument++; s.alive = false; s.stopped = false;
  const target = path.join(process.env.FIXTURE_ROOT, 'device-evidence', phase);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'cold-start.png'), 'fixture native screenshot round ' + s.round);
  if (mode === 'instrument-fail') done('FAILURES!!!', 1);
  if (mode === 'instrument-missing') done('INSTRUMENTATION_CODE: -1');
  if (mode === 'instrument-skip') done('OK (1 test)\\nskipped fixture');
  done('OK (1 test)');
}
if (a[0] === 'pull') {
  if (mode === 'pull-fail') done('fixture evidence unreadable', 1);
  const target = path.join(a[2], 'offline-evidence');
  fs.mkdirSync(a[2], { recursive: true });
  const source = path.join(process.env.FIXTURE_ROOT, 'device-evidence');
  if (fs.existsSync(source)) fs.cpSync(source, target, { recursive: true });
  done('fixture evidence copied');
}
process.stderr.write('Unrecognized fixture adb command: ' + cmd); done('', 75);
`;
function offlineFixture(dir, mode = 'pass') {
  put(join(dir, 'bin/adb'), adbFixture, true);
  put(join(dir, 'bin/timeout'), '#!/bin/bash\nshift\nexec "$@"\n', true);
  for (const path of ['ui-test-apk/app-customer-debug.apk', 'android/app/build/outputs/apk/androidTest/customer/debug/app-customer-debug-androidTest.apk']) put(join(dir, path), 'fixture APK bytes; not an application');
  const firewallPath = join(dir, 'scripts/android/deny-device-egress.sh');
  mkdirSync(dirname(firewallPath), { recursive: true });
  cpSync(join(root, 'scripts/android/deny-device-egress.sh'), firewallPath);
  const env = { PATH: `${dir}/bin:${process.env.PATH}`, FIXTURE_MODE: mode, FIXTURE_ROOT: dir, CALL_LOG: join(dir, 'calls') };
  const result = shell(`bash ${JSON.stringify(runner)}`, dir, env);
  return { result, calls: readFileSync(env.CALL_LOG, 'utf8').trim().split('\n'), out: join(dir, 'ui-test-results') };
}
function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(item => item.isDirectory() ? files(join(dir, item.name)) : [join(dir, item.name)]);
}

test('actual offline runner performs three fresh cold-start/restart rounds behind permanent dual-stack denial', () => temporary(dir => {
  const { result, calls, out } = offlineFixture(dir);
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(calls.filter(cmd => cmd.startsWith('install ')).length, 2);
  const firewall = calls.indexOf('shell sh -s');
  assert.ok(firewall >= 0 && firewall < calls.findIndex(cmd => cmd.startsWith('install ')));
  const clear = calls.flatMap((cmd, i) => cmd === 'shell pm clear com.saintangelsstories.app' ? [i] : []);
  assert.equal(clear.length, 3);
  for (let round = 1; round <= 3; round++) {
    const commands = calls.slice(clear[round - 1], clear[round] ?? calls.length);
    const instrumentation = commands.filter(cmd => cmd.startsWith('shell am instrument '));
    assert.equal(instrumentation.length, 2);
    assert.match(instrumentation[0], /offlinePhase cold-start/);
    assert.match(instrumentation[1], /offlinePhase process-restart/);
    const stop = commands.indexOf('shell am force-stop com.saintangelsstories.app');
    assert.ok(stop > commands.indexOf(instrumentation[0]) && stop < commands.indexOf(instrumentation[1]));
    assert.equal(commands[stop - 1], 'shell pidof com.saintangelsstories.app');
    assert.equal(commands[stop + 1], 'shell pidof com.saintangelsstories.app');
    for (const phase of ['cold-start', 'process-restart']) {
      const path = join(out, `round-${round}`, phase);
      for (const name of [`instrumentation-round-${round}-${phase}.txt`, `logcat-round-${round}-${phase}.txt`, `screen-round-${round}-${phase}.png`, `pull-evidence-round-${round}-${phase}.txt`]) assert.ok(existsSync(join(path, name)), name);
      assert.equal(readFileSync(join(path, 'native/offline-evidence', phase, 'cold-start.png'), 'utf8'), `fixture native screenshot round ${round}`);
    }
  }
  assert.equal(files(out).filter(path => /instrumentation-round-\d-(cold-start|process-restart)\.txt$/.test(path)).length, 6);
  assert.match(readFileSync(join(out, 'scope.txt'), 'utf8'), /three independent/);
  assert.ok(existsSync(join(out, 'final-screen.png')));
  const source = readFileSync(runner, 'utf8');
  assert.doesNotMatch(source, /curl |svc wifi|svc data|iptables[^\n]*(?:-F|-D)|setWebViewClient|FIREBASE_AUTH_EMULATOR_HOST/);
}));

for (const mode of ['firewall-fail', 'firewall-dropped', 'clear-fail', 'missing-prestop', 'surviving-process', 'pidof-error', 'pidof-empty-success', 'pidof-output-failure', 'instrument-fail', 'instrument-missing', 'instrument-skip', 'pull-fail']) {
  test(`actual offline runner fails closed and retains diagnostics: ${mode}`, () => temporary(dir => {
    const { result, calls, out } = offlineFixture(dir, mode);
    assert.notEqual(result.status, 0, result.stdout + result.stderr);
    assert.equal(existsSync(join(out, 'scope.txt')), false);
    assert.ok(existsSync(join(out, 'logcat.txt')));
    assert.ok(existsSync(join(out, 'ipv4-final.txt')));
    assert.ok(existsSync(join(out, 'ipv6-final.txt')));
    if (mode === 'firewall-fail') assert.equal(calls.some(cmd => cmd.startsWith('install ') || cmd.includes('am instrument')), false);
    if (['missing-prestop', 'surviving-process', 'pidof-error', 'pidof-empty-success', 'pidof-output-failure'].includes(mode)) assert.equal(calls.filter(cmd => cmd.startsWith('shell am instrument ')).length, 1);
    assert.ok(calls.filter(cmd => cmd === 'shell pm clear com.saintangelsstories.app').length <= 1);
  }));
}
