import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../../public/firebase-init.js', import.meta.url), 'utf8');
// Exercise the actual initialization module without importing remote Firebase SDKs.
// SDK/bridge doubles test the integration contract, not real-device attestation.
const executable = source
  .replace(/import\s+[\s\S]*?\s+from\s+"[^"]+";/g, '')
  .replace(/export\s*\{[\s\S]*?\};/g, '')
  .replace(/export\s+(?=const|async function)/g, '')
  + '\nglobalThis.api = { getAppCheckToken, collectAuthDiagnostics, authReady };';

function load({ platform = 'web', hostname = 'localhost', nativeToken, initError } = {}) {
  const calls = [];
  const storage = new Map();
  const app = {};
  let appCheck;
  class CustomProvider {
    constructor(options) { this.getToken = options.getToken; }
  }
  class ReCaptchaEnterpriseProvider {
    constructor(key) { this.key = key; }
    async getToken() { return { token: 'web-test-token', expireTimeMillis: Date.now() + 3600000 }; }
  }
  const context = vm.createContext({
    __FIREBASE_CONFIG__: { apiKey: 'test', projectId: 'test', appId: 'test' },
    location: { hostname },
    navigator: { userAgent: 'test' },
    Capacitor: {
      getPlatform: () => platform,
      Plugins: nativeToken ? { NativeAppCheck: { getToken: async (options) => {
        calls.push(['nativeToken', options.forceRefresh]);
        return nativeToken();
      } } } : {},
    },
    console: { warn() {}, log() {}, error() {}, info() {} },
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    getApps: () => [app], getApp: () => app, initializeApp: () => app,
    CustomProvider, ReCaptchaEnterpriseProvider,
    initializeAppCheck: (_, options) => {
      calls.push(['appCheck', options]);
      if (initError) throw initError;
      appCheck = options;
      return options;
    },
    _getAppCheckTokenInternal: (options) => options.provider.getToken(),
    getAuth: () => { calls.push(['auth']); return { currentUser: null }; },
    getFirestore: () => { calls.push(['firestore']); return {}; },
    setPersistence: async () => {}, browserLocalPersistence: {},
  });
  context.window = context;
  vm.runInContext(executable, context, { filename: 'firebase-init.js' });
  return { api: context.api, calls, storage, get appCheck() { return appCheck; } };
}

for (const hostname of ['localhost', '127.0.0.1', 'example.com']) {
  test(`Android ${hostname} uses native tokens before Auth/Firestore`, async () => {
    const nativeResult = { token: 'native-test-token', expireTimeMillis: Date.now() + 3600000 };
    const loaded = load({ platform: 'android', hostname, nativeToken: () => nativeResult });
    assert.equal(loaded.appCheck.provider.constructor.name, 'CustomProvider');
    assert.equal(loaded.appCheck.isTokenAutoRefreshEnabled, true);
    assert.deepEqual(loaded.calls.slice(0, 3).map(call => call[0]), ['appCheck', 'auth', 'firestore']);
    assert.equal(await loaded.api.getAppCheckToken(), nativeResult.token);
    assert.deepEqual(loaded.calls.at(-1), ['nativeToken', false]);
    const forwarded = await loaded.appCheck.provider.getToken();
    assert.equal(forwarded.expireTimeMillis, nativeResult.expireTimeMillis);
    await loaded.api.authReady;
    const diag = await loaded.api.collectAuthDiagnostics();
    assert.equal(diag.appCheckTokenPresent, true);
    assert.equal(diag.appCheckProvider, 'playIntegrity');
    assert.equal('appCheckToken' in diag, false);
    assert.ok(!JSON.stringify([...loaded.storage.values()]).includes(nativeResult.token));
  });
}

for (const hostname of ['localhost', '127.0.0.1']) {
  test(`Browser ${hostname} retains local-development skip`, async () => {
    const loaded = load({ hostname });
    assert.equal(loaded.appCheck, undefined);
    assert.equal(await loaded.api.getAppCheckToken(), null);
  });
}

test('Production browser retains reCAPTCHA Enterprise/manual refresh', async () => {
  const loaded = load({ hostname: 'example.com' });
  assert.equal(loaded.appCheck.provider.constructor.name, 'ReCaptchaEnterpriseProvider');
  assert.equal(loaded.appCheck.isTokenAutoRefreshEnabled, false);
  assert.equal(await loaded.api.getAppCheckToken(), 'web-test-token');
});

test('Missing Android bridge fails without browser/debug fallback', async () => {
  const loaded = load({ platform: 'android' });
  assert.equal(await loaded.api.getAppCheckToken(), null);
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheckTokenPresent, false);
  assert.equal(diag.appCheckError, 'APP_CHECK_BRIDGE_UNAVAILABLE');
  assert.equal(loaded.appCheck.provider.constructor.name, 'CustomProvider');
});

test('Native attestation failure exposes only an error code, never payload/message', async () => {
  const loaded = load({ platform: 'android', nativeToken: () => {
    throw Object.assign(new Error('private attestation payload'), { code: 'APP_CHECK_TOKEN_FAILED' });
  } });
  assert.equal(await loaded.api.getAppCheckToken(), null);
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheckError, 'APP_CHECK_TOKEN_FAILED');
  assert.ok(!JSON.stringify([...loaded.storage.values()]).includes('private attestation payload'));
});

for (const result of [
  { token: '', expireTimeMillis: Date.now() + 3600000 },
  { token: 'invalid', expireTimeMillis: 1 },
  { token: 'invalid' },
  { token: 'invalid', expireTimeMillis: '9999999999999' },
]) {
  test(`Reject malformed/expired native token ${JSON.stringify(result)}`, async () => {
    const loaded = load({ platform: 'android', nativeToken: () => result });
    assert.equal(await loaded.api.getAppCheckToken(), null);
    assert.equal((await loaded.api.collectAuthDiagnostics()).appCheckError, 'APP_CHECK_INVALID_TOKEN');
  });
}

test('Initialization failure stays nullable and reports safe diagnostics', async () => {
  const loaded = load({ platform: 'android', initError: Object.assign(new Error('private'), { code: 'INIT_FAILED' }) });
  assert.equal(await loaded.api.getAppCheckToken(), null);
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheck, false);
  assert.equal(diag.appCheckError, 'INIT_FAILED');
});

test('Native wiring uses only official Play Integrity and registers before bridge creation', async () => {
  const root = new URL('../../', import.meta.url);
  const read = path => readFile(new URL(path, root), 'utf8');
  const [gradle, manifest, application, plugin, activity] = await Promise.all([
    read('android/app/build.gradle'), read('android/app/src/main/AndroidManifest.xml'),
    read('android/app/src/main/java/com/saintangelsstories/app/SaintAngelsApplication.java'),
    read('android/app/src/main/java/com/saintangelsstories/app/NativeAppCheckPlugin.java'),
    read('android/app/src/main/java/com/saintangelsstories/app/MainActivity.java'),
  ]);
  assert.match(gradle, /implementation "com\.google\.firebase:firebase-appcheck-playintegrity:19\.0\.1"/);
  assert.match(manifest, /android:name="\.SaintAngelsApplication"/);
  assert.match(application, /installAppCheckProviderFactory\([\s\S]*PlayIntegrityAppCheckProviderFactory\.getInstance\(\)/);
  assert.match(plugin, /@CapacitorPlugin\(name = "NativeAppCheck"\)/);
  assert.match(plugin, /getAppCheckToken\(forceRefresh\)/);
  assert.match(plugin, /result\.put\("expireTimeMillis", token\.getExpireTimeMillis\(\)\)/);
  assert.ok(activity.indexOf('registerPlugin(NativeAppCheckPlugin.class)') < activity.indexOf('super.onCreate'));
  assert.doesNotMatch(gradle + application + plugin + source, /firebase-appcheck-debug|DebugAppCheckProviderFactory|FIREBASE_APPCHECK_DEBUG_TOKEN/);
});
