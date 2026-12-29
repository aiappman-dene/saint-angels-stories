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

function load({ platform = 'web', hostname = 'localhost', nativeToken, initError,
  sdkToken, sdkUnavailable = false, initUnavailable = false, persistence } = {}) {
  const calls = [];
  const logs = [];
  const storage = new Map();
  const app = {};
  const browserLocalPersistence = {};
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
        return nativeToken(options);
      } } } : {},
    },
    console: Object.fromEntries(['warn', 'log', 'error', 'info'].map(level =>
      [level, (...args) => logs.push([level, ...args])])),
    localStorage: { getItem: (key) => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
    getApps: () => [app], getApp: () => app, initializeApp: () => app,
    CustomProvider, ReCaptchaEnterpriseProvider,
    initializeAppCheck: initUnavailable ? undefined : (_, options) => {
      calls.push(['appCheck', options]);
      if (initError) throw initError;
      appCheck = options;
      return options;
    },
    _getAppCheckTokenInternal: sdkUnavailable ? undefined : (options, forceRefresh) => {
      calls.push(['webToken', forceRefresh]);
      return sdkToken ? sdkToken(options, forceRefresh) : options.provider.getToken();
    },
    getAuth: () => { calls.push(['auth']); return { currentUser: null }; },
    getFirestore: () => { calls.push(['firestore']); return {}; },
    setPersistence: async (auth, value) => {
      calls.push(['persistence', auth, value]);
      if (persistence) await persistence();
    }, browserLocalPersistence,
  });
  context.window = context;
  vm.runInContext(executable, context, { filename: 'firebase-init.js' });
  return { api: context.api, calls, storage, logs, context, browserLocalPersistence,
    get appCheck() { return appCheck; } };
}

for (const hostname of ['localhost', '127.0.0.1', 'example.com']) {
  test(`Android ${hostname} uses native tokens before Auth/Firestore`, async () => {
    const nativeResult = { token: 'native-test-token', expireTimeMillis: Date.now() + 3600000,
      provider: 'playIntegrity' };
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

test('Private Android debug provider is read back on the first diagnostic without persisting tokens', async () => {
  const nativeResult = { token: 'synthetic-debug-app-check-jwt',
    expireTimeMillis: Date.now() + 3600000, provider: 'debug' };
  const loaded = load({ platform: 'android', nativeToken: () => nativeResult });
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheckProvider, 'debug');
  assert.equal(diag.appCheckTokenPresent, true);
  assert.equal(loaded.appCheck.provider.constructor.name, 'CustomProvider');
  assert.equal(await loaded.api.getAppCheckToken({ forceRefresh: true, required: true }), nativeResult.token);
  assert.deepEqual(loaded.calls.at(-1), ['nativeToken', true]);
  assert.ok(!JSON.stringify({ storage: [...loaded.storage], logs: loaded.logs, diag }).includes(nativeResult.token));
});

test('Foreign native provider label is not trusted or logged; valid JWT still uses native transport', async () => {
  const foreignLabel = 'synthetic-private-provider-label';
  const loaded = load({ platform: 'android', nativeToken: () => ({
    token: 'synthetic-native-jwt', expireTimeMillis: Date.now() + 3600000, provider: foreignLabel,
  }) });
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheckProvider, 'native');
  assert.equal(diag.appCheckTokenPresent, true);
  assert.ok(!JSON.stringify({ storage: [...loaded.storage], logs: loaded.logs, diag }).includes(foreignLabel));
});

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
  assert.equal(diag.appCheckError, 'APP_CHECK_FAILED');
});

function assertStoryError(error, code) {
  assert.equal(error.name, 'StoryAppCheckError');
  assert.equal(error.code, code);
  assert.equal('cause' in error, false);
  assert.equal('customData' in error, false);
  return true;
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('Native object and boolean refresh flags reach the bridge with no sticky refresh', async () => {
  const nativeResult = { token: 'native-refresh-token', expireTimeMillis: Date.now() + 3600000 };
  const loaded = load({ platform: 'android', nativeToken: () => nativeResult });
  assert.equal(await loaded.api.getAppCheckToken({ forceRefresh: true, required: true }), nativeResult.token);
  assert.equal(await loaded.api.getAppCheckToken(), nativeResult.token);
  assert.equal(await loaded.api.getAppCheckToken(true), nativeResult.token);
  assert.equal(await loaded.api.getAppCheckToken(false), nativeResult.token);
  assert.equal(await loaded.api.getAppCheckToken({ required: true }), nativeResult.token);
  assert.deepEqual(loaded.calls.filter(call => call[0] === 'nativeToken').map(call => call[1]),
    [true, false, true, false, false]);
  assert.equal(loaded.calls.filter(call => call[0] === 'appCheck').length, 1);
});

test('Web object and boolean refresh flags reach the SDK with no sticky refresh', async () => {
  const loaded = load({ hostname: 'example.com' });
  await loaded.api.getAppCheckToken({ forceRefresh: true, required: true });
  await loaded.api.getAppCheckToken();
  await loaded.api.getAppCheckToken(true);
  await loaded.api.getAppCheckToken(false);
  await loaded.api.getAppCheckToken({ required: true });
  assert.deepEqual(loaded.calls.filter(call => call[0] === 'webToken').map(call => call[1]),
    [true, false, true, false, false]);
});

test('Missing native bridge throws typed REQUIRED only for required callers', async () => {
  const loaded = load({ platform: 'android' });
  await assert.rejects(loaded.api.getAppCheckToken({ required: true }),
    error => assertStoryError(error, 'STORY_APP_CHECK_REQUIRED'));
  assert.equal(await loaded.api.getAppCheckToken(), null);
  assert.equal(loaded.calls.filter(call => call[0] === 'webToken').length, 0);
});

test('Missing bridge recovers after early boot without duplicate initialization', async () => {
  const loaded = load({ platform: 'android' });
  await assert.rejects(loaded.appCheck.provider.getToken(), { code: 'APP_CHECK_BRIDGE_UNAVAILABLE' });
  await assert.rejects(loaded.api.getAppCheckToken({ required: true }), { code: 'STORY_APP_CHECK_REQUIRED' });
  loaded.context.Capacitor.Plugins.NativeAppCheck = { getToken: async ({ forceRefresh }) => {
    loaded.calls.push(['lateBridge', forceRefresh]);
    return { token: 'late-native-token', expireTimeMillis: Date.now() + 3600000 };
  } };
  assert.equal(await loaded.api.getAppCheckToken({ required: true, forceRefresh: true }), 'late-native-token');
  assert.equal((await loaded.appCheck.provider.getToken()).token, 'late-native-token');
  assert.deepEqual(loaded.calls.filter(call => call[0] === 'lateBridge').map(call => call[1]), [true, false]);
  const diag = await loaded.api.collectAuthDiagnostics();
  assert.equal(diag.appCheckTokenPresent, true);
  assert.equal('appCheckError' in diag, false);
  assert.equal(loaded.calls.filter(call => call[0] === 'appCheck').length, 1);
});

for (const options of [
  { hostname: 'localhost' },
  { hostname: 'example.com', sdkUnavailable: true },
  { hostname: 'example.com', initUnavailable: true },
  { platform: 'android', initError: new Error('private initialization payload') },
]) {
  test(`Unavailable App Check stays nullable but required callers fail (${JSON.stringify(options)})`, async () => {
    const loaded = load(options);
    assert.equal(await loaded.api.getAppCheckToken(), null);
    await assert.rejects(loaded.api.getAppCheckToken({ required: true }),
      error => assertStoryError(error, 'STORY_APP_CHECK_REQUIRED'));
  });
}

for (const platform of ['android', 'web']) {
  test(`${platform} token failures expose typed FAILED without raw SDK payloads`, async () => {
    const secret = 'private-token.attestation-payload.credentials';
    const failure = Object.assign(new Error(secret), {
      code: secret, customData: { token: secret }, details: secret,
    });
    const loaded = load({ platform, hostname: 'example.com',
      nativeToken: () => { throw failure; }, sdkToken: () => { throw failure; } });
    let publicError;
    await assert.rejects(loaded.api.getAppCheckToken({ required: true, forceRefresh: true }), error => {
      publicError = error;
      return assertStoryError(error, 'STORY_APP_CHECK_FAILED');
    });
    assert.equal(await loaded.api.getAppCheckToken(), null);
    const diag = await loaded.api.collectAuthDiagnostics();
    assert.equal(diag.appCheckError, 'APP_CHECK_FAILED');
    const observed = JSON.stringify({ storage: [...loaded.storage], logs: loaded.logs, diag,
      error: Object.getOwnPropertyNames(publicError).map(key => [key, publicError[key]]) });
    assert.ok(!observed.includes(secret));
    if (platform === 'android') {
      await assert.rejects(loaded.appCheck.provider.getToken(), error => {
        assert.equal(error.code, 'APP_CHECK_FAILED');
        assert.ok(!error.message.includes(secret));
        assert.equal('customData' in error, false);
        return true;
      });
    }
  });
}

for (const platform of ['android', 'web']) {
  test(`${platform} empty token is nullable or typed FAILED, never accepted`, async () => {
    const result = { token: '   ', expireTimeMillis: Date.now() + 3600000 };
    const loaded = load({ platform, hostname: 'example.com',
      nativeToken: () => result, sdkToken: () => result });
    assert.equal(await loaded.api.getAppCheckToken(), null);
    await assert.rejects(loaded.api.getAppCheckToken({ required: true }),
      error => assertStoryError(error, 'STORY_APP_CHECK_FAILED'));
  });
}

test('Concurrent native refresh/cache/provider requests keep their own flags and outcomes', async () => {
  const pending = [];
  const loaded = load({ platform: 'android', nativeToken: options => {
    const gate = deferred();
    pending.push({ gate, forceRefresh: options.forceRefresh });
    return gate.promise;
  } });
  const cached = loaded.api.getAppCheckToken({ required: true });
  const forced = loaded.api.getAppCheckToken({ required: true, forceRefresh: true });
  const provider = loaded.appCheck.provider.getToken();
  assert.deepEqual(pending.map(item => item.forceRefresh), [false, true, false]);
  const result = token => ({ token, expireTimeMillis: Date.now() + 3600000 });
  pending[1].gate.resolve(result('forced-token'));
  assert.equal(await forced, 'forced-token');
  pending[2].gate.resolve(result('provider-token'));
  assert.equal((await provider).token, 'provider-token');
  pending[0].gate.resolve(result('cache-token'));
  assert.equal(await cached, 'cache-token');
  const failed = loaded.api.getAppCheckToken({ forceRefresh: true, required: true });
  const rejected = assert.rejects(failed, { code: 'STORY_APP_CHECK_FAILED' });
  pending[3].gate.reject(new Error('private failure'));
  await rejected;
  const afterFailure = loaded.api.getAppCheckToken();
  assert.equal(pending[4].forceRefresh, false);
  pending[4].gate.resolve(result('recovered-token'));
  assert.equal(await afterFailure, 'recovered-token');
  assert.equal(loaded.calls.filter(call => call[0] === 'appCheck').length, 1);
});

test('Concurrent browser calls forward independent refresh flags to the SDK', async () => {
  const pending = [];
  const loaded = load({ hostname: 'example.com', sdkToken: (_, forceRefresh) => {
    const gate = deferred();
    pending.push({ gate, forceRefresh });
    return gate.promise;
  } });
  const cached = loaded.api.getAppCheckToken({ required: true });
  const forced = loaded.api.getAppCheckToken({ forceRefresh: true, required: true });
  assert.deepEqual(pending.map(item => item.forceRefresh), [false, true]);
  pending[1].gate.resolve({ token: 'forced-web-token' });
  assert.equal(await forced, 'forced-web-token');
  pending[0].gate.resolve({ token: 'cached-web-token' });
  assert.equal(await cached, 'cached-web-token');
});

test('authReady still awaits browserLocalPersistence and persists no App Check token', async () => {
  const gate = deferred();
  const loaded = load({ platform: 'android', nativeToken: () => ({
    token: 'private-native-token', expireTimeMillis: Date.now() + 3600000,
  }), persistence: () => gate.promise });
  let ready = false;
  loaded.api.authReady.then(() => { ready = true; });
  await Promise.resolve();
  assert.equal(ready, false);
  const call = loaded.calls.find(call => call[0] === 'persistence');
  assert.equal(call[2], loaded.browserLocalPersistence);
  gate.resolve();
  await loaded.api.authReady;
  assert.equal(ready, true);
  assert.equal(JSON.parse(loaded.storage.get('dt-last-auth-diagnostic')).persistence, 'browserLocalPersistence');
  await loaded.api.collectAuthDiagnostics();
  assert.ok(!JSON.stringify({ storage: [...loaded.storage], logs: loaded.logs }).includes('private-native-token'));
});

test('Production native wiring uses only official Play Integrity and registers before bridge creation', async () => {
  const root = new URL('../../', import.meta.url);
  const read = path => readFile(new URL(path, root), 'utf8');
  const [gradle, manifest, application, releaseInstaller, plugin, activity] = await Promise.all([
    read('android/app/build.gradle'), read('android/app/src/main/AndroidManifest.xml'),
    read('android/app/src/main/java/com/saintangelsstories/app/SaintAngelsApplication.java'),
    read('android/app/src/release/java/com/saintangelsstories/app/AppCheckProviderInstaller.java'),
    read('android/app/src/main/java/com/saintangelsstories/app/NativeAppCheckPlugin.java'),
    read('android/app/src/main/java/com/saintangelsstories/app/MainActivity.java'),
  ]);
  assert.match(gradle, /implementation "com\.google\.firebase:firebase-appcheck-playintegrity:19\.0\.1"/);
  assert.match(manifest, /android:name="\.SaintAngelsApplication"/);
  assert.match(application, /AppCheckProviderInstaller\.install\(app\)/);
  assert.match(releaseInstaller, /installAppCheckProviderFactory\([\s\S]*PlayIntegrityAppCheckProviderFactory\.getInstance\(\)/);
  assert.match(plugin, /@CapacitorPlugin\(name = "NativeAppCheck"\)/);
  assert.match(plugin, /getAppCheckToken\(forceRefresh\)/);
  assert.match(plugin, /result\.put\("expireTimeMillis", token\.getExpireTimeMillis\(\)\)/);
  assert.ok(activity.indexOf('registerPlugin(NativeAppCheckPlugin.class)') < activity.indexOf('super.onCreate'));
  assert.doesNotMatch(application + releaseInstaller + plugin + source,
    /firebase-appcheck-debug|DebugAppCheckProviderFactory|firebase_app_check_debug_token|FIREBASE_APPCHECK_DEBUG_TOKEN/);
  assert.doesNotMatch(gradle, /(?:^|\n)\s*(?:implementation|releaseImplementation)\s+["']com\.google\.firebase:firebase-appcheck-debug/m);
});
