import { assertUid } from './security-contracts.js';
import { purchaseTokenHash, subscriptionDetails, assertBinding, assertOwner } from './google-play-entitlements.js';
import { assertBillingEnvironment } from './google-play-billing.js';

/** Invoked only by recent-Auth + App-Check account deletion, after its durable
 * tombstone. No provider calls while billing is disabled. Missing legacy raw
 * references fail closed: restore the purchase instead of pretending a hash
 * can cancel it. USER_REQUESTED_STOP_RENEWALS preserves Google's installment
 * commitments; it is not a refund or a promise to erase outstanding payments. */
export async function cancelGooglePlayAccountSubscriptions({ db, uid, playApi,
  enabled = false, timeoutMs = 15000 } = {}) {
  assertUid(uid);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 15000) throw Error('PLAY_CANCEL_TIMEOUT_INVALID');
  for (const environment of ['production', 'staging']) {
    const root = db.collection('users').doc(uid);
    const billing = root.collection(environment === 'staging' ? 'stagingBilling' : 'billing');
    const ref = billing.doc('subscription');
    const profileRef = environment === 'staging' ? billing.doc('profile') : root;
    const [snap, profile, ledger] = await Promise.all([ref.get(), profileRef.get(), billing.doc('ledger').get()]);
    const data = snap.data();
    if (!snap.exists || !data.purchaseToken) {
      const paid = { ...profile.data(), ...ledger.data() };
      const expiry = Date.parse(paid.billingCycleEnd || paid.subscriptionExpiryTime);
      if (paid.googlePlayPurchaseTokenHash && (!Number.isFinite(expiry) || expiry > Date.now())
        && !data?.renewalStoppedAt && paid.subscriptionState !== 'SUBSCRIPTION_STATE_EXPIRED') throw Error('PLAY_CANCEL_REFERENCE_REQUIRED');
      continue;
    }
    assertBillingEnvironment(data, environment);
    if (data.uid !== uid || typeof data.purchaseToken !== 'string' || data.purchaseToken.length > 4096
      || purchaseTokenHash(data.purchaseToken) !== data.tokenHash) throw Error('PLAY_CANCEL_REFERENCE_INVALID');
    if (enabled !== true) throw Error('PLAY_CANCEL_BILLING_DISABLED');
    const owner = await db.collection('googlePlayPurchaseTokens').doc(data.tokenHash).get();
    if (!owner.exists) throw Error('PLAY_CANCEL_OWNER_MISSING');
    assertBillingEnvironment(owner.data(), environment);
    assertOwner(owner.data(), uid, data.packageName, data.productId);
    if (owner.data().supersededBy) throw Error('PLAY_CANCEL_REFERENCE_STALE');
    const controller = new AbortController();
    let timer;
    const stopped = details => details.state === 'SUBSCRIPTION_STATE_EXPIRED'
      || details.state === 'SUBSCRIPTION_STATE_CANCELED' || details.autoRenewEnabled === false;
    const read = async () => {
      const details = subscriptionDetails(await playApi.getSubscription(data.packageName, data.purchaseToken, { signal: controller.signal }));
      if (environment === 'staging' && !details.testPurchase) throw Error('PLAY_CANCEL_TEST_PURCHASE_REQUIRED');
      assertBinding(details, owner.data(), uid);
      return details;
    };
    try {
      await Promise.race([(async () => {
        if (stopped(await read())) return;
        if (controller.signal.aborted) throw Error('PLAY_CANCEL_TIMEOUT');
        try { await playApi.cancelSubscription(data.packageName, data.purchaseToken, { signal: controller.signal }); }
        catch (error) { if (!stopped(await read())) throw error; }
        if (controller.signal.aborted) throw Error('PLAY_CANCEL_TIMEOUT');
      })(), new Promise((_, reject) => { timer = setTimeout(() => {
        controller.abort(); reject(Error('PLAY_CANCEL_TIMEOUT'));
      }, timeoutMs); })]);
      await db.runTransaction(async tx => {
        const fresh = await tx.get(ref);
        if (!fresh.exists || fresh.data().tokenHash !== data.tokenHash) throw Error('PLAY_CANCEL_REFERENCE_CHANGED');
        tx.set(ref, { purchaseToken: null, renewalStoppedAt: Date.now(), updatedAt: Date.now() }, { merge: true });
      });
    } finally { clearTimeout(timer); }
  }
}
