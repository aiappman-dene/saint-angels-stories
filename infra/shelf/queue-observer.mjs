import { RECOVERY_SHARDS } from './config.mjs';

// Durable pending-job age, NOT Cloud Tasks task age. The callback must perform
// an environment+recoveryShard+pending query ordered createdAt ASC, limit(1).
// SDK creation and cloud authorization belong to the authenticated caller.
export async function collectPendingJobSnapshot({ environment, queryOldestPending, now = Date.now(), concurrency = 4 }) {
  if (!['staging', 'production'].includes(environment) || typeof queryOldestPending !== 'function') throw new Error('QUEUE_SNAPSHOT_UNCONFIGURED');
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 8 || !Number.isFinite(now)) throw new Error('QUEUE_SNAPSHOT_INVALID_BOUNDS');
  let next = 0; let oldest = null; let queried = 0;
  let failure;
  await Promise.all(Array.from({ length: concurrency }, async () => {
    while (!failure && next < RECOVERY_SHARDS) {
      const recoveryShard = next++;
      try {
        const result = await queryOldestPending({ environment, recoveryShard, limit: 1 });
        if (result !== null) {
          if (!result || result.environment !== environment || result.recoveryShard !== recoveryShard || result.status !== 'pending' || !Number.isFinite(result.createdAt) || result.createdAt > now || result.createdAt < 0) throw new Error('QUEUE_SNAPSHOT_INVALID_ROW');
          oldest = oldest === null ? result.createdAt : Math.min(oldest, result.createdAt);
        }
        queried++;
      } catch (error) {
        failure ||= error;
      }
    }
  }));
  if (failure) throw failure;
  if (queried !== RECOVERY_SHARDS) throw new Error('QUEUE_SNAPSHOT_INCOMPLETE');
  return Object.freeze({ severity: 'INFO', event: 'queue.snapshot', environment, oldestPendingJobAgeSeconds: oldest === null ? 0 : Math.floor((now - oldest) / 1000), sampledShards: queried, snapshotComplete: true, observedAt: new Date(now).toISOString(), timestamp: new Date(now).toISOString() });
}
export async function publishPendingJobSnapshot(options, emit) {
  if (typeof emit !== 'function') throw new Error('QUEUE_SNAPSHOT_EMITTER_REQUIRED');
  try {
    const snapshot = await collectPendingJobSnapshot(options);
    // No success heartbeat on partial reads, DB/index failure or invalid scope.
    emit(snapshot);
    return snapshot;
  } catch (error) {
    if (['staging', 'production'].includes(options?.environment)) emit({ severity: 'ERROR', event: 'queue.snapshot_failed', environment: options.environment, snapshotComplete: false, timestamp: new Date().toISOString() });
    throw error;
  }
}
