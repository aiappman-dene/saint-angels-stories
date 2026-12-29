import { assertSafeJson } from './security-contracts.js';
import { publishPendingJobSnapshot } from '../infra/shelf/queue-observer.mjs';

/** Caller MUST authenticate the Scheduler OIDC token before invoking. No timers,
 * credentials or provider clients are created here; all work is awaited. */
export async function runInternalRecovery({ input, db, environment, storyRecovery,
  billingRecovery, voidedRecovery, emit = record => console.log(JSON.stringify(record)) }) {
  assertSafeJson(input, { maxBytes: 2048 });
  const allowed = ['environment', 'executor', 'recoveryShard', 'limit'];
  if (Object.keys(input).some(key => !allowed.includes(key)) || input.environment !== environment
    || !['story-recovery', 'billing-outbox', 'queue-snapshot', 'billing-voided'].includes(input.executor)
    || input.limit !== (input.executor === 'billing-voided' ? 100 : 20)) throw Object.assign(new Error('INVALID_RECOVERY_REQUEST'), { status: 400 });
  if (input.executor === 'billing-voided') {
    if (Object.hasOwn(input, 'recoveryShard') || typeof voidedRecovery !== 'function') throw Object.assign(new Error('INVALID_RECOVERY_REQUEST'), { status: 400 });
    const result = await voidedRecovery({ db, environment, limit: 100 });
    return { retryable: result.retryable === true, result };
  }
  if (input.executor === 'queue-snapshot') {
    if (Object.hasOwn(input, 'recoveryShard')) throw Object.assign(new Error('INVALID_RECOVERY_REQUEST'), { status: 400 });
    const snapshot = await publishPendingJobSnapshot({ environment,
      queryOldestPending: async ({ environment: env, recoveryShard }) => {
        const result = await db.collection('jobs').where('environment', '==', env)
          .where('recoveryShard', '==', recoveryShard).where('status', '==', 'pending')
          .orderBy('createdAt', 'asc').limit(1).get();
        return result.empty ? null : result.docs[0].data();
      } }, emit);
    return { retryable: false, snapshot };
  }
  if (!Number.isInteger(input.recoveryShard) || input.recoveryShard < 0 || input.recoveryShard > 63) {
    throw Object.assign(new Error('INVALID_RECOVERY_REQUEST'), { status: 400 });
  }
  const result = input.executor === 'story-recovery'
    ? await storyRecovery.run({ shards: [input.recoveryShard], deadlineAt: Date.now() + 90000 })
    : await billingRecovery({ db, environment, shard: input.recoveryShard, limit: 20 });
  const retryable = result.retryable === true || Number(result.deferred || 0) > 0
    || result.results?.some(item => !['complete', 'canceled', 'review_required'].includes(item.state)
      && (item.providerActionPending === true || ['pending', 'in_flight'].includes(item.state) || !!item.error)) === true;
  emit({ event: input.executor === 'story-recovery' ? 'recovery.story' : 'recovery.billing',
    severity: retryable ? 'ERROR' : 'INFO', environment, recoveryShard: input.recoveryShard,
    retryable, disabled: result.disabled === true, timestamp: new Date().toISOString() });
  return { retryable, result };
}
