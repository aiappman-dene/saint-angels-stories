import { createHash } from 'node:crypto';

/** Configuration bounds are not Google quota or throughput guarantees. Keep the
 * pool stable while tasks are outstanding; expanding it requires a drain/migrate
 * plan and fresh measured-capacity/provider approval in the future cutover. */
export function storyQueueIds(environment, shardCount = 1) {
  if (!['staging', 'production'].includes(environment) || !Number.isInteger(shardCount)
    || shardCount < 1 || shardCount > 64) throw Error('STORY_QUEUE_POOL_INVALID');
  const prefix = `story-generation-${environment}`;
  return Object.freeze(shardCount === 1 ? [prefix]
    : Array.from({ length: shardCount }, (_, index) => `${prefix}-${String(index).padStart(2, '0')}`));
}

export function storyQueueFor({ environment, shardCount = 1, uid, jobId, idempotencyKey }) {
  const queues = storyQueueIds(environment, shardCount);
  if (![uid, jobId, idempotencyKey].every(value => typeof value === 'string' && value.length > 0)) throw Error('STORY_QUEUE_IDENTITY_INVALID');
  const hash = createHash('sha256').update(JSON.stringify([environment, uid, jobId, idempotencyKey])).digest();
  return queues[hash.readUInt32BE(0) % queues.length];
}
