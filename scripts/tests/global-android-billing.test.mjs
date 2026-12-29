import { SecurityContractError, internalOidcRequirements, assertVerifiedInternalClaims } from '../../services/security-contracts.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { GOOGLE_PLAY_SKUS, classifyRtdnEvent, parseRtdnEnvelope } from '../../services/google-play-billing.js';
import { createGooglePlayClient, googlePlayAccountId, purchaseTokenHash, processRtdnPurchase, retryGooglePlayProviderAction, retryPendingGooglePlayProviderActions, verifyAndGrantPurchase } from '../../services/google-play-entitlements.js';

// Entirely local: no server import, credentials, network, SDK emulator, or real DB.
// Every regression is strict. Local/static checks do not establish live proof.
const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const appSource = read('public/app.js');
const java = read('android/app/src/main/java/com/saintangelsstories/app/SaintAngelsBillingPlugin.java');
const server = read('server.js');
const pendingReview = {};
const pkg = 'com.saintangelsstories.app';
const inc = { increment: value => ({ __increment: value }) };

class LocalMemoryDb {
  constructor() { this.data = new Map(); this.queue = Promise.resolve(); this.failWrites = false; }
  collection(path) { return { doc: id => this.ref(`${path}/${id}`), where: (...filter) => this.query(path, [filter]) }; }
  query(path, filters, cap = Infinity) {
    return {
      where: (...filter) => this.query(path, [...filters, filter], cap),
      limit: n => this.query(path, filters, n),
      get: async () => ({ docs: [...this.data.entries()]
        .filter(([key, value]) => key.startsWith(`${path}/`) && filters.every(([field, op, expected]) => op === '==' ? value[field] === expected : value[field] <= expected))
        .slice(0, cap).map(([key, value]) => ({ id: key.slice(path.length + 1), data: () => value })) }),
    };
  }
  ref(key) {
    return {
      key,
      collection: name => this.collection(`${key}/${name}`),
      get: async () => this.snapshot(key),
    };
  }
  snapshot(key) { return { exists: this.data.has(key), data: () => this.data.get(key) }; }
  runTransaction(fn) {
    const run = this.queue.then(async () => {
      const writes = [];
      const tx = {
        get: async ref => this.snapshot(ref.key),
        set: (ref, value, options = {}) => writes.push({ ref, value, options }),
        create: (ref, value) => writes.push({ ref, value, create: true }),
      };
      const result = await fn(tx);
      if (this.failWrites) throw new Error('LOCAL_COMMIT_FAILED');
      const draft = new Map(this.data);
      for (const { ref, value, options, create } of writes) {
        if (create && draft.has(ref.key)) throw new Error('ALREADY_EXISTS');
        const old = draft.get(ref.key) || {};
        const next = options?.merge ? { ...old } : {};
        for (const [key, item] of Object.entries(value)) {
          next[key] = item?.__increment != null ? Number(old[key] || 0) + item.__increment : item;
        }
        draft.set(ref.key, next);
      }
      this.data = draft;
      return result;
    });
    this.queue = run.catch(() => {});
    return run;
  }
}
const active = (order = 'GPA.LOCAL.0', expiry = '2098-01-01T00:00:00Z', state = 'SUBSCRIPTION_STATE_ACTIVE') => ({
  subscriptionState: state,
  acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
  lineItems: [{ productId: GOOGLE_PLAY_SKUS.subscription, latestSuccessfulOrderId: order, expiryTime: expiry }],
});
const topup = () => ({ orderId: 'GPA.LOCAL.TOP', purchaseState: 0, acknowledgementState: 1, consumptionState: 1 });
function fixtures({ raw = active(), product = topup(), owner = 'local-owner' } = {}) {
  const db = new LocalMemoryDb();
  const token = 'local-purchase-token-not-a-real-credential';
  db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`, { uid: owner });
  const playApi = {
    getSubscription: async () => raw, acknowledgeSubscription: async () => {},
    getProduct: async () => product, consumeProduct: async () => {},
  };
  const direct = overrides => verifyAndGrantPurchase({ db, uid: owner, productId: GOOGLE_PLAY_SKUS.subscription, purchaseToken: token, packageName: pkg, purchaseType: 'subscription', playApi, fieldValue: inc, ...overrides });
  const rtdn = overrides => processRtdnPurchase({ db, packageName: pkg, classified: { kind: 'subscription', productId: GOOGLE_PLAY_SKUS.subscription, purchaseToken: token }, playApi, fieldValue: inc, ...overrides });
  return { db, token, playApi, direct, rtdn, owner };
}
function bodyFunction(name, next) {
  const start = appSource.indexOf(`async function ${name}(`);
  const end = appSource.indexOf(next, start);
  assert.ok(start >= 0 && end > start);
  return appSource.slice(start, end);
}
function frontend({ response, networkError, enabled = true } = {}) {
  const calls = [], cleared = [], purchases = [], toasts = [];
  const purchase = { productId: GOOGLE_PLAY_SKUS.topup, purchaseToken: 'local-token', packageName: pkg };
  const context = {
    IS_NATIVE_ANDROID: true, API_BASE: 'https://local.invalid',
    state: { currentUser: { uid: 'local-owner', getIdToken: async () => 'local-id-token' } },
    crypto: webcrypto, TextEncoder, AbortController, setTimeout, clearTimeout,
    requireParentalGate: () => true,
    monthlyStoriesRemaining: 0, bonusStoriesRemaining: 0, teddyCount: 0,
    getAppCheckToken: async () => 'local-app-check-token',
    updateTeddyCounterUI() {}, fetchTeddyCount: async () => {},
    $: () => null, t: key => key, trackEvent() {}, showToast: (...args) => toasts.push(args), showPaymentComingSoon() {},
    console: { warn() {}, error() {} },
    SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED: enabled,
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      if (networkError) throw new Error('LOCAL_OFFLINE');
      return { ok: true, json: async () => ({ monthlyRemaining: 0, bonusCredits: 0, starterCredits: 3 }), ...response };
    },
    SaintAngelsPlayProducts: GOOGLE_PLAY_SKUS,
    SaintAngelsBilling: {
      purchase: async options => { purchases.push(options); return purchase; },
      clearPendingPurchase: async options => { cleared.push(options); },
    },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(bodyFunction('verifyNativePurchase', 'async function flushPendingGooglePlayPurchases(') + '\n' +
    bodyFunction('handleSubscribe', 'function getGuestCheckoutSessionFromUrl(') +
    '\nglobalThis.auditApi = { verifyNativePurchase, handleSubscribe };', context);
  return { context, calls, cleared, purchases, toasts, purchase };
}

test('LOCAL SKU identifiers match backend, Java and frontend; grants are 30 and 3', async () => {
  for (const sku of Object.values(GOOGLE_PLAY_SKUS)) {
    assert.ok(java.includes(sku)); assert.ok(read('public/native-billing.js').includes(sku));
  }
  const f = fixtures();
  assert.equal((await f.direct()).monthlyRemaining, 30);
  assert.equal((await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack', purchaseToken: 'local-other-token' })).starterCredits, 3);
});

test('LOCAL repeated same subscription cycle preserves spent balance, then renewal resets to 30 once', async () => {
  const f = fixtures(); await f.direct();
  f.db.data.get(`users/${f.owner}`).monthlyRemaining = 17;
  f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining = 17;
  await Promise.all(Array.from({ length: 12 }, () => f.rtdn()));
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
  f.playApi.getSubscription = async () => active('GPA.LOCAL.1', '2098-02-01T00:00:00Z');
  await Promise.all([f.direct(), f.rtdn(), f.direct()]);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 30);
  assert.equal([...f.db.data.keys()].filter(key => key.startsWith('googlePlayEntitlements/')).length, 2);
});

test('LOCAL 20 concurrent top-up retries grant 3 exactly once in serialized memory transactions', async () => {
  const f = fixtures();
  await Promise.all(Array.from({ length: 20 }, () => f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' })));
  assert.equal(f.db.data.get(`users/${f.owner}`).starterCredits, 3);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
});

for (const state of ['SUBSCRIPTION_STATE_PENDING', 'SUBSCRIPTION_STATE_EXPIRED', 'SUBSCRIPTION_STATE_ON_HOLD', 'SUBSCRIPTION_STATE_PAUSED']) {
  test(`LOCAL direct verification rejects ${state} without entitlement writes`, async () => {
    const f = fixtures({ raw: active('GPA.LOCAL.0', '2098-01-01T00:00:00Z', state) });
    await assert.rejects(f.direct(), /NOT_ACTIVE/);
    assert.equal(f.db.data.size, 1);
  });
}

test('LOCAL RTDN rejects unknown owner and direct verification rejects token owner mismatch', async () => {
  const f = fixtures(); f.db.data.clear();
  await assert.rejects(f.rtdn(), /OWNER_UNKNOWN/);
  f.db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`, { uid: 'other-local-owner' });
  await assert.rejects(f.direct(), /OWNER_MISMATCH/);
  assert.equal(f.db.data.size, 1);
});

test('LOCAL client uses mocked authentication and transport with encoded package/SKU/token', async () => {
  const requests = [];
  const client = createGooglePlayClient({
    auth: { getClient: async () => ({ getAccessToken: async () => ({ token: 'local-access-token' }) }) },
    fetchImpl: async (url, options) => { requests.push({ url, options }); return { ok: true, text: async () => '{"purchaseState":0}' }; },
  });
  assert.equal((await client.getProduct('local/pkg', 'local/sku', 'local/token')).purchaseState, 0);
  assert.match(requests[0].url, /applications\/local%2Fpkg\/purchases\/products\/local%2Fsku\/tokens\/local%2Ftoken$/);
  assert.equal(requests[0].options.headers.Authorization, 'Bearer local-access-token');
});

test('LOCAL frontend retains pending purchase on network failure and non-OK verification', async () => {
  for (const options of [{ networkError: true }, { response: { ok: false, json: async () => ({ error: 'local rejection' }) } }]) {
    const f = frontend(options);
    await assert.rejects(f.context.auditApi.verifyNativePurchase(f.purchase));
    assert.equal(f.cleared.length, 0);
  }
});

test('STATIC Android HTTPS, backup, mixed-content and R8 guards are present', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:allowBackup="false"/);
  assert.match(manifest, /android:usesCleartextTraffic="false"/);
  assert.match(manifest, /android:exported="false"/);
  assert.match(read('android/app/src/main/res/xml/network_security_config.xml'), /cleartextTrafficPermitted="false"/);
  const config = JSON.parse(read('capacitor.config.json'));
  assert.equal(config.android.allowMixedContent, false);
  assert.equal(config.android.webContentsDebuggingEnabled, false);
  assert.equal(config.server.cleartext, false);
  assert.match(read('android/app/build.gradle'), /minifyEnabled true[\s\S]*shrinkResources true/);
  assert.match(read('android/app/proguard-rules.pro'), /-keep class com\.saintangelsstories\.app\.\*\*/);
});

test('STATIC deployment is manual and refuses cloud auth before explicit budget/source/config guards', () => {
  const source = read('.github/workflows/cloud-run-deploy.yml');
  assert.doesNotMatch(source, /\n  push:/);
  assert.match(source, /default: true/);
  assert.match(source, /ALLOW_BILLABLE_CLOUD_OPERATIONS.*false/);
  assert.ok(source.indexOf('node scripts/assert-cloud-spend-authorized.mjs') < source.indexOf('google-github-actions/auth@'));
  assert.match(source, /EXPECTED_COMMIT/);
  const deploy = read('infra/shelf/config.mjs');
  assert.match(deploy, /GOOGLE_PLAY_BILLING_ENABLED[^\n]*false/);
  assert.match(deploy, /GOOGLE_PLAY_RTDN_ENABLED[^\n]*false/);
});

test('LOCAL strict Auth rejects missing bearer before any Firebase access', async () => {
  const start = server.indexOf('async function requireAiAuth(');
  const end = server.indexOf('async function requireAdmin(', start);
  let firebaseCalls = 0, status;
  const context = vm.createContext({
    REQUIRE_AUTH_FOR_AI_ROUTES: true,
    getFirebaseAdminInstance: () => { firebaseCalls++; throw new Error('NO_LIVE_ACCESS'); },
  });
  vm.runInContext(server.slice(start, end) + '\nglobalThis.auditAuth = requireAiAuth;', context);
  const res = { status: code => { status = code; return res; }, json: value => value };
  await context.auditAuth({ headers: {} }, res, () => assert.fail('Auth bypass'));
  assert.equal(status, 401);
  assert.equal(firebaseCalls, 0);
});

test('LOCAL actual RTDN OIDC verifies signature before strict audience/issuer/caller/time claims', async () => {
  const account = 'push@local-project.iam.gserviceaccount.com';
  const now = Math.floor(Date.now() / 1000);
  const valid = { iss: 'https://accounts.google.com', aud: 'https://local.invalid', email: account,
    email_verified: true, sub: '123456789012345678901', iat: now - 5, exp: now + 3600 };
  let calls = 0, payload = valid;
  const context = vm.createContext({ SecurityContractError, internalOidcRequirements, assertVerifiedInternalClaims,
    process: { env: { GOOGLE_PLAY_RTDN_AUDIENCE: 'https://local.invalid/', GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT: account } },
    internalOidcVerifier: { verifyIdToken: async options => {
      calls++; assert.equal(options.audience, 'https://local.invalid');
      assert.equal(options.idToken, 'local.oidc.test'); return { getPayload: () => payload };
    } },
  });
  for (const name of ['verifyInternalOidcRequest', 'verifyPubSubOidcRequest']) {
    const start = server.indexOf(`async function ${name}(`);
    const end = server.indexOf('\n}', start) + 2;
    vm.runInContext(server.slice(start, end), context);
  }
  const req = authorization => ({ method: 'POST', headers: authorization ? { authorization } : {}, rawHeaders: [] });
  await assert.rejects(context.verifyPubSubOidcRequest(req()), /TOKEN_INVALID/);
  assert.equal(calls, 0);
  await context.verifyPubSubOidcRequest(req('Bearer local.oidc.test'));
  for (const invalid of [{ ...valid, email: 'other@local-project.iam.gserviceaccount.com' },
    { ...valid, email_verified: false }, { ...valid, iss: 'https://invalid.example' },
    { ...valid, aud: 'https://wrong.invalid' }, { ...valid, exp: now - 1 }]) {
    payload = invalid;
    await assert.rejects(context.verifyPubSubOidcRequest(req('Bearer local.oidc.test')), /CLAIMS_INVALID/);
  }
  context.process.env.GOOGLE_PLAY_RTDN_AUDIENCE = '';
  await assert.rejects(context.verifyPubSubOidcRequest(req('Bearer local.oidc.test')), /CONFIG_INVALID/);
});

test('REGRESSION official RTDN subscription notification codes match Google definitions', pendingReview, () => {
  const expected = { 1: 'recover', 2: 'renew', 3: 'canceled', 4: 'purchased', 5: 'on_hold', 6: 'in_grace_period', 7: 'restarted', 8: 'price_change_confirmed', 9: 'deferred', 10: 'paused', 11: 'pause_schedule_changed', 12: 'revoked', 13: 'expired' };
  const actual = Object.fromEntries(Object.keys(expected).map(code => [code, classifyRtdnEvent({ subscriptionNotification: { notificationType: Number(code) } }).action]));
  assert.deepEqual(actual, expected);
});

test('REGRESSION official RTDN without obsolete subscriptionId resolves product from verified API', pendingReview, async () => {
  const f = fixtures();
  const payload = { version: '1.0', packageName: pkg, subscriptionNotification: { version: '1.0', notificationType: 2, purchaseToken: f.token } };
  const parsed = parseRtdnEnvelope({ message: { messageId: 'local-rtdn', data: Buffer.from(JSON.stringify(payload)).toString('base64') } }, pkg);
  const result = await f.rtdn({ classified: classifyRtdnEvent(parsed.notification) });
  assert.equal(result.monthlyRemaining, 30);
});

test('REGRESSION canceled subscription retains remaining paid credits until future expiry', pendingReview, async () => {
  const f = fixtures(); await f.direct();
  f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining = 17;
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2098-01-01T00:00:00Z', 'SUBSCRIPTION_STATE_CANCELED');
  await f.rtdn();
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
  assert.equal(f.db.data.get(`users/${f.owner}`).isPremium, true);
});

test('REGRESSION grace-period expiry extension does not grant a new 30-story paid cycle', pendingReview, async () => {
  const f = fixtures(); await f.direct();
  f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining = 17;
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2098-01-04T00:00:00Z', 'SUBSCRIPTION_STATE_IN_GRACE_PERIOD');
  await f.rtdn();
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
});

test('REGRESSION malformed expiry must reject direct verification', pendingReview, async () => {
  const f = fixtures({ raw: active('GPA.LOCAL.0', 'not-a-valid-time') });
  await assert.rejects(f.direct(), /NOT_ACTIVE|INVALID/);
});

test('REGRESSION same top-up token remains idempotent if orderId metadata becomes populated', pendingReview, async () => {
  const f = fixtures({ product: { ...topup(), orderId: null } });
  await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' });
  f.playApi.getProduct = async () => topup();
  await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' });
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
});

test('REGRESSION owner mismatch must not acknowledge another user subscription', pendingReview, async () => {
  const f = fixtures({ raw: { ...active(), acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' } });
  f.db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`, { uid: 'other-local-owner' });
  let acknowledgements = 0;
  f.playApi.acknowledgeSubscription = async () => { acknowledgements++; };
  await assert.rejects(f.direct(), /OWNER_MISMATCH/);
  assert.equal(acknowledgements, 0);
});

test('REGRESSION failed durable credit commit must not consume top-up first', pendingReview, async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  f.db.failWrites = true;
  let consumed = 0;
  f.playApi.consumeProduct = async () => { consumed++; };
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }), /LOCAL_COMMIT_FAILED/);
  assert.equal(consumed, 0);
});

test('REGRESSION native UI cannot invoke Play purchase while billing flag is false', pendingReview, async () => {
  const f = frontend({ enabled: false });
  await f.context.auditApi.handleSubscribe('pack');
  assert.equal(f.purchases.length, 0);
});

test('REGRESSION native purchase receives the Java plugin options object, not a primitive string', pendingReview, async () => {
  const f = frontend({ enabled: true });
  await f.context.auditApi.handleSubscribe('pack');
  assert.equal(typeof f.purchases[0], 'object');
  assert.equal(f.purchases[0].type, 'topup');
});

test('REGRESSION billing verification sends App Check token alongside Auth', pendingReview, async () => {
  const f = frontend(); await f.context.auditApi.verifyNativePurchase(f.purchase);
  assert.equal(f.calls[0].headers['X-Firebase-AppCheck'], 'local-app-check-token');
});

test('REGRESSION server billing verification enforces App Check as well as Auth', pendingReview, () => {
  const route = server.slice(server.indexOf('"/api/google-play/verify"'), server.indexOf('const pubSubOidcVerifier'));
  assert.match(route, /requireAppCheck/);
});

test('REGRESSION canceled/failed native purchase callbacks reject outstanding PluginCall', pendingReview, () => {
  const callback = java.slice(java.indexOf('public void onPurchasesUpdated('), java.indexOf('private JSObject toJson('));
  assert.match(callback, /call\.reject|rejectPurchase|rejectPending/);
});

test('REGRESSION persisted pending purchases retain SKU/type and support an offline scan', pendingReview, () => {
  const pending = java.slice(java.indexOf('public void getPendingPurchases('), java.indexOf('@PluginMethod\n    public void clearPendingPurchase('));
  assert.doesNotMatch(pending, /queryPurchases\(/);
  const persist = java.slice(java.indexOf('private void persistPurchase('), java.indexOf('private void removePending('));
  assert.match(persist, /productId|getProducts\(|toJson\(/);
  assert.doesNotMatch(persist, /existing\.contains\(token\)/);
});

test('REGRESSION release versionCodes must exceed delivered 2026122901 across all workflows', pendingReview, () => {
  for (const workflow of ['android-debug.yml', 'android-release.yml', 'build-android-aab.yml']) {
    const source = read(`.github/workflows/${workflow}`);
    assert.doesNotMatch(source, /ANDROID_VERSION_CODE: \$\{\{ github\.run_number \}\}/, workflow);
  }
});

test('REGRESSION Play submission on 29 Dec 2026 requires supported Billing Library 8+', pendingReview, () => {
  const match = read('android/app/build.gradle').match(/com\.android\.billingclient:billing:(\d+)\./);
  assert.ok(match);
  assert.ok(Number(match[1]) >= 8, `Billing Library ${match[1]} extension ended 1 November 2026`);
});

function spend(f, n = 17) {
  f.db.data.get(`users/${f.owner}`).monthlyRemaining = n;
  f.db.data.get(`users/${f.owner}`).storiesRemaining = n;
  f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining = n;
}
const actionEntries = f => [...f.db.data.entries()].filter(([key]) => key.startsWith('googlePlayProviderActions/'));

test('REGRESSION paid cycle requires successful line-item order, not latest attempted order', async () => {
  const raw = active(); delete raw.lineItems[0].latestSuccessfulOrderId;
  raw.latestOrderId = 'GPA.ATTEMPTED';
  const f = fixtures({ raw });
  await assert.rejects(f.direct(), /SUCCESSFUL_ORDER_MISSING/);
  assert.equal(f.db.data.size, 1);
});

test('REGRESSION subscription checks all verified line items against SKU allowlist', async () => {
  for (const lineItems of [
    [{ productId: 'other_product', expiryTime: '2098-01-01T00:00:00Z' }, ...active().lineItems],
    [...active().lineItems, { productId: 'other_product', expiryTime: '2098-01-01T00:00:00Z' }],
  ]) {
    const f = fixtures({ raw: { ...active(), lineItems } });
    await assert.rejects(f.rtdn(), /PRODUCT_MISMATCH/);
    assert.equal(f.db.data.size, 1);
  }
});

test('REGRESSION deferred expiry and canceled restore retain spent paid balance', async () => {
  const f = fixtures(); await f.direct(); spend(f);
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2098-03-01T00:00:00Z', 'SUBSCRIPTION_STATE_CANCELED');
  assert.equal((await f.direct()).monthlyRemaining, 17);
  assert.equal(f.db.data.get(`users/${f.owner}`).subscriptionExpiryTime, '2098-03-01T00:00:00Z');
});

test('REGRESSION durable subscription grant exists before acknowledgement and retry preserves spent credits', async () => {
  const raw = { ...active(), acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' };
  const f = fixtures({ raw });
  let attempts = 0;
  f.playApi.acknowledgeSubscription = async () => {
    assert.equal(f.db.data.get(`users/${f.owner}`).monthlyRemaining, 30);
    assert.equal([...f.db.data.keys()].filter(k => k.startsWith('googlePlayEntitlements/')).length, 1);
    attempts++; throw new Error('LOCAL_PROVIDER_OFFLINE');
  };
  await assert.rejects(f.direct(), /LOCAL_PROVIDER_OFFLINE/);
  assert.equal(actionEntries(f)[0][1].state, 'pending');
  spend(f);
  f.playApi.acknowledgeSubscription = async () => { attempts++; };
  assert.equal((await f.direct()).monthlyRemaining, 17);
  assert.equal(attempts, 2);
  assert.equal(actionEntries(f)[0][1].state, 'complete');
});

test('REGRESSION top-up consumption failure persists retryable outbox after exactly one grant', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  let consumes = 0;
  f.playApi.consumeProduct = async () => {
    assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
    consumes++; throw new Error('LOCAL_CONSUME_OFFLINE');
  };
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }), /LOCAL_CONSUME_OFFLINE/);
  const [path, data] = actionEntries(f)[0];
  assert.equal(data.state, 'pending'); assert.equal(data.purchaseToken, f.token);
  f.playApi.consumeProduct = async () => { consumes++; };
  await retryGooglePlayProviderAction({ db: f.db, playApi: f.playApi, actionKey: path.split('/')[1] });
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
  assert.equal(consumes, 2); assert.equal(f.db.data.get(path).state, 'complete');
});

test('REGRESSION concurrent direct and RTDN calls lease one provider consumption', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  let consumes = 0;
  f.playApi.consumeProduct = async () => { consumes++; await new Promise(resolve => setTimeout(resolve, 15)); };
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => i % 2
    ? f.rtdn({ classified: { kind: 'topup', productId: GOOGLE_PLAY_SKUS.topup, purchaseToken: f.token, action: 'purchased' } })
    : f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' })));
  assert.equal(consumes, 1);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
  assert.ok(results.every(result => result.starterCredits === 3));
});

test('REGRESSION consumed provider state completes a crashed-action retry without another consumption', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  f.playApi.consumeProduct = async () => { throw new Error('LOCAL_CRASH'); };
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }));
  const [path] = actionEntries(f)[0];
  const action = f.db.data.get(path);
  action.state = 'in_flight'; action.leaseUntil = 0;
  f.playApi.getProduct = async () => topup();
  f.playApi.consumeProduct = async () => assert.fail('already consumed');
  await retryGooglePlayProviderAction({ db: f.db, playApi: f.playApi, actionKey: path.split('/')[1] });
  assert.equal(f.db.data.get(path).state, 'complete');
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
});

test('REGRESSION owner mismatch and failed grant commit never invoke consume or acknowledge', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  let calls = 0; f.playApi.consumeProduct = async () => { calls++; };
  f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`).uid = 'other';
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }), /OWNER_MISMATCH/);
  assert.equal(calls, 0);
  const s = fixtures({ raw: { ...active(), acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING' } });
  s.db.failWrites = true; s.playApi.acknowledgeSubscription = async () => { calls++; };
  await assert.rejects(s.direct(), /LOCAL_COMMIT_FAILED/); assert.equal(calls, 0);
});

test('REGRESSION SHA256 UID binding validates first claim before grant or provider action', async () => {
  const owner = 'local-owner';
  assert.equal(googlePlayAccountId(owner), purchaseTokenHash(owner));
  const bound = { ...active(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId(owner) } };
  const f = fixtures({ raw: bound }); f.db.data.clear();
  await f.direct({ expectedAccountId: googlePlayAccountId(owner) });
  assert.equal(f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`).accountId, googlePlayAccountId(owner));
  for (const raw of [active(), { ...bound, externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId('other') } }]) {
    const bad = fixtures({ raw }); bad.db.data.clear();
    await assert.rejects(bad.direct({ expectedAccountId: googlePlayAccountId(owner) }), /BINDING_MISSING|BINDING_MISMATCH/);
    assert.equal(bad.db.data.size, 0);
  }
});

test('REGRESSION legacy already-owned unbound tokens restore when required binding is configured', async () => {
  const f = fixtures();
  assert.equal((await f.direct({ expectedAccountId: googlePlayAccountId(f.owner) })).monthlyRemaining, 30);
});

test('REGRESSION top-up Play account binding rejects a wrong first claimant', async () => {
  const f = fixtures({ product: { ...topup(), obfuscatedExternalAccountId: googlePlayAccountId('other') } });
  f.db.data.clear();
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }), /BINDING_MISMATCH/);
  assert.equal(f.db.data.size, 0);
});

test('REGRESSION linked subscription replacement prevents stale old-token grants and revocation', async () => {
  const f = fixtures(); await f.direct(); spend(f);
  const newToken = 'local-new-linked-token';
  const raw = { ...active('GPA.LOCAL.0'), linkedPurchaseToken: f.token };
  f.playApi.getSubscription = async () => raw;
  assert.equal((await f.direct({ purchaseToken: newToken })).monthlyRemaining, 17);
  const old = f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`);
  assert.equal(old.supersededBy, purchaseTokenHash(newToken));
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2020-01-01T00:00:00Z', 'SUBSCRIPTION_STATE_EXPIRED');
  assert.equal((await f.rtdn()).staleToken, true);
  assert.equal(f.db.data.get(`users/${f.owner}`).isPremium, true);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
  f.playApi.getSubscription = async () => active();
  await assert.rejects(f.direct(), /TOKEN_STALE/);
});

test('REGRESSION linked token owned by another UID cannot be claimed or acknowledged', async () => {
  const f = fixtures({ raw: { ...active(), linkedPurchaseToken: 'other-token' } });
  f.db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash('other-token')}`, { uid: 'other-user' });
  await assert.rejects(f.direct(), /OWNER_MISMATCH/);
  assert.equal(f.db.data.size, 2);
});

test('REGRESSION expiry of any old unlinked token cannot revoke the current subscription', async () => {
  const f = fixtures(); await f.direct(); spend(f);
  const stale = 'local-stale-token';
  f.db.data.set(`googlePlayPurchaseTokens/${purchaseTokenHash(stale)}`, { uid: f.owner });
  f.playApi.getSubscription = async () => active('GPA.OLD', '2020-01-01T00:00:00Z', 'SUBSCRIPTION_STATE_EXPIRED');
  assert.equal((await f.rtdn({ classified: { kind: 'subscription', purchaseToken: stale } })).staleToken, true);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
});

test('REGRESSION safe test and unknown RTDN never call Play or grant', async () => {
  const f = fixtures();
  f.playApi.getSubscription = async () => assert.fail('test RTDN must not call Play');
  for (const notification of [{ testNotification: { version: '1.0' } }, { subscriptionNotification: { notificationType: 999, purchaseToken: f.token } }]) {
    const payload = { packageName: pkg, ...notification };
    const parsed = parseRtdnEnvelope({ message: { data: Buffer.from(JSON.stringify(payload)).toString('base64') } }, pkg);
    const result = await f.rtdn({ classified: classifyRtdnEvent(parsed.notification) });
    assert.equal(result.granted, false);
  }
  assert.equal(f.db.data.size, 1);
});

test('REGRESSION voided and canceled top-up notifications automatically reconcile known unused starter credits once', async () => {
  const f = fixtures(); await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' });
  const classified = classifyRtdnEvent({ voidedPurchaseNotification: { purchaseToken: f.token, orderId: 'GPA.LOCAL.TOP', productType: 2, refundType: 1 } });
  const result = await f.rtdn({ classified });
  assert.equal(result.granted, false); assert.equal(result.financialPolicyPending, false);
  assert.equal(result.revokedCredits, 3);
  f.playApi.getProduct = async () => ({ ...topup(), purchaseState: 1 });
  const canceled = await f.rtdn({ classified: { kind: 'topup', action: 'canceled', purchaseToken: f.token, productId: GOOGLE_PLAY_SKUS.topup } });
  assert.equal(canceled.duplicate, true);
  assert.equal(canceled.revokedCredits, 0);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 0);
  assert.equal([...f.db.data.keys()].filter(k => k.startsWith('googlePlayReconciliation/')).length, 1);
});

test('REGRESSION frontend passes SHA256 authenticated UID binding and retains pending on missing App Check', async () => {
  const f = frontend(); await f.context.auditApi.handleSubscribe('pack');
  assert.equal(f.purchases[0].obfuscatedAccountId, googlePlayAccountId('local-owner'));
  const bad = frontend(); bad.context.getAppCheckToken = async () => null;
  await assert.rejects(bad.context.auditApi.verifyNativePurchase(bad.purchase), /AUTH_REQUIRED/);
  assert.equal(bad.calls.length, 0); assert.equal(bad.cleared.length, 0);
});

test('STATIC native build lock prevents client construction and launch; Billing 8 APIs and clean retry are wired', () => {
  const nativeGate = read('android/app/build.gradle');
  assert.match(nativeGate, /GOOGLE_PLAY_BILLING_ENABLED'\) \?: 'false'/);
  assert.match(nativeGate, /!isReleaseTask/);
  assert.match(nativeGate, /ALLOW_BILLABLE_CLOUD_OPERATIONS/);
  assert.match(nativeGate, /SHELF_COMMERCE_APPROVED/);
  assert.match(nativeGate, /2027-01-26T00:00:00Z/);
  assert.match(nativeGate, /"GOOGLE_PLAY_BILLING_ENABLED", nativeBillingEnabled\.toString\(\)/);
  assert.match(java, /if \(!BuildConfig\.GOOGLE_PLAY_BILLING_ENABLED[^\n]*return;[\s\S]*BillingClient\.newBuilder/);
  assert.match(java, /enablePendingPurchases\(PendingPurchasesParams\.newBuilder\(\)\.enableOneTimeProducts\(\)\.build\(\)\)/);
  assert.match(java, /getProductDetailsList\(\)/); assert.match(java, /enableAutoServiceReconnection\(\)/);
  assert.match(java, /connectionTasks\.add/); assert.match(java, /onBillingSetupFinished/);
  assert.match(java, /connecting = false/); assert.match(java, /connectionGeneration/);
  assert.match(java, /BILLING_PURCHASE_IN_PROGRESS/); assert.match(java, /setObfuscatedAccountId\(accountId\)/);
});

test('STATIC structured native pending records use exact equality and synchronized durable commit; partial restore rejects', () => {
  assert.match(java, /synchronized \(persistenceLock\)/); assert.match(java, /\.commit\(\)/);
  assert.doesNotMatch(java, /\.apply\(\)|existing\.contains\(token\)/);
  for (const field of ['productId', 'purchaseToken', 'packageName', 'purchaseType', 'reconciliationState']) assert.ok(java.includes(`"${field}"`));
  assert.match(java, /records\.get\(token\)/); assert.match(java, /records\.remove\(token\)/);
  assert.match(java, /BILLING_RESTORE_PARTIAL/); assert.match(java, /call\.reject\("In-app restoration failed/);
});

test('STATIC Gradle rejects zero, negative and over-limit versionCodes', () => {
  const gradle = read('android/app/build.gradle');
  assert.match(gradle, /requestedVersionCode\.toLong\(\) <= 0/);
  assert.match(gradle, /requestedVersionCode\.toLong\(\) > 2100000000L/);
});

test('LOCAL bounded outbox drain rejects unsafe limits before any data access', async () => {
  const f = fixtures();
  for (const limit of [0, -1, 101, 1.5]) await assert.rejects(retryPendingGooglePlayProviderActions({ db: f.db, playApi: f.playApi, limit }), /RETRY_LIMIT_INVALID/);
});

test('REGRESSION bounded outbox drain retries pending and expired leases without another grant', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  f.playApi.consumeProduct = async () => { throw new Error('LOCAL_PROVIDER_OFFLINE'); };
  await assert.rejects(f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' }));
  const [path] = actionEntries(f)[0];
  f.playApi.consumeProduct = async () => {};
  const result = await retryPendingGooglePlayProviderActions({ db: f.db, playApi: f.playApi, limit: 1 });
  assert.equal(result.length, 1); assert.equal(result[0].providerActionPending, false);
  assert.equal(f.db.data.get(path).state, 'complete');
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 3);
});

test('REGRESSION delayed prior successful-order snapshot cannot roll current cycle backwards', async () => {
  const f = fixtures(); await f.direct();
  f.playApi.getSubscription = async () => active('GPA.LOCAL.1', '2098-02-01T00:00:00Z');
  await f.direct(); spend(f);
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2098-01-01T00:00:00Z');
  assert.equal((await f.rtdn()).monthlyRemaining, 17);
  assert.equal(f.db.data.get(`users/${f.owner}`).subscriptionOrderId, 'GPA.LOCAL.1');
  assert.equal(f.db.data.get(`users/${f.owner}`).subscriptionExpiryTime, '2098-02-01T00:00:00Z');
});

test('REGRESSION durable old-format top-up receipt prevents migrated token regrant', async () => {
  const f = fixtures();
  f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(f.token)}`).purchaseType = 'topup';
  f.db.data.set(`users/${f.owner}`, { starterCredits: 1 });
  f.db.data.set(`users/${f.owner}/billing/ledger`, { starterCredits: 1 });
  const result = await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' });
  assert.equal(result.starterCredits, 1);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).starterCredits, 1);
});

test('REGRESSION expiry-keyed legacy subscription receipt preserves spent balance on migration', async () => {
  const f = fixtures();
  f.db.data.set(`users/${f.owner}`, { subscriptionOrderId: 'GPA.LOCAL.0', monthlyRemaining: 17 });
  f.db.data.set(`users/${f.owner}/billing/ledger`, { monthlyRemaining: 17 });
  assert.equal((await f.direct()).monthlyRemaining, 17);
});

test('REGRESSION configured binding enforcement derives expected ID from authenticated UID', async () => {
  const original = process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED;
  try {
    process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED = 'true';
    const f = fixtures(); f.db.data.clear();
    await assert.rejects(f.direct(), /BINDING_MISSING/);
    assert.equal(f.db.data.size, 0);
    f.playApi.getSubscription = async () => ({ ...active(), externalAccountIdentifiers: { obfuscatedExternalAccountId: googlePlayAccountId(f.owner) } });
    assert.equal((await f.direct()).monthlyRemaining, 30);
  } finally {
    if (original === undefined) delete process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED;
    else process.env.GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED = original;
  }
});

test('REGRESSION completed provider outbox cannot be replayed and missing durable grant cannot consume', async () => {
  const f = fixtures({ product: { ...topup(), consumptionState: 0 } });
  let consumed = 0; f.playApi.consumeProduct = async () => { consumed++; };
  await f.direct({ productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'pack' });
  const [path, action] = actionEntries(f)[0];
  await retryGooglePlayProviderAction({ db: f.db, playApi: f.playApi, actionKey: path.split('/')[1] });
  assert.equal(consumed, 1);
  action.state = 'pending';
  f.db.data.delete(`googlePlayEntitlements/${action.grantEventKey}`);
  await assert.rejects(retryGooglePlayProviderAction({ db: f.db, playApi: f.playApi, actionKey: path.split('/')[1] }), /DURABLE_GRANT_MISSING/);
  assert.equal(consumed, 1);
});

test('STATIC native legacy tokens remain partial until structured migration commits', () => {
  assert.match(java, /LEGACY_PENDING = "pending_tokens"/);
  assert.match(java, /put\("partial", unresolved > 0\)/);
  assert.match(java, /writePending\(records\);[\s\S]*removeLegacyPending\(token\)/);
  assert.match(java, /!value\.equals\(token\)/);
});

test('REGRESSION delayed expired snapshot of prior order cannot revoke current same-token renewal', async () => {
  const f = fixtures(); await f.direct();
  f.playApi.getSubscription = async () => active('GPA.LOCAL.1', '2098-02-01T00:00:00Z');
  await f.direct(); spend(f);
  f.playApi.getSubscription = async () => active('GPA.LOCAL.0', '2020-01-01T00:00:00Z', 'SUBSCRIPTION_STATE_EXPIRED');
  assert.equal((await f.rtdn()).revoked, false);
  assert.equal(f.db.data.get(`users/${f.owner}`).isPremium, true);
  assert.equal(f.db.data.get(`users/${f.owner}/billing/ledger`).monthlyRemaining, 17);
});
