import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = fileURLToPath(new URL('../../', import.meta.url));
const tokenEnv = 'SAINT_ANGELS_APP_CHECK_DEBUG_TOKEN';
// Nonregistered, synthetic fixtures only. Never read or forward a real debug secret.
const syntheticToken = '00000000-0000-4000-8000-000000000001';
const malformedToken = 'synthetic-invalid-uuid-not-a-secret';
const gradleSource = await readFile(path.join(root, 'android/app/build.gradle'), 'utf8');
const mainSource = await readFile(path.join(root,
  'android/app/src/main/java/com/saintangelsstories/app/SaintAngelsApplication.java'), 'utf8');
const debugSource = await readFile(path.join(root,
  'android/app/src/debug/java/com/saintangelsstories/app/AppCheckProviderInstaller.java'), 'utf8');
const releaseSource = await readFile(path.join(root,
  'android/app/src/release/java/com/saintangelsstories/app/AppCheckProviderInstaller.java'), 'utf8');

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, options);
    let output = '';
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    child.on('error', reject);
    child.on('close', code => resolve({ code, output }));
  });
}

async function filesUnder(directory) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? filesUnder(path.join(directory, entry.name)) : [path.join(directory, entry.name)]))).flat();
}

async function joinedFiles(directory) {
  const files = await filesUnder(directory);
  return Buffer.concat(await Promise.all(files.map(file => readFile(file)))).toString('latin1');
}

function succeeded(result) {
  // Failure diagnostics contain only fixture values, never inherited credentials.
  assert.equal(result.code, 0, result.output);
  assert.ok(result.output.includes('BUILD SUCCESSFUL'));
}

test('Compile-time source sets keep official debug APIs out of main/release', () => {
  assert.match(mainSource, /AppCheckProviderInstaller\.install\(app\)/);
  assert.match(releaseSource, /PlayIntegrityAppCheckProviderFactory\.getInstance\(\)/);
  assert.doesNotMatch(mainSource + releaseSource,
    /DebugAppCheckProviderFactory|firebase_app_check_debug_token|SAINT_ANGELS_APP_CHECK_DEBUG_TOKEN/);
  assert.match(debugSource, /BuildConfig\.DEBUG && !BuildConfig\.ADMIN_APP/);
  assert.match(debugSource, /firebase_app_check_debug_token\)\.isEmpty\(\)/);
  assert.match(debugSource, /DebugAppCheckProviderFactory\.getInstance\(\)/);
  assert.match(debugSource, /else\s*\{[\s\S]*PlayIntegrityAppCheckProviderFactory\.getInstance\(\)/);
  assert.doesNotMatch(debugSource, /InternalDebugSecretProvider|StorageHelper|SharedPreferences|UUID\.randomUUID|Log\./);
  assert.match(gradleSource, /debugImplementation "com\.google\.firebase:firebase-appcheck-debug:20\.1\.1"/);
  assert.doesNotMatch(gradleSource, /(?:^|\n)\s*(?:implementation|releaseImplementation).*firebase-appcheck-debug/m);
  assert.match(gradleSource, /selector\(\)\.withBuildType\('debug'\)\.withFlavor\('edition', 'customer'\)/);
  assert.doesNotMatch(gradleSource, /buildConfigField[^\n]*(?:DEBUG_TOKEN|firebase_app_check_debug_token)/);
});

// Opt in for SDK-dependent checks: RUN_ANDROID_APP_CHECK_ISOLATION=1 node --test ...
// These build the real Android project in /tmp, with the real Maven SDK, not a
// hand-written provider/exchanger. No APK, signing, Firebase, or cloud calls occur.
// Public CI can run the same tests: all embedded tokens below are synthetic.
if (process.env.RUN_ANDROID_APP_CHECK_ISOLATION === '1') {
test('Actual Gradle and Maven AAR isolate private customerDebug from production', {
  timeout: 20 * 60 * 1000,
}, async t => {
  const fixture = await mkdtemp(path.join(tmpdir(), 'saint-appcheck-isolation-'));
  t.after(() => rm(fixture, { recursive: true, force: true }));
  const android = path.join(fixture, 'android');
  await cp(path.join(root, 'android'), android, {
    recursive: true,
    filter: source => {
      const relative = path.relative(path.join(root, 'android'), source);
      return !relative.split(path.sep).some(part => part === 'build' || part === '.gradle') &&
        !['keystore.properties', 'local.properties', 'google-services.json'].includes(path.basename(source)) &&
        !/\.(?:jks|keystore|apk|aab)$/.test(source);
    },
  });
  await symlink(path.join(root, 'node_modules'), path.join(fixture, 'node_modules'), 'dir');
  // Release configuration requires the file, but these tests never run signing.
  await writeFile(path.join(android, 'keystore.properties'),
    'storeFile=synthetic-unused.jks\nstorePassword=synthetic\nkeyAlias=synthetic\nkeyPassword=synthetic\n');
  let sdkDirectory = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT;
  if (!sdkDirectory) {
    const localProperties = await readFile(path.join(root, 'android/local.properties'), 'utf8');
    const sdkLine = localProperties.split(/\r?\n/).find(line => line.startsWith('sdk.dir='));
    assert.ok(sdkLine, 'Set ANDROID_HOME or provide sdk.dir for SDK-dependent tests');
    sdkDirectory = sdkLine.slice('sdk.dir='.length);
    await writeFile(path.join(android, 'local.properties'), `${sdkLine}\n`);
  }
  const baseEnv = { ...process.env, ANDROID_VERSION_CODE: '1',
    REGISTERED_DEBUG_SIGNING: 'false', GOOGLE_PLAY_BILLING_ENABLED: 'false',
    // Repository wrapper uses this on the ARM sandbox; CI may override it.
    AAPT2_X86_64_PATH: process.env.AAPT2_X86_64_PATH || path.join(sdkDirectory, 'build-tools/36.0.0/aapt2') };
  delete baseEnv[tokenEnv];
  delete baseEnv.APP_CHECK_DEBUG_TOKEN_FROM_CI;
  const gradle = async (tasks, token) => {
    const env = { ...baseEnv };
    if (token !== undefined) env[tokenEnv] = token;
    return run(path.join(android, 'gradlew'), [...tasks, '--no-daemon', '--no-configuration-cache',
      '--console=plain', '--max-workers=2'], { cwd: android, env });
  };
  const variantParts = variant => variant.replace(/(Debug|Release)$/, '/$1').toLowerCase();
  const generatedRes = variant => path.join(android, 'app/build/generated/res/resValues', variantParts(variant));
  const generatedConfig = variant => path.join(android, 'app/build/generated/source/buildConfig', variantParts(variant));
  const classes = variant => path.join(android, 'app/build/intermediates/javac', variant);

  await t.test('Injected UUID compiles against the real public SDK/resource API in customerDebug only', async () => {
    const result = await gradle([':app:compileCustomerDebugJavaWithJavac'], syntheticToken);
    succeeded(result);
    assert.ok(!result.output.includes(syntheticToken), 'Gradle must not log the token');
    const res = await joinedFiles(generatedRes('customerDebug'));
    assert.ok(res.includes('firebase_app_check_debug_token'));
    assert.ok(res.includes(syntheticToken));
    assert.ok(!(await joinedFiles(generatedConfig('customerDebug'))).includes(syntheticToken));
    const bytecode = await joinedFiles(classes('customerDebug'));
    assert.ok(bytecode.includes('DebugAppCheckProviderFactory'));
    assert.ok(bytecode.includes('PlayIntegrityAppCheckProviderFactory'));
    assert.ok(!bytecode.includes(syntheticToken));
    const dependencies = await gradle([':app:dependencies', '--configuration', 'customerDebugRuntimeClasspath']);
    succeeded(dependencies);
    assert.match(dependencies.output, /firebase-appcheck-debug:20\.1\.1/);
    assert.match(dependencies.output, /firebase-appcheck-playintegrity:19\.0\.1/);
    assert.match(dependencies.output, /firebase-appcheck:20\.1\.1|firebase-appcheck:19\.0\.1 -> 20\.1\.1/);
    const gradleHome = process.env.GRADLE_USER_HOME || path.join(process.env.HOME, '.gradle');
    const aarFiles = await filesUnder(path.join(gradleHome, 'caches/modules-2/files-2.1/com.google.firebase/firebase-appcheck-debug/20.1.1'));
    const aar = aarFiles.find(file => file.endsWith('.aar'));
    assert.ok(aar, 'Check the actual resolved Maven AAR, not upstream main alone');
    const resource = await run('unzip', ['-p', aar, 'res/values/values.xml']);
    assert.equal(resource.code, 0);
    assert.match(resource.output, /<string name="firebase_app_check_debug_token" translatable="false"\/>/);
    const jar = path.join(fixture, 'sdk-debug-classes.jar');
    // Binary extraction keeps the original published SDK classes intact.
    const extraction = await run('bash', ['-c', 'unzip -p "$1" classes.jar > "$2"', 'fixture', aar, jar]);
    assert.equal(extraction.code, 0);
    const officialBytecode = await run('javap', ['-p', '-c', '-classpath', jar,
      'com.google.firebase.appcheck.debug.internal.DebugAppCheckProvider']);
    assert.equal(officialBytecode.code, 0);
    assert.match(officialBytecode.output, /R\$string\.firebase_app_check_debug_token/);
    assert.match(officialBytecode.output, /ApplicationInfo\.flags:I[\s\S]*iconst_2[\s\S]*iand/);
    assert.match(officialBytecode.output, /Ignoring token/);
  });

  await t.test('No-token/empty-token rebuild removes stale generated secret and keeps Play Integrity default', async () => {
    succeeded(await gradle([':app:generateCustomerDebugResValues', ':app:generateCustomerDebugBuildConfig']));
    assert.ok(!(await joinedFiles(generatedRes('customerDebug'))).includes(syntheticToken));
    assert.ok(!(await joinedFiles(generatedConfig('customerDebug'))).includes(syntheticToken));
    succeeded(await gradle([':app:generateCustomerDebugResValues'], ''));
    assert.ok(!(await joinedFiles(generatedRes('customerDebug'))).includes(syntheticToken));
  });

  await t.test('Malformed private-debug UUID fails without printing its value', async () => {
    const result = await gradle([':app:generateCustomerDebugResValues'], malformedToken);
    assert.notEqual(result.code, 0);
    assert.match(result.output, /must be a canonical UUIDv4; value withheld/);
    assert.ok(!result.output.includes(malformedToken));
  });

  await t.test('Release ignores even malformed environment and compiles only Play Integrity', async () => {
    const result = await gradle([':app:compileCustomerReleaseJavaWithJavac'], malformedToken);
    succeeded(result);
    assert.ok(!result.output.includes(malformedToken));
    const bytecode = await joinedFiles(classes('customerRelease'));
    assert.ok(bytecode.includes('PlayIntegrityAppCheckProviderFactory'));
    assert.ok(!bytecode.includes('DebugAppCheckProviderFactory'));
    for (const data of [bytecode, await joinedFiles(generatedRes('customerRelease')),
      await joinedFiles(generatedConfig('customerRelease'))]) {
      assert.ok(!data.includes(syntheticToken));
      assert.ok(!data.includes(malformedToken));
      assert.ok(!data.includes('firebase_app_check_debug_token'));
    }
    const dependencies = await gradle([':app:dependencies', '--configuration', 'customerReleaseRuntimeClasspath']);
    succeeded(dependencies);
    assert.match(dependencies.output, /firebase-appcheck-playintegrity:19\.0\.1/);
    assert.doesNotMatch(dependencies.output, /firebase-appcheck-debug/);
  });

  await t.test('Release plus debug invocation ignores the token entirely in both variants', async () => {
    succeeded(await gradle([':app:generateCustomerDebugResValues', ':app:generateCustomerReleaseResValues'], syntheticToken));
    for (const variant of ['customerDebug', 'customerRelease']) {
      const res = await joinedFiles(generatedRes(variant));
      assert.ok(!res.includes(syntheticToken));
      assert.ok(!res.includes('firebase_app_check_debug_token'));
    }
  });

  await t.test('AdminDebug cannot receive a private customer token', async () => {
    const result = await gradle([':app:generateAdminDebugResValues'], malformedToken);
    succeeded(result);
    assert.ok(!result.output.includes(malformedToken));
    assert.ok(!(await joinedFiles(generatedRes('adminDebug'))).includes(malformedToken));
  });
});
}
