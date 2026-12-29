import assert from 'node:assert/strict';
import test from 'node:test';
import { GOOGLE_PLAY_SKUS } from '../../services/google-play-billing.js';
import { googlePlayMoneyNanos, googlePlayOrderRefundDetails, productDetails, googlePlayOrderRef, purchaseTokenHash,
  verifyAndGrantPurchase, processRtdnPurchase, reconcileGooglePlayVoidedPurchase, createGooglePlayClient } from '../../services/google-play-entitlements.js';
import { reconcileGooglePlayVoidedPurchases, recordFailedRtdnEvent, executeGooglePlayRtdnEvent } from '../../services/billing-recovery.js';
import { recoverCommercialKnownOrderRefunds } from '../../services/commercial-billing-maintenance.js';

globalThis.fetch = async () => assert.fail('LIVE_NETWORK_FORBIDDEN');
const clone = value => value === undefined ? undefined : structuredClone(value);
class Db {
  constructor() { this.data = new Map(); this.tail = Promise.resolve(); this.queries = []; this.failCommit = false; }
  snap(key) { return { exists: this.data.has(key), id: key.split('/').at(-1), data: () => clone(this.data.get(key)) }; }
  collection(path) { return this.query(path); }
  ref(key) { return { key, id: key.split('/').at(-1), collection: p => this.collection(`${key}/${p}`), get: async () => this.snap(key) }; }
  query(path, filters = [], sorts = [], cap = Infinity) {
    return { doc: id => this.ref(`${path}/${id}`), where: (...f) => this.query(path, [...filters, f], sorts, cap),
      orderBy: (...s) => this.query(path, filters, [...sorts, s], cap), limit: n => this.query(path, filters, sorts, n), get: async () => {
        this.queries.push({ path, filters, sorts, cap });
        const docs = [...this.data].filter(([key, data]) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes('/')
          && filters.every(([field, op, value]) => op === '==' ? data[field] === value : op === '<=' ? data[field] <= value : assert.fail(op)));
        docs.sort((a, b) => { for (const [field] of sorts) { if (a[1][field] !== b[1][field]) return a[1][field] < b[1][field] ? -1 : 1; } return a[0].localeCompare(b[0]); });
        return { docs: docs.slice(0, cap).map(([key]) => this.snap(key)) };
      } };
  }
  runTransaction(fn) {
    const next = this.tail.then(async () => {
      const writes = [];
      const tx = { get: async r => { assert.equal(writes.length, 0, 'all reads precede writes'); return r.key ? this.snap(r.key) : r.get(); },
        set: (r, d, o) => writes.push({ key: r.key, data: clone(d), merge: o?.merge }),
        create: (r, d) => writes.push({ key: r.key, data: clone(d), create: true }),
        update: (r, d) => writes.push({ key: r.key, data: clone(d), merge: true }) };
      const result = await fn(tx);
      if (this.failCommit) throw new Error('SYNTHETIC_COMMIT_FAILURE');
      for (const r of writes) if (r.create) assert.equal(this.data.has(r.key), false);
      for (const r of writes) this.data.set(r.key, r.merge ? { ...this.data.get(r.key), ...r.data } : r.data);
      return result;
    }); this.tail = next.catch(() => {}); return next;
  }
}
const pkg = 'com.saintangelsstories.app', uid = 'local-owner', token = 'PRIVATE_LOCAL_TOKEN', orderId = 'GPA.LOCAL..0';
const money = (units, nanos = 0, currencyCode = 'GBP') => ({ currencyCode, units: String(units), nanos });
const event = (units, nanos = 0, id = 1, state = 'PROCESSED_SUCCESSFULLY') => ({ createTime: `2026-12-28T00:00:0${id}Z`, processTime: `2026-12-28T00:01:0${id}Z`, state, refundDetails: { total: money(units, nanos) } });
function fixture({ kind = 'subscription', quantity = 1, environment = 'production' } = {}) {
  const db = new Db(), productId = GOOGLE_PLAY_SKUS[kind === 'subscription' ? 'subscription' : 'topup'];
  let product = { productId, orderId, purchaseState: 0, consumptionState: 1, quantity, refundableQuantity: quantity, ...(environment === 'staging' ? { purchaseType: 0 } : {}) };
  let subscription = { subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE', acknowledgementState: 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED',
    lineItems: [{ productId, latestSuccessfulOrderId: orderId, expiryTime: '2098-01-01T00:00:00Z' }], ...(environment === 'staging' ? { testPurchase: {} } : {}) };
  let order = { orderId, purchaseToken: token, state: 'PARTIALLY_REFUNDED', lineItems: [{ productId }], total: money(10), orderHistory: { partialRefundEvents: [] },
    buyerAddress: { buyerCountry: 'PRIVATE_COUNTRY', buyerPostcode: 'PRIVATE_POSTCODE' } };
  const api = { getSubscription: async () => clone(subscription), getProduct: async () => clone(product), getOrder: async () => clone(order) };
  const profilePath = environment === 'production' ? `users/${uid}` : `users/${uid}/stagingBilling/profile`;
  const ledgerPath = `users/${uid}/${environment === 'production' ? 'billing' : 'stagingBilling'}/ledger`;
  const verify = () => verifyAndGrantPurchase({ db, uid, packageName: pkg, productId, purchaseToken: token, purchaseType: kind, playApi: api, environment });
  const refund = (full = false) => processRtdnPurchase({ db, packageName: pkg, environment, playApi: api,
    classified: { kind: 'voided', purchaseToken: token, orderId, productType: kind === 'subscription' ? 1 : 2, refundType: full ? 1 : 2 } });
  const ledger = () => db.data.get(ledgerPath), profile = () => db.data.get(profilePath);
  const paidOrder = () => db.data.get(googlePlayOrderRef(db, environment, pkg, orderId).key);
  return { db, api, product, subscription, order, verify, refund, ledger, profile, paidOrder, environment, ledgerPath, profilePath,
    spend: amount => { ledger()[kind === 'subscription' ? 'monthlyRemaining' : 'starterCredits'] = amount; profile()[kind === 'subscription' ? 'monthlyRemaining' : 'starterCredits'] = amount; },
    events: events => { order.orderHistory.partialRefundEvents = events; } };
}
const audits = f => [...f.db.data].filter(([key]) => key.startsWith('googlePlayReconciliation/')).map(([, data]) => data);

test('Money uses exact BigInt units/nanos, currency binding and official processed enum only', () => {
  assert.equal(googlePlayMoneyNanos(money('9007199254740993', 1)), 9007199254740993000000001n);
  for (const value of [money(1, -1), money(-1), money(1, 1.5), money(1, 1000000000), { currencyCode: 'gbp', units: '1' }]) assert.throws(() => googlePlayMoneyNanos(value), /MONEY_INVALID/);
  assert.throws(() => googlePlayMoneyNanos(money(1), 'USD'), /MONEY_INVALID/);
  const f = fixture(); f.events([event(5), event(5, 0, 2, 'PENDING')]);
  assert.equal(googlePlayOrderRefundDetails(f.order, { orderId, purchaseToken: token, productId: GOOGLE_PLAY_SKUS.subscription }).numerator, '5000000000');
  f.events([event(5, 0, 1, 'PROCESSED')]); assert.throws(() => googlePlayOrderRefundDetails(f.order, { orderId, purchaseToken: token, productId: GOOGLE_PLAY_SKUS.subscription }), /STATE_INVALID/);
});
for (const environment of ['production', 'staging']) test(`partial monetary refund freezes unused basis and cumulative flooring in ${environment}`, async () => {
  const f = fixture({ environment }); await f.verify(); f.spend(17); f.ledger().bonusCredits = 8; f.ledger().starterCredits = 6;
  f.events([event(2, 500000000)]); assert.equal((await f.refund()).revokedCredits, 4); assert.equal(f.ledger().monthlyRemaining, 13);
  await Promise.all(Array.from({ length: 20 }, () => f.refund())); assert.equal(audits(f).length, 1);
  f.spend(11); f.events([event(2, 500000000), event(2, 500000000, 2)]);
  assert.equal((await f.refund()).revokedCredits, 4); assert.equal(f.ledger().monthlyRemaining, 7);
  assert.equal(f.paidOrder().refundUnusedBasis, 17); assert.equal(f.paidOrder().refundCumulativeTarget, 8);
  f.events([event(1)]); assert.equal((await f.refund()).revokedCredits, 0); assert.equal(f.ledger().monthlyRemaining, 7);
  assert.equal((await f.verify()).monthlyRemaining, 7); assert.equal(f.profile().isPremium, true); assert.equal(f.paidOrder().state, 'partially_refunded');
  assert.equal(f.ledger().bonusCredits, 8); assert.equal(f.ledger().starterCredits, 6);
  assert.doesNotMatch(JSON.stringify(audits(f)), /PRIVATE_LOCAL_TOKEN|PRIVATE_COUNTRY|PRIVATE_POSTCODE/);
  assert.equal((await f.refund(true)).revokedCredits, 7); assert.equal(f.ledger().monthlyRemaining, 0);
  await assert.rejects(f.verify(), /PURCHASE_REVOKED/);
});
test('pending or delayed monetary evidence retries without revoking or completing durable RTDN', async () => {
  const f = fixture(); await f.verify(); f.events([event(5, 0, 1, 'PENDING')]);
  const classified = { kind: 'voided', purchaseToken: token, orderId, productType: 1, refundType: 2 };
  const recorded = await recordFailedRtdnEvent({ db: f.db, packageName: pkg, classified, eventId: 'partial-delayed' });
  const first = await executeGooglePlayRtdnEvent({ db: f.db, playApi: f.api, eventKey: recorded.eventKey });
  assert.equal(first.state, 'pending'); assert.equal(f.ledger().monthlyRemaining, 30); assert.equal(audits(f).length, 0);
  f.events([event(5)]); const retry = f.db.data.get(`googlePlayRtdnRetries/${recorded.eventKey}`);
  assert.equal((await executeGooglePlayRtdnEvent({ db: f.db, playApi: f.api, eventKey: recorded.eventKey, now: retry.nextAttemptAt })).state, 'complete');
  assert.equal(f.ledger().monthlyRemaining, 15);
});
test('held partial leaves access suspended, active recovery restores only valid unused, full removes parked', async () => {
  const f = fixture(); await f.verify(); f.spend(12); f.subscription.subscriptionState = 'SUBSCRIPTION_STATE_ON_HOLD';
  await processRtdnPurchase({ db: f.db, packageName: pkg, classified: { kind: 'subscription', action: 'on_hold', purchaseToken: token }, playApi: f.api });
  f.events([event(5)]); assert.equal((await f.refund()).revokedCredits, 6); assert.equal(f.ledger().monthlySuspendedRemaining, 6); assert.equal(f.ledger().monthlyCreditState, 'suspended');
  f.subscription.subscriptionState = 'SUBSCRIPTION_STATE_ACTIVE'; assert.equal((await f.verify()).monthlyRemaining, 6);
  f.subscription.subscriptionState = 'SUBSCRIPTION_STATE_ON_HOLD'; await processRtdnPurchase({ db: f.db, packageName: pkg, classified: { kind: 'subscription', action: 'on_hold', purchaseToken: token }, playApi: f.api });
  await f.refund(true); assert.equal(f.ledger().monthlySuspendedRemaining, 0);
});
test('multi-quantity starter provider remaining snapshot is cumulative, duplicate/stale snapshots cannot re-debit', async () => {
  const f = fixture({ kind: 'topup', quantity: 10 }); assert.equal((await f.verify()).starterCredits, 30);
  f.ledger().starterAllocations[0].remaining = 20; f.spend(20); f.ledger().bonusCredits = 4;
  f.product.refundableQuantity = 8; assert.equal((await f.refund()).revokedCredits, 4);
  f.product.refundableQuantity = 5; assert.equal((await f.refund()).revokedCredits, 6); assert.equal(f.ledger().starterCredits, 10);
  for (const remaining of [5, 8, 10]) { f.product.refundableQuantity = remaining; await f.refund(); assert.equal(f.ledger().starterCredits, 10); }
  assert.equal(f.ledger().starterAllocations[0].remaining, 10); assert.equal(f.ledger().bonusCredits, 4);
  f.product.refundableQuantity = 5; assert.equal((await f.verify()).starterCredits, 10);
  await f.refund(true); assert.equal(f.ledger().starterCredits, 0);
});
test('voidedQuantity events are deltas 2 then 3, full without quantity removes remaining 5; duplicate pages safe', async () => {
  const f = fixture({ kind: 'topup', quantity: 10 }); await f.verify(); const now = Date.now(); let quantity = 2, time = now - 10;
  f.api.listVoidedPurchases = async () => ({ voidedPurchases: [{ purchaseToken: token, orderId, voidedTimeMillis: String(time), ...(quantity === null ? {} : { voidedQuantity: quantity }) }] });
  const pass = () => reconcileGooglePlayVoidedPurchases({ db: f.db, playApi: f.api, packageName: pkg, enabled: true, now, startTimeMillis: now - 1000, endTimeMillis: now });
  await pass(); assert.equal(f.ledger().starterCredits, 24); await pass(); assert.equal(f.ledger().starterCredits, 24);
  quantity = 3; time++; await pass(); assert.equal(f.ledger().starterCredits, 15); await pass(); assert.equal(f.ledger().starterCredits, 15);
  quantity = null; time++; await pass(); assert.equal(f.ledger().starterCredits, 0); await pass(); assert.equal(f.ledger().starterCredits, 0);
  assert.equal(audits(f).length, 3);
});
test('bounded historic pooled starter allocation is proportional with stable largest-remainder ties, preserving new allocations/bonus', async () => {
  const f = fixture({ kind: 'topup' }); await f.verify(); f.ledger().starterAllocations = []; f.spend(4);
  const secondToken = purchaseTokenHash('SECOND_PRIVATE');
  f.db.data.set(`googlePlayPurchaseTokens/${secondToken}`, { uid, tokenHash: secondToken, environment: 'production', packageName: pkg, productId: GOOGLE_PLAY_SKUS.topup, purchaseType: 'topup', lastSuccessfulOrderId: 'GPA.Z', originalGrant: 3 });
  f.ledger().bonusCredits = 7; f.product.refundableQuantity = 0;
  assert.equal((await f.refund(true)).revokedCredits, 2); assert.equal(f.ledger().starterCredits, 2); assert.equal(f.ledger().bonusCredits, 7);
  assert.deepEqual(f.ledger().starterAllocations.map(r => [r.orderId, r.remaining]), [[orderId, 0], ['GPA.Z', 2]]);
  assert.equal(f.ledger().starterAllocationMigration.version, 1); assert.equal(f.ledger().starterAllocationMigration.historicalUsageInferred, false);
  const before = clone(f.ledger()); await f.refund(true); assert.deepEqual(f.ledger(), before);
  assert.ok(f.db.queries.every(q => Number.isFinite(q.cap) && q.cap <= 101));
});
test('historic attribution protects unrelated known new starter allocations and unassociated excess', async () => {
  const f = fixture({ kind: 'topup' }); await f.verify(); f.ledger().starterAllocations = [{ orderId: 'GPA.NEW', tokenHash: 'new-hash', originalGrant: 3, remaining: 3 }];
  f.spend(10); await f.refund(true); assert.equal(f.ledger().starterCredits, 7); assert.equal(f.ledger().starterAllocations.find(r => r.orderId === 'GPA.NEW').remaining, 3);
});
test('legacy missing order identity remains automatically auditable without inventing a source or clawing unrelated units', async () => {
  const f = fixture({ kind: 'topup' }); await f.verify(); f.ledger().starterAllocations = [];
  delete f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`).lastSuccessfulOrderId;
  await f.refund(true); assert.equal(f.ledger().starterCredits, 3); assert.equal(audits(f)[0].consumableClawback, 'no_matching_known_grant');
  assert.equal(f.ledger().starterAllocationMigration.version, undefined);
});
test('historic >100 receipts fails bounded and atomically rather than an unlimited migration', async () => {
  const f = fixture({ kind: 'topup' }); await f.verify(); f.ledger().starterAllocations = [];
  for (let i = 0; i < 101; i++) f.db.data.set(`googlePlayPurchaseTokens/legacy-${i}`, { uid });
  await assert.rejects(f.refund(true), /MIGRATION_PAGE_LIMIT/); assert.equal(f.ledger().starterCredits, 3); assert.equal(audits(f).length, 0);
});
test('provider amount identity/currency errors and deletion never mutate credits', async () => {
  for (const mode of ['currency', 'order', 'token', 'sku', 'deletion', 'environment']) {
    const f = fixture(); await f.verify(); f.events([event(5)]);
    if (mode === 'currency') f.order.orderHistory.partialRefundEvents[0].refundDetails.total.currencyCode = 'USD';
    if (mode === 'order') f.order.orderId = 'different'; if (mode === 'token') f.order.purchaseToken = 'different'; if (mode === 'sku') f.order.lineItems[0].productId = 'different';
    if (mode === 'deletion') f.db.data.set(`accountDeletions/${uid}`, { status: 'in_progress' });
    if (mode === 'environment') f.db.data.get(`googlePlayPurchaseTokens/${purchaseTokenHash(token)}`).environment = 'staging';
    await assert.rejects(f.refund(), /INVALID|MISMATCH|DELETING/); assert.equal(f.ledger().monthlyRemaining, 30); assert.equal(audits(f).length, 0);
  }
});
test('known-order monetary partial without void API is bounded, privacy-minimal and disabled before access', async () => {
  const blocked = new Proxy({}, { get: () => assert.fail('DISABLED_ACCESS') });
  assert.equal((await recoverCommercialKnownOrderRefunds({ db: blocked, playApi: blocked })).disabled, true);
  const f = fixture(); await f.verify(); f.spend(10); f.events([event(5)]);
  const options = { db: f.db, playApi: f.api, environment: 'production', packageName: pkg, enabled: true, rtdnEnabled: true, now: Date.now() };
  assert.equal((await recoverCommercialKnownOrderRefunds(options)).reconciled, 1); assert.equal(f.ledger().monthlyRemaining, 5);
  assert.equal((await recoverCommercialKnownOrderRefunds(options)).scanned, 0);
  assert.ok(f.db.queries.every(q => q.cap <= 20)); assert.doesNotMatch(JSON.stringify(audits(f)), /PRIVATE_POSTCODE|PRIVATE_COUNTRY|PRIVATE_LOCAL_TOKEN/);
});
test('Orders full chargeback recheck revokes matching unused and retains chargeback audit', async () => {
  const f = fixture(); await f.verify(); f.spend(9);
  f.order.state = 'REFUNDED'; f.order.orderHistory.refundEvent = { eventTime: '2026-12-28T00:00:00Z', refundReason: 'CHARGEBACK', refundDetails: { total: money(10) } };
  await recoverCommercialKnownOrderRefunds({ db: f.db, playApi: f.api, environment: 'production', packageName: pkg, enabled: true, rtdnEnabled: true });
  assert.equal(f.ledger().monthlyRemaining, 0); assert.equal(audits(f)[0].action, 'chargeback');
});
test('client uses exact encoded official orders GET contract and never transmits PII', async () => {
  let request; const api = createGooglePlayClient({ auth: { getClient: async () => ({ getAccessToken: async () => 'fake' }) }, fetchImpl: async (url, options) => { request = { url, options }; return { ok: true, text: async () => '{}' }; } });
  await api.getOrder(pkg, 'GPA/private', { signal: new AbortController().signal }); assert.match(request.url, /applications\/com\.saintangelsstories\.app\/orders\/GPA%2Fprivate$/);
  assert.equal(request.options.body, undefined); assert.equal(request.options.signal.aborted, false);
});
test('product quantity defaults to 1, rejects floats/negative/overflow and validates remaining quantity', () => {
  const raw = { purchaseState: 0, consumptionState: 1 }; assert.equal(productDetails(raw, GOOGLE_PLAY_SKUS.topup).quantity, 1);
  for (const patch of [{ quantity: 0 }, { quantity: 1001 }, { quantity: 2.5 }, { quantity: '2' }, { quantity: 2, refundableQuantity: 3 }, { refundableQuantity: -1 }]) assert.throws(() => productDetails({ ...raw, ...patch }, GOOGLE_PLAY_SKUS.topup), /QUANTITY_INVALID/);
});

test('prorated monetary starter refund works when refundable quantity has not changed, then full zeros matching units', async () => {
  const f = fixture({ kind: 'topup', quantity: 4 }); await f.verify(); f.ledger().starterAllocations[0].remaining = 9; f.spend(9);
  f.events([event(2, 500000000)]); assert.equal((await f.refund()).revokedCredits, 2); assert.equal(f.ledger().starterCredits, 7);
  f.events([event(2, 500000000), event(2, 500000000, 2)]); assert.equal((await f.refund()).revokedCredits, 2); assert.equal(f.ledger().starterCredits, 5);
  assert.equal((await f.verify()).starterCredits, 5); await f.refund(true); assert.equal(f.ledger().starterCredits, 0);
});
test('Orders client discards buyer address, personal and arbitrary provider fields before returning financial evidence', async () => {
  const f = fixture(); f.events([event(5)]); f.order.childName = 'PRIVATE_CHILD'; f.order.orderDetails = { privateAddress: 'PRIVATE_ADDRESS' };
  f.order.lineItems[0].description = 'PRIVATE_DESCRIPTION';
  const api = createGooglePlayClient({ auth: { getClient: async () => ({ getAccessToken: async () => 'fake' }) },
    fetchImpl: async () => ({ ok: true, text: async () => JSON.stringify(f.order) }) });
  const result = await api.getOrder(pkg, orderId); assert.doesNotMatch(JSON.stringify(result), /PRIVATE_POSTCODE|PRIVATE_COUNTRY|PRIVATE_CHILD|PRIVATE_ADDRESS|PRIVATE_DESCRIPTION/);
  assert.equal(googlePlayOrderRefundDetails(result, { orderId, purchaseToken: token, productId: GOOGLE_PLAY_SKUS.subscription }).numerator, '5000000000');
});
test('money denominator or currency drift cannot reinterpret an earlier cumulative refund or double-claw remaining units', async () => {
  const f = fixture(); await f.verify(); f.events([event(5)]); await f.refund();
  f.order.total = money(20); f.events([event(15)]); await assert.rejects(f.refund(), /MONEY_MISMATCH/); assert.equal(f.ledger().monthlyRemaining, 15);
  f.order.total = money(10, 0, 'USD'); f.events([event(5)]); f.order.orderHistory.partialRefundEvents[0].refundDetails.total.currencyCode = 'USD';
  await assert.rejects(f.refund(), /MONEY_MISMATCH/); assert.equal(f.ledger().monthlyRemaining, 15); assert.equal(audits(f).length, 1);
});
