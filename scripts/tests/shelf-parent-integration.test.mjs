import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createRequire } from 'node:module';
import { recoverGooglePlayBilling } from '../../services/billing-recovery.js';
import { configureFirestoreClient, FIRESTORE_CLIENT_SETTINGS } from '../../services/firestore-client.js';
import { collectPendingJobSnapshot } from '../../infra/shelf/queue-observer.mjs';
import { runInternalRecovery } from '../../services/internal-operations.js';

const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('combined billing executor no-ops before DB/provider access with both server gates disabled', async () => {
  const result = await recoverGooglePlayBilling({ environment: 'production', shard: 3,
    db: { collection() { assert.fail('disabled executor touched DB'); } },
    playApi: new Proxy({}, { get() { assert.fail('disabled executor touched provider'); } }) });
  assert.equal(result.disabled, true); assert.equal(result.retryable, false);
});

test('combined billing executors start together, share one budget and independently enforce RTDN flag', async () => {
  let active = 0, peak = 0; const options = [];
  const executor = async input => { options.push(input); peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 10)); active--; return { disabled: !input.enabled, results: [] }; };
  await recoverGooglePlayBilling({ environment: 'staging', shard: 2, enabled: true, rtdnEnabled: false,
    budgetMs: 100, providerRecovery: executor, rtdnRecovery: executor });
  assert.equal(peak, 2); assert.equal(active, 0); assert.equal(options[0].enabled, true);
  assert.equal(options[1].enabled, false); assert.ok(options.every(item => item.budgetMs <= 100));
});

test('terminal provider reviews produce safe ERROR alerts without infinite scheduler retries', async () => {
  const alerts = [];
  const result = await recoverGooglePlayBilling({ environment: 'production', shard: 4, enabled: true, rtdnEnabled: true,
    emit: item => alerts.push(item),
    providerRecovery: async () => ({ results: [{ state: 'review_required', error: 'HTTP_403', providerActionPending: true }] }),
    rtdnRecovery: async () => ({ results: [{ state: 'complete' }] }) });
  assert.equal(result.retryable, false); assert.equal(result.reviewCount, 1);
  assert.equal(alerts[0].severity, 'ERROR'); assert.equal(alerts[0].event, 'billing.provider_review_required');
  assert.doesNotMatch(JSON.stringify(alerts), /purchaseToken|actionKey|uid|error/);
});

for (const item of [{ state: 'pending' }, { state: 'in_flight' }, { error: 'PROVIDER_UNAVAILABLE' }]) {
  test(`RTDN recovery remains retryable for ${JSON.stringify(item)}`, async () => {
    const result = await runInternalRecovery({ input: { environment: 'production', executor: 'billing-outbox', recoveryShard: 1, limit: 20 },
      environment: 'production', emit() {}, billingRecovery: async () => ({ results: [item] }) });
    assert.equal(result.retryable, true);
  });
}

test('shared Admin client settings apply once and bound RPC and transaction retries', async () => {
  let configured = 0, received; const transactionOptions = [];
  const db = { settings(value) { configured++; received = value; },
    runTransaction: async (fn, options) => { transactionOptions.push(options); return fn({}); } };
  assert.equal(configureFirestoreClient(db), db); assert.equal(configureFirestoreClient(db), db);
  await db.runTransaction(async () => 1); await db.runTransaction(async () => 1, { maxAttempts: 9 });
  assert.equal(configured, 1); assert.deepEqual(transactionOptions.map(item => item.maxAttempts), [3, 3]);
  assert.equal(received.clientConfig.interfaces['google.firestore.v1.Firestore'].retry_params.default.total_timeout_millis, 15000);
  const require = createRequire(import.meta.url);
  const { v1 } = require('@google-cloud/firestore-api');
  const client = new v1.FirestoreClient({ projectId: 'demo-no-network', ...structuredClone(FIRESTORE_CLIENT_SETTINGS) });
  for (const name of ['getDocument', 'commit', 'runQuery', 'batchGetDocuments']) {
    assert.equal(client._defaults[name].timeout, 5000);
    assert.equal(client._defaults[name].retry.backoffSettings.totalTimeoutMillis, 15000);
  }
  await client.close();
});

test('snapshot failure drains started reads before returning and publishes no partial success', async () => {
  let active = 0;
  await assert.rejects(collectPendingJobSnapshot({ environment: 'production', queryOldestPending: async ({ recoveryShard }) => {
    active++;
    try { if (!recoveryShard) throw Error('synthetic read failure');
      await new Promise(resolve => setTimeout(resolve, 10)); return null;
    } finally { active--; }
  } }), /synthetic read failure/);
  assert.equal(active, 0);
});

test('actual generation and critic share the job deadline and polling sends Auth plus App Check', () => {
  const server = read('server.js'), app = read('public/app.js');
  const pipeline = server.slice(server.indexOf('async function runStoryPipeline('), server.indexOf('// Job polling endpoint'));
  assert.equal((pipeline.match(/deadlineAt, providerDeadlineAt: providerDeadline/g) || []).length, 2);
  assert.match(server, /app.get\("\/api\/job\/:jobId", corsMiddleware, requireAppCheck, requireAiAuth/);
  const poll = app.slice(app.indexOf('async function pollJob('), app.indexOf('// When the phone wakes'));
  assert.match(poll, /await buildAuthenticatedJsonHeaders\(\{ requireAuth: true, requiredAppCheck: true \}\)/);
  assert.match(server, /await recordFailedRtdnEvent\(/);
  assert.doesNotMatch(server, /collection\("rtdnFailedEvents"\)\.doc\(parsed/);
});
