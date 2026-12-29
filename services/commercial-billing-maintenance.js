import crypto from 'node:crypto';
import { reconcileGooglePlayVoidedPurchases } from './billing-recovery.js';

const DAY = 86400000;
const idFor = (environment, packageName) => crypto.createHash('sha256').update(JSON.stringify([environment, packageName])).digest('hex');

/** One private Scheduler execution, one bounded provider page. No timers or
 * credentials are created here. Cursor records contain no customer identities.
 * Financial changes remain idempotent even when a worker loses its cursor lease.
 */
export async function recoverCommercialVoidedPurchases({ db, playApi, environment,
  packageName, enabled = false, rtdnEnabled = false, limit = 100, now = Date.now(),
  reconcile = reconcileGooglePlayVoidedPurchases, emit = record => console.log(JSON.stringify(record)) }) {
  if (enabled !== true || rtdnEnabled !== true) return { disabled: true, retryable: false, scanned: 0 };
  if (!['production', 'staging'].includes(environment) || !/^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName || '')
    || limit !== 100 || !Number.isSafeInteger(now)) throw new Error('INVALID_VOIDED_MAINTENANCE_REQUEST');
  const ref = db.collection('googlePlayVoidedCursors').doc(idFor(environment, packageName));
  const leaseId = crypto.randomUUID();
  const claim = await db.runTransaction(async tx => {
    const snap = await tx.get(ref); const data = snap.data() || {};
    if (snap.exists && (data.environment !== environment || data.packageName !== packageName)) throw new Error('VOIDED_CURSOR_ISOLATION_MISMATCH');
    if (Number(data.leaseUntil || 0) > now || Number(data.nextAttemptAt || 0) > now) return null;
    const startTimeMillis = data.startTimeMillis ?? now - 29 * DAY;
    const endTimeMillis = data.endTimeMillis ?? now;
    // The provider exposes only its last thirty days. Never silently discard
    // an unfinished expired page or claim that older financial history passed.
    if (!Number.isSafeInteger(startTimeMillis) || !Number.isSafeInteger(endTimeMillis)
      || startTimeMillis < now - 30 * DAY || endTimeMillis > now || startTimeMillis >= endTimeMillis) throw new Error('VOIDED_CURSOR_WINDOW_EXPIRED');
    const cursor = data.cursor || null;
    tx.set(ref, { environment, packageName, startTimeMillis, endTimeMillis, cursor,
      leaseId, leaseUntil: now + 90000, state: 'in_flight', updatedAt: now }, { merge: true });
    return { startTimeMillis, endTimeMillis, cursor };
  });
  if (!claim) return { disabled: false, retryable: false, busy: true, scanned: 0 };
  let result; let failure = null;
  try {
    result = await reconcile({ db, playApi, environment, packageName, limit,
      now, enabled: true, budgetMs: 25000, ...claim });
  } catch (error) { failure = error; }
  const retryable = !!failure || result?.repeatPage === true || result?.results?.some(item => !!item.error) === true;
  const saved = await db.runTransaction(async tx => {
    const snap = await tx.get(ref); const data = snap.data();
    if (!snap.exists || data.leaseId !== leaseId || data.environment !== environment || data.packageName !== packageName) return false;
    let next = claim;
    if (!retryable) {
      if (result.nextCursor) next = { ...claim, cursor: result.nextCursor };
      else next = { startTimeMillis: Math.max(now - 29 * DAY, claim.endTimeMillis - DAY), endTimeMillis: now, cursor: null };
    }
    // A completed window overlaps one day for delayed API visibility, with
    // no future timestamps sent to the provider.
    tx.set(ref, { ...next, leaseId: null, leaseUntil: 0,
      nextAttemptAt: retryable ? now + 60000 : 0, state: retryable ? 'retry_required' : 'pending',
      scanned: Number(result?.scanned || 0), updatedAt: now }, { merge: true });
    return true;
  });
  const reviewCount = result?.results?.filter(item => item.state === 'review_required').length || 0;
  const record = { event: 'billing.voided_reconciliation', severity: retryable || !saved || reviewCount > 0 ? 'ERROR' : 'INFO',
    environment, retryable: retryable || !saved, scanned: Number(result?.scanned || 0),
    reconciled: Number(result?.reconciled || 0), reviewCount,
    timestamp: new Date(now).toISOString() };
  emit(record);
  if (failure) throw new Error('VOIDED_MAINTENANCE_RETRY_REQUIRED');
  return { disabled: false, retryable: retryable || !saved, scanned: record.scanned,
    reconciled: record.reconciled, reviewCount: record.reviewCount, cursorSaved: saved };
}
