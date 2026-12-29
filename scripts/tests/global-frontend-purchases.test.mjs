import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
const start = source.indexOf('async function verifyNativePurchase(');
const end = source.indexOf('function getGuestCheckoutSessionFromUrl(', start);
assert.ok(start >= 0 && end > start);
const handlers = source.slice(start, end);
const purchase = { productId: 'starter_3_stories_099', purchaseToken: 'local-fixture-token', packageName: 'com.saintangelsstories.app' };
function fixture({ enabled = true, appCheck = 'local-app-check', auth = 'local-auth', gate = true, response = { monthlyRemaining: 0, bonusCredits: 0, starterCredits: 3 }, status = 200, offline = false, restored = null, nativeError = false } = {}) {
  const calls = [], cleared = [], native = [], toasts = [], events = [];
  const user = { uid: 'local-user', getIdToken: async () => auth };
  const context = {
    IS_NATIVE_ANDROID: true, API_BASE: 'https://local.invalid',
    state: { currentUser: user }, monthlyStoriesRemaining: 0, bonusStoriesRemaining: 0, teddyCount: 0,
    crypto: webcrypto, TextEncoder, Uint8Array, AbortController, setTimeout, clearTimeout,
    getAppCheckToken: async () => appCheck,
    updateTeddyCounterUI() {}, fetchTeddyCount: async () => {},
    $: () => null, t: key => key,
    trackEvent: name => events.push(name), showToast: (...args) => toasts.push(args), showPaymentComingSoon() {},
    requireParentalGate: gate === null ? undefined : () => gate,
    console: { warn() {}, error() {} }, SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED: enabled,
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      if (offline) throw new Error('LOCAL_OFFLINE');
      return { ok: status >= 200 && status < 300, status, json: async () => response };
    },
    SaintAngelsBilling: {
      purchase: async options => { native.push(options); if (nativeError) throw new Error('LOCAL_CANCELED'); return { ...purchase }; },
      clearPendingPurchase: async options => { cleared.push(options); },
      getPendingPurchases: async () => restored || { purchases: [{ ...purchase }] },
      restorePurchases: async () => restored || { purchases: [{ ...purchase }] },
    },
  };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(handlers + '\nglobalThis.audit = { verifyNativePurchase, flushPendingGooglePlayPurchases, handleSubscribe };', context);
  return { context, calls, cleared, native, toasts, events, user };
}

test('frontend purchase verifies with Auth and App Check and immediately displays all three starter credits', async () => {
  const f = fixture();
  assert.equal(await f.context.audit.verifyNativePurchase(purchase), true);
  assert.equal(f.calls[0].headers.Authorization, 'Bearer local-auth');
  assert.equal(f.calls[0].headers['X-Firebase-AppCheck'], 'local-app-check');
  assert.equal(f.calls[0].signal.aborted, false);
  assert.equal(JSON.parse(f.calls[0].body).purchaseType, 'pack');
  assert.equal(f.context.teddyCount, 3);
  assert.equal(f.cleared.length, 1);
});
for (const option of [{ appCheck: '' }, { auth: '' }]) {
  test(`frontend missing ${Object.keys(option)[0]} retains token and makes no verification request`, async () => {
    const f = fixture(option);
    await assert.rejects(f.context.audit.verifyNativePurchase(purchase), /AUTH_REQUIRED/);
    assert.equal(f.calls.length, 0); assert.equal(f.cleared.length, 0);
  });
}
for (const enabled of [false, undefined, 'true']) {
  test(`frontend billing flag ${String(enabled)} is not an enabled native purchase`, async () => {
    const f = fixture(); f.context.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED = enabled;
    await f.context.audit.handleSubscribe('pack');
    assert.equal(f.native.length, 0); assert.equal(f.calls.length, 0);
    await assert.rejects(f.context.audit.verifyNativePurchase(purchase), /BILLING_DISABLED/);
  });
}
for (const invalid of [{ productId: 'unknown-product' }, { packageName: 'com.other.app' }]) {
  test(`frontend rejects invalid ${Object.keys(invalid)[0]} before transport and token clearing`, async () => {
    const f = fixture();
    await assert.rejects(f.context.audit.verifyNativePurchase({ ...purchase, ...invalid }), /INVALID/);
    assert.equal(f.calls.length, 0); assert.equal(f.cleared.length, 0);
  });
}
for (const gate of [false, null]) {
  test(`frontend parental gate ${String(gate)} cannot enter native payment`, async () => {
    const f = fixture({ gate }); await f.context.audit.handleSubscribe('pack');
    assert.equal(f.native.length, 0); assert.equal(f.calls.length, 0);
  });
}
test('frontend sends structured native options bound to SHA256 of authenticated account, never raw UID', async () => {
  const f = fixture(); await f.context.audit.handleSubscribe('pack');
  assert.equal(f.native.length, 1);
  assert.equal(f.native[0].type, 'topup');
  assert.equal(f.native[0].obfuscatedAccountId, createHash('sha256').update(f.user.uid).digest('hex'));
  assert.ok(!JSON.stringify(f.native[0]).includes(f.user.uid));
  assert.deepEqual(f.events, ['google_play_purchase_verified']);
});
test('frontend network loss after purchase retains pending token and does not claim payment verified', async () => {
  const f = fixture({ offline: true }); await f.context.audit.handleSubscribe('pack');
  assert.equal(f.native.length, 1); assert.equal(f.cleared.length, 0);
  assert.equal(f.events.length, 0);
  assert.ok(f.toasts.some(([key]) => key === 'purchase_verification_pending'));
});
test('frontend canceled native purchase is not misreported as a saved paid token', async () => {
  const f = fixture({ nativeError: true }); await f.context.audit.handleSubscribe('pack');
  assert.equal(f.cleared.length, 0); assert.equal(f.events.length, 0);
  assert.ok(f.toasts.some(([key]) => key === 'purchase_not_completed'));
  assert.ok(!f.toasts.some(([key]) => key === 'purchase_verification_pending'));
});
for (const response of [{}, { monthlyRemaining: -1 }, { bonusCredits: 'Infinity' }]) {
  test(`frontend malformed successful balance ${JSON.stringify(response)} cannot clear a pending token`, async () => {
    const f = fixture({ response });
    await assert.rejects(f.context.audit.verifyNativePurchase(purchase), /BALANCE_INVALID/);
    assert.equal(f.cleared.length, 0);
  });
}
test('frontend server error retains token for retry', async () => {
  const f = fixture({ status: 503, response: { error: 'LOCAL_UNAVAILABLE' } });
  await assert.rejects(f.context.audit.verifyNativePurchase(purchase), /LOCAL_UNAVAILABLE/);
  assert.equal(f.cleared.length, 0);
});
test('frontend account change during verification cannot clear pending token or update new account UI', async () => {
  const f = fixture();
  f.context.fetch = async () => {
    f.context.state.currentUser = { uid: 'other-user' };
    return { ok: true, json: async () => ({ starterCredits: 3 }) };
  };
  await assert.rejects(f.context.audit.verifyNativePurchase(purchase), /ACCOUNT_CHANGED/);
  assert.equal(f.cleared.length, 0); assert.equal(f.context.teddyCount, 0);
});
test('frontend partial restore verifies available tokens without hiding unresolved provider errors', async () => {
  const f = fixture({ restored: { purchases: [purchase], partial: true, errors: ['LOCAL_SUBS_SCAN_FAILED'] } });
  const result = await f.context.audit.flushPendingGooglePlayPurchases({ restore: true });
  assert.equal(result.verified, 1); assert.equal(result.pending, 0); assert.equal(result.partial, true);
  assert.ok(f.toasts.some(([key]) => key === 'purchase_restore_partial'));
});
test('frontend failed restore leaves every token pending and reports a retry rather than success', async () => {
  const f = fixture({ offline: true });
  const result = await f.context.audit.flushPendingGooglePlayPurchases({ restore: true });
  assert.equal(result.verified, 0); assert.equal(result.pending, 1); assert.equal(f.cleared.length, 0);
  assert.ok(f.toasts.some(([key]) => key === 'purchase_restore_partial'));
});
test('frontend disabled restore never invokes the native or API purchase paths', async () => {
  const f = fixture({ enabled: false });
  f.context.SaintAngelsBilling.restorePurchases = () => assert.fail('Disabled billing scan');
  const result = await f.context.audit.flushPendingGooglePlayPurchases({ restore: true });
  assert.equal(result.disabled, true); assert.equal(f.calls.length, 0);
});
