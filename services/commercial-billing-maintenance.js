import crypto from 'node:crypto';
import { reconcileGooglePlayVoidedPurchases, migrateGooglePlayKnownOrderRefundChecks } from './billing-recovery.js';
import { GOOGLE_PLAY_SKUS } from './google-play-billing.js';
import { googlePlayOrderRef, assertGooglePlayOrder, googlePlayOrderRefundDetails, reconcileGooglePlayVoidedPurchase, purchaseTokenHash } from './google-play-entitlements.js';

const DAY = 86400000;
const idFor = (environment, packageName) => crypto.createHash('sha256').update(JSON.stringify([environment, packageName])).digest('hex');
const safeDocumentCursor = value => typeof value === 'string' && value.length === 64 && /^[a-f0-9]{64}$/.test(value);

/** One private Scheduler execution, one bounded provider page. No timers or
 * credentials are created here. Cursor records contain no customer identities.
 * Financial changes remain idempotent even when a worker loses its cursor lease.
 */
export async function recoverCommercialVoidedPurchases({ db, playApi, environment,
  packageName, enabled = false, rtdnEnabled = false, limit = 100, now = Date.now(),
  reconcile = reconcileGooglePlayVoidedPurchases, knownOrderRecovery = recoverCommercialKnownOrderRefunds,
  knownOrderMigration = migrateGooglePlayKnownOrderRefundChecks, emit = record => console.log(JSON.stringify(record)) }) {
  if (enabled !== true || rtdnEnabled !== true) return { disabled: true, retryable: false, scanned: 0 };
  if (!['production', 'staging'].includes(environment) || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName || '')
    || limit !== 100 || !Number.isSafeInteger(now)) throw new Error('INVALID_VOIDED_MAINTENANCE_REQUEST');
  const ref = db.collection('googlePlayVoidedCursors').doc(idFor(environment, packageName));
  const leaseId = crypto.randomUUID(), started = Date.now();
  const clock = () => now + Math.max(0, Date.now() - started);
  const claim = await db.runTransaction(async tx => {
    const snap = await tx.get(ref); const data = snap.data() || {};
    if (snap.exists && (data.environment !== environment || data.packageName !== packageName)) throw new Error('VOIDED_CURSOR_ISOLATION_MISMATCH');
    if (Number(data.leaseUntil || 0) > now || Number(data.nextAttemptAt || 0) > now) return null;
    const migrationCursor = data.knownOrderMigrationCursor ?? null;
    const migrationComplete = data.knownOrderMigrationComplete ?? false;
    if ((migrationCursor !== null && !safeDocumentCursor(migrationCursor))
      || typeof migrationComplete !== 'boolean' || (migrationComplete && migrationCursor !== null)) throw new Error('INVALID_KNOWN_ORDER_MIGRATION_CURSOR');
    const startTimeMillis = data.startTimeMillis ?? now - 29 * DAY;
    const endTimeMillis = data.endTimeMillis ?? now;
    // The provider exposes only its last thirty days. Never silently discard
    // an unfinished expired page or claim that older financial history passed.
    if (!Number.isSafeInteger(startTimeMillis) || !Number.isSafeInteger(endTimeMillis)
      || startTimeMillis < now - 30 * DAY || endTimeMillis > now || startTimeMillis >= endTimeMillis) throw new Error('VOIDED_CURSOR_WINDOW_EXPIRED');
    const cursor = data.cursor || null;
    tx.set(ref, { environment, packageName, startTimeMillis, endTimeMillis, cursor,
      leaseId, leaseUntil: now + 90000, state: 'in_flight', updatedAt: now }, { merge: true });
    tx.set(ref, { knownOrderMigrationCursor: migrationCursor, knownOrderMigrationComplete: migrationComplete }, { merge: true });
    return { window: { startTimeMillis, endTimeMillis, cursor }, migrationCursor, migrationComplete };
  });
  if (!claim) return { disabled: false, retryable: false, busy: true, scanned: 0 };
  const ownsLease = data => data?.leaseId === leaseId && data.environment === environment
    && data.packageName === packageName && Number(data.leaseUntil) > clock();
  const fence = async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists || !ownsLease(snap.data())) throw new Error('VOIDED_MAINTENANCE_LEASE_LOST');
  };
  // The existing migration has per-receipt transactions. Fence each one in the
  // SAME transaction as its write, including refunds in the subsequent poll.
  // No extra collection, scheduler, provider client or personal global state.
  const fencedDb = { collection: name => db.collection(name), runTransaction: fn => db.runTransaction(async tx => { await fence(tx); return fn(tx); }) };
  let result, migration; let failure = null, migrationFailure = null, knownOrderFailure = null;
  let knownOrders = { scanned: 0, reconciled: 0, retryable: false, results: [] };
  try {
    result = await reconcile({ db, playApi, environment, packageName, limit,
      now, enabled: true, budgetMs: 15000, ...claim.window });
  } catch (error) { failure = error; }
  if (!failure) {
    try {
      await db.runTransaction(fence);
      if (!claim.migrationComplete) {
        // One finite page, before the due poll: valid historical receipts join
        // automatically rather than relying on a founder's one-off CLI run.
        migration = await knownOrderMigration({ db: fencedDb, environment, packageName, enabled: true,
          limit: 20, after: claim.migrationCursor, now });
        if (migration?.disabled !== false || !Number.isSafeInteger(migration.scanned) || migration.scanned < 0 || migration.scanned > 20
          || !Number.isSafeInteger(migration.migrated) || migration.migrated < 0 || migration.migrated > migration.scanned
          || !Array.isArray(migration.results) || migration.results.length !== migration.scanned
          || (migration.nextCursor !== null && (!safeDocumentCursor(migration.nextCursor)
            || migration.scanned !== 20 || (claim.migrationCursor !== null && migration.nextCursor <= claim.migrationCursor)))
          || migration.results.some(item => !!item.error) || migration.retryable === true || migration.repeatPage === true) throw new Error('KNOWN_ORDER_MIGRATION_RETRY_REQUIRED');
      }
      await db.runTransaction(fence);
    } catch (error) { migrationFailure = error; }
    if (!migrationFailure) {
      try { knownOrders = await knownOrderRecovery({ db: fencedDb, playApi, environment, packageName, enabled, rtdnEnabled, limit: 20, now, budgetMs: 10000 }); }
      catch (error) { knownOrderFailure = error; }
    }
  }
  const voidedRetryable = !!failure || result?.repeatPage === true || result?.results?.some(item => !!item.error) === true;
  const retryable = voidedRetryable || !!migrationFailure || !!knownOrderFailure || knownOrders.retryable === true;
  const saved = await db.runTransaction(async tx => {
    const snap = await tx.get(ref); const data = snap.data();
    if (!snap.exists || !ownsLease(data)) return false;
    let next = claim.window;
    if (!voidedRetryable) {
      if (result.nextCursor) next = { ...claim.window, cursor: result.nextCursor };
      else next = { startTimeMillis: Math.max(now - 29 * DAY, claim.window.endTimeMillis - DAY), endTimeMillis: now, cursor: null };
    }
    // A completed window overlaps one day for delayed API visibility, with
    // no future timestamps sent to the provider. Failed migration pages repeat
    // their exact hash cursor; already-written receipt markers are idempotent.
    tx.set(ref, { ...next,
      knownOrderMigrationCursor: migration && !migrationFailure ? migration.nextCursor : claim.migrationCursor,
      knownOrderMigrationComplete: migration && !migrationFailure ? migration.nextCursor === null : claim.migrationComplete,
      leaseId: null, leaseUntil: 0,
      nextAttemptAt: retryable ? now + 60000 : 0, state: retryable ? 'retry_required' : 'pending',
      scanned: Number(result?.scanned || 0), updatedAt: now }, { merge: true });
    return true;
  });
  const migrationReviewCount = !migrationFailure ? migration?.results?.filter(item => ['unresolved', 'review_required'].includes(item.outcome)).length || 0 : 0;
  const reviewCount = (result?.results?.filter(item => item.state === 'review_required').length || 0)
    + (knownOrders.results?.filter(item => item.state === 'review_required').length || 0) + migrationReviewCount;
  const record = { event: 'billing.voided_reconciliation', severity: retryable || !saved || reviewCount > 0 ? 'ERROR' : 'INFO',
    environment, retryable: retryable || !saved, scanned: Number(result?.scanned || 0),
    reconciled: Number(result?.reconciled || 0), reviewCount, migrationReviewCount,
    knownOrderMigrationScanned: !migrationFailure ? Number(migration?.scanned || 0) : 0, knownOrderMigrated: !migrationFailure ? Number(migration?.migrated || 0) : 0,
    timestamp: new Date(now).toISOString() };
  emit(record);
  if (failure) throw new Error('VOIDED_MAINTENANCE_RETRY_REQUIRED');
  return { disabled: false, retryable: record.retryable, knownOrdersScanned: knownOrders.scanned, knownOrdersReconciled: knownOrders.reconciled, scanned: record.scanned,
    reconciled: record.reconciled, reviewCount, migrationReviewCount, cursorSaved: saved,
    knownOrderMigrationScanned: record.knownOrderMigrationScanned, knownOrderMigrated: record.knownOrderMigrated,
    knownOrderMigrationComplete: saved && (migration && !migrationFailure ? migration.nextCursor === null : claim.migrationComplete) };
}

/** Re-read only known active private order receipts; never enumerate Google
 * orders globally. Due time is on each receipt (no personal global cursor).
 * The caller uses its existing authenticated finite maintenance execution.
 */
export async function recoverCommercialKnownOrderRefunds({ db, playApi, environment, packageName,
  enabled = false, rtdnEnabled = false, limit = 20, now = Date.now(), budgetMs = 10000 }) {
  if (enabled !== true || rtdnEnabled !== true) return { disabled: true, scanned: 0, reconciled: 0, retryable: false, results: [] };
  if (!['production', 'staging'].includes(environment) || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName || '')
    || !Number.isInteger(limit) || limit < 1 || limit > 20 || !Number.isSafeInteger(now) || !Number.isInteger(budgetMs) || budgetMs < 1 || budgetMs > 10000) throw new Error('INVALID_KNOWN_ORDER_MAINTENANCE_REQUEST');
  const query = db.collection('googlePlayOrders').where('environment', '==', environment).where('packageName', '==', packageName)
    .where('refundCheckState', '==', 'active').where('refundCheckAt', '<=', now).orderBy('refundCheckAt', 'asc').limit(limit);
  const page = await query.get(), results = [], started = Date.now();
  for (const doc of page.docs) {
    if (Date.now() - started >= budgetMs) break;
    const order = doc.data();
    if (order.environment !== environment || order.packageName !== packageName || !order.uid || !order.orderId || !order.tokenHash
      || !['paid', 'partially_refunded', 'partial_review'].includes(order.state)) throw new Error('KNOWN_ORDER_ISOLATION_MISMATCH');
    const ref = googlePlayOrderRef(db, environment, packageName, order.orderId);
    if (ref.id !== doc.id) throw new Error('GOOGLE_PLAY_ORDER_MISMATCH');
    const leaseId = crypto.randomUUID();
    const claimed = await db.runTransaction(async tx => {
      const [snap, deletion] = await Promise.all([tx.get(ref), tx.get(db.collection('accountDeletions').doc(order.uid))]);
      const data = snap.data();
      if (deletion.exists || data?.accountDeleted || data?.refundCheckState !== 'active' || Number(data.refundCheckAt) > now || Number(data.refundCheckLeaseUntil || 0) > now) return false;
      assertGooglePlayOrder(data, { uid: order.uid, environment, packageName, productId: order.productId, orderId: order.orderId });
      tx.set(ref, { refundCheckLeaseId: leaseId, refundCheckLeaseUntil: now + 60000 }, { merge: true }); return true;
    });
    if (!claimed) continue;
    const controller = new AbortController(); let timer; let error = null; let result = null;
    const guard = async tx => {
      const snap = await tx.get(ref), data = snap.data();
      if (controller.signal.aborted || data?.refundCheckLeaseId !== leaseId || Number(data.refundCheckLeaseUntil) <= now + Date.now() - started) throw new Error('GOOGLE_PLAY_LEASE_LOST');
    };
    try {
      const run = async () => {
        const token = await db.collection('users').doc(order.uid).collection(environment === 'staging' ? 'stagingBilling' : 'billing').doc('subscription').get();
        // Consumable retries may no longer retain raw tokens; use the token
        // returned by the authoritative Orders resource, only after hash match.
        const raw = await playApi.getOrder(packageName, order.orderId, { signal: controller.signal });
        if (typeof raw.purchaseToken !== 'string' || purchaseTokenHash(raw.purchaseToken) !== order.tokenHash) throw new Error('GOOGLE_PLAY_TOKEN_MISMATCH');
        if (order.productId === GOOGLE_PLAY_SKUS.subscription && token.exists && token.data().tokenHash === order.tokenHash
          && token.data().purchaseToken && token.data().purchaseToken !== raw.purchaseToken) throw new Error('GOOGLE_PLAY_TOKEN_MISMATCH');
        const evidence = googlePlayOrderRefundDetails(raw, { orderId: order.orderId, purchaseToken: raw.purchaseToken, productId: order.productId });
        if (evidence.numerator === '0') return { state: 'unchanged', revokedCredits: 0 };
        return reconcileGooglePlayVoidedPurchase({ db, packageName, environment, uid: order.uid, now, transactionGuard: guard,
          confirmedEvidence: evidence, classified: { kind: 'voided', purchaseToken: raw.purchaseToken, orderId: order.orderId,
            productType: order.productId === GOOGLE_PLAY_SKUS.subscription ? 1 : 2, refundType: evidence.full ? 1 : 2 } });
      };
      result = await Promise.race([run(), new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error('GOOGLE_PLAY_PROVIDER_TIMEOUT')); }, Math.max(1, budgetMs - (Date.now() - started))); })]);
    } catch (failure) { error = failure; } finally { clearTimeout(timer); controller.abort(); }
    await db.runTransaction(async tx => {
      const snap = await tx.get(ref); if (snap.data()?.refundCheckLeaseId !== leaseId) return;
      tx.set(ref, { refundCheckLeaseId: null, refundCheckLeaseUntil: 0, refundCheckAt: now + (error ? 60000 : 86400000),
        refundCheckState: snap.data().state === 'revoked' || snap.data().accountDeleted ? 'complete' : 'active', updatedAt: now }, { merge: true });
    });
    results.push(error ? { state: 'retry_required', error: 'KNOWN_ORDER_PROVIDER_FAILED' } : result);
  }
  return { disabled: false, scanned: page.docs.length, reconciled: results.filter(r => ['revoked', 'partially_refunded'].includes(r.state)).length,
    retryable: results.some(r => !!r.error) || results.length < page.docs.length, results };
}
