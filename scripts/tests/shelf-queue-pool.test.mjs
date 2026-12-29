import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { storyQueueIds, storyQueueFor } from '../../services/queue-routing.js';
import { createStoryTaskEnqueuer } from '../../services/story-queue.js';
import { validateStoryTaskInput } from '../../services/story-task-contract.js';
import { assertSafeJson, assertDocumentId, assertUid, securityAlertRecord } from '../../services/security-contracts.js';
import { validateConfig, gcloudPlan, serviceEnvironment } from '../../infra/shelf/config.mjs';
import { upsertQueue } from '../../infra/shelf/apply.mjs';
import { monitoringResources } from '../../infra/shelf/monitoring.mjs';
const template = () => JSON.parse(fs.readFileSync(new URL('../../infra/shelf/environments.json', import.meta.url)));
const input = n => ({ projectId: 'demo-capacity', workerUrl: 'https://worker.local.test', serviceAccountEmail: 'tasks@demo-capacity.iam.gserviceaccount.com',
  uid: `owner-${n}`, jobId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, idempotencyKey: `local-pool-key-${String(n).padStart(8, '0')}` });

test('queue pool is bounded, environment-isolated and backward-compatible at one shard', () => {
  assert.deepEqual(storyQueueIds('production'), ['story-generation-production']);
  for (const n of [0, 65, 1.5, '2', NaN]) assert.throws(() => storyQueueIds('production', n), /POOL_INVALID/);
  assert.throws(() => storyQueueIds('development', 1), /POOL_INVALID/);
  assert.equal(storyQueueIds('staging', 64).length, 64);
  assert.equal(storyQueueIds('production', 64).at(-1), 'story-generation-production-63');
  assert.throws(() => storyQueueFor({ environment: 'production', uid: 'owner' }), /IDENTITY_INVALID/);
});

test('4096 jobs deterministically cover all 64 queue shards and retries retain their selected queue', () => {
  const counts = new Map(storyQueueIds('production', 64).map(id => [id, 0]));
  for (let n = 1; n <= 4096; n++) {
    const args = { ...input(n), environment: 'production', shardCount: 64 };
    const selected = storyQueueFor(args);
    assert.ok(counts.has(selected)); counts.set(selected, counts.get(selected) + 1);
    assert.equal(storyQueueFor({ ...args, dispatchAttempt: 32 }), selected);
    assert.match(storyQueueFor({ ...args, environment: 'staging' }), /^story-generation-staging-/);
  }
  assert.ok([...counts.values()].every(count => count > 0));
});

test('actual enqueuer routes task parent/name/body together; request cannot select another environment', async () => {
  const calls = [];
  const q = createStoryTaskEnqueuer({ enabled: () => true,
    queueConfig: { environment: 'production', queueId: 'story-generation-production', location: 'europe-west2', shardCount: 64 },
    client: { queuePath: (p, l, q) => `projects/${p}/locations/${l}/queues/${q}`,
      createTask: async request => { calls.push(request); return [{ name: request.task.name }]; } } });
  const shards = new Set();
  for (let n = 1; n <= 1024; n += 64) {
    await Promise.all(Array.from({ length: 64 }, (_, i) => q.enqueue({ ...input(n + i), environment: 'staging', shardCount: 1 })));
  }
  for (const request of calls) {
    const body = JSON.parse(Buffer.from(request.task.httpRequest.body, 'base64'));
    const expected = storyQueueFor({ ...body, environment: 'production', shardCount: 64 });
    assert.equal(body.queue, expected); shards.add(expected);
    assert.ok(request.parent.endsWith(`/queues/${expected}`));
    assert.ok(request.task.name.startsWith(`${request.parent}/tasks/`));
  }
  assert.equal(calls.length, 1024); assert.equal(shards.size, 64);
  assert.deepEqual(q.getStats(), { active: 0, pending: 0, inFlight: 0 });
});

test('IaC removes 25/s and 100-instance code ceilings, but enforces aggregate slots and keeps default costs bounded', () => {
  const config = template(), c = config.environments.production;
  assert.equal(c.workerBounds.maxInstances, 3); assert.equal(c.queueShardCount, 1);
  c.workerBounds.maxInstances = 10000; c.queueShardCount = 64;
  c.queueBounds.maxDispatchesPerSecond = 500; c.queueBounds.maxConcurrentDispatches = 400;
  assert.doesNotThrow(() => validateConfig(config, { complete: false }));
  assert.equal(serviceEnvironment(config, 'production', 'api').STORY_QUEUE_SHARD_COUNT, '64');
  assert.equal(serviceEnvironment(config, 'production', 'worker').STORY_QUEUE_SHARD_COUNT, '64');
  for (const [field, value] of [['maxDispatchesPerSecond', 501], ['maxConcurrentDispatches', 5001]]) {
    const copy = structuredClone(config); copy.environments.production.queueBounds[field] = value;
    assert.throws(() => validateConfig(copy, { complete: false }));
  }
  c.workerBounds.maxInstances = 100;
  assert.throws(() => validateConfig(config, { complete: false }), /total queue concurrency/);
});

test('future provisioning, enqueue IAM and depth alerts cover every configured queue without cloud access', async () => {
  const config = template(), c = config.environments.production; c.queueShardCount = 4;
  const calls = [];
  const cloud = { request: async (method, url, body) => {
    calls.push({ method, url, body });
    if (method === 'GET') throw Object.assign(Error('local not found'), { status: 404 });
    return body;
  } };
  await upsertQueue(cloud, config, 'production');
  assert.equal(calls.filter(c => c.method === 'POST').length, 4);
  const commands = gcloudPlan(config, 'production', '/tmp/local-plan');
  const enqueuers = commands.filter(args => args.includes('--role=roles/cloudtasks.enqueuer'));
  assert.equal(enqueuers.length, 4);
  const depth = monitoringResources(config, 'production').policies.find(p => p.userLabels.policy_id === 'queue-depth').conditions[0].conditionThreshold;
  for (const id of storyQueueIds('production', 4)) {
    assert.ok(calls.some(call => call.body?.name.endsWith(`/queues/${id}`)));
    assert.ok(enqueuers.some(args => args.includes(id)));
    assert.ok(depth.filter.includes(`resource.labels.queue_id="${id}"`));
  }
  assert.equal(depth.aggregations[0].crossSeriesReducer, 'REDUCE_SUM');
});

test('actual private worker accepts only the configured environment queue pool before durable ownership checks', async () => {
  const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
  const start = source.indexOf('app.post("/internal/story-worker",');
  const end = source.indexOf('\n});', start) + 4;
  let handler, reads = 0;
  const valid = input(1);
  const context = vm.createContext({ process: { env: { SERVICE_ROLE: 'worker', STORY_QUEUE_SHARD_COUNT: '4' } },
    RUNTIME_ENVIRONMENT: 'production', JOBS_COLLECTION: 'jobs', assertSafeJson, assertDocumentId, assertUid,
    validateStoryTaskInput, securityAlertRecord, storyQueueIds, verifyInternalOidcRequest: async () => {},
    express: { json: () => () => {} }, app: { post: (_route, _json, fn) => { handler = fn; } }, console: { log() {} },
    getFirestoreDb: () => ({ collection: () => ({ doc: () => ({ get: async () => { reads++; return { exists: true, data: () => ({ uid: valid.uid, idempotencyKey: valid.idempotencyKey, environment: 'production' }) }; } }) }) }),
    processFirestoreJob: async () => true, logEvent() {} });
  vm.runInContext(source.slice(start, end), context);
  const response = () => ({ code: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, end() { return this; } });
  for (const queue of ['story-generation-staging-00', 'story-generation-production-04', 'story-generation-production', 'other']) {
    const res = response(); await handler({ body: { type: 'saint-angels-story-generation', version: 1,
      uid: valid.uid, jobId: valid.jobId, idempotencyKey: valid.idempotencyKey, queue } }, res);
    assert.equal(res.code, 400);
  }
  assert.equal(reads, 0);
  const res = response(); await handler({ body: { type: 'saint-angels-story-generation', version: 1,
    uid: valid.uid, jobId: valid.jobId, idempotencyKey: valid.idempotencyKey, queue: 'story-generation-production-03' } }, res);
  assert.equal(res.code, 204); assert.equal(reads, 1);
});
