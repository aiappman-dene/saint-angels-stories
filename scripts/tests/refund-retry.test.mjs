import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

// Never import server.js: evaluating just this declaration avoids startup, SDKs,
// credentials and listeners while exercising the exact production implementation.
const server = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const start = server.search(/^async function failJob\(/m);
assert.ok(start >= 0, 'Production async failJob declaration must exist');
const end = server.indexOf('\n}', start);
assert.ok(end > start, 'Production failJob must have a complete top-level body');
const source = server.slice(start, end + 2);
const jobId = 'refund-retry-job';
const initialTime = Date.parse('2026-12-29T00:00:00Z');
const clone = value => structuredClone(value);

function fixture({ job = {}, missing = false, deleting = false } = {}) {
  let now = initialTime;
  const original = { uid: 'refund-owner', environment: 'production', status: 'running',
    workerId: 'worker-owner', leaseUntil: now + 60000, refundLeaseUntil: now + 60000,
    consumed: 'starter', payload: { retained: true }, ...job };
  const documents = new Map();
  if (!missing) documents.set(`jobs/${jobId}`, clone(original));
  if (deleting) documents.set(`accountDeletions/${original.uid}`, { requestedAt: now });
  const reads = []; const writes = []; let transactions = 0;
  const db = {
    collection: collection => ({ doc: id => ({ path: `${collection}/${id}` }) }),
    async runTransaction(callback) {
      transactions++;
      const pending = [];
      const result = await callback({
        async get(ref) {
          assert.equal(pending.length, 0, 'All Firestore reads must precede writes');
          reads.push(ref.path);
          const row = documents.get(ref.path);
          return { exists: row !== undefined, data: () => clone(row) };
        },
        update(ref, update) {
          assert.ok(documents.has(ref.path), 'Cannot update a missing job');
          pending.push({ path: ref.path, update: clone(update) });
        },
      });
      // Commit only if the real transaction callback resolved. Rejections cannot
      // leave partial state, just as a Firestore transaction must behave.
      for (const write of pending) {
        documents.set(write.path, { ...documents.get(write.path), ...write.update });
        writes.push(write);
      }
      return result;
    },
  };
  const jobStore = new Map(missing ? [] : [[jobId, clone(original)]]);
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({ Date: Clock, JOBS_COLLECTION: 'jobs', RUNTIME_ENVIRONMENT: 'production', jobStore });
  vm.runInContext(source, context, { filename: 'actual-server-failJob.js', timeout: 1000 });
  return {
    db, reads, writes, documents, jobStore, original,
    fail: (database, options, message = 'story_failed') => context.failJob(jobId, message, database, options),
    current: database => database ? documents.get(`jobs/${jobId}`) : jobStore.get(jobId),
    advance: milliseconds => { now += milliseconds; },
    get now() { return now; },
    get transactions() { return transactions; },
  };
}

for (const branch of ['transactional', 'in-memory']) {
  test(`actual failJob ${branch}: unsuccessful refund stays pending without refundedAt, then confirmed retry completes`, async () => {
    const f = fixture(); const db = branch === 'transactional' ? f.db : null;
    await f.fail(db, { refunded: false });
    let job = f.current(db);
    assert.equal(job.status, 'refundPending');
    assert.equal(Object.hasOwn(job, 'refundedAt'), false);
    assert.equal(job.refundAttemptAt, f.now);
    assert.equal(job.completedAt, f.now);
    assert.equal(job.error, 'story_failed');
    assert.equal(job.leaseUntil, null);
    assert.equal(job.refundLeaseUntil, null);
    assert.equal(job.consumed, f.original.consumed);
    assert.deepEqual(job.payload, f.original.payload);
    f.advance(1000);
    await f.fail(db, { refunded: false });
    job = f.current(db);
    assert.equal(job.status, 'refundPending');
    assert.equal(Object.hasOwn(job, 'refundedAt'), false);
    assert.equal(job.refundAttemptAt, f.now);
    f.advance(1000);
    await f.fail(db, { refunded: true });
    job = f.current(db);
    assert.equal(job.status, 'failed');
    assert.equal(job.refundedAt, f.now);
    assert.equal(job.completedAt, f.now);
    assert.equal(job.refundAttemptAt, initialTime + 1000);
    assert.equal(job.leaseUntil, null);
    assert.equal(job.refundLeaseUntil, null);
    assert.equal(f.transactions, db ? 3 : 0);
    assert.equal(f.writes.length, db ? 3 : 0);
    if (db) assert.deepEqual(f.reads, Array.from({ length: 3 }, () => [`jobs/${jobId}`, 'accountDeletions/refund-owner']).flat());
  });

  test(`actual failJob ${branch}: default refunded=false is pending and a direct confirmed refund writes refundedAt only`, async () => {
    const pending = fixture(); const db = branch === 'transactional' ? pending.db : null;
    await pending.fail(db, undefined, '');
    assert.equal(pending.current(db).status, 'refundPending');
    assert.equal(pending.current(db).error, null);
    assert.equal(Object.hasOwn(pending.current(db), 'refundedAt'), false);
    const complete = fixture(); const completeDb = branch === 'transactional' ? complete.db : null;
    await complete.fail(completeDb, { refunded: true, expectedWorkerId: 'worker-owner' });
    assert.equal(complete.current(completeDb).status, 'failed');
    assert.equal(complete.current(completeDb).refundedAt, complete.now);
    assert.equal(Object.hasOwn(complete.current(completeDb), 'refundAttemptAt'), false);
  });

  test(`actual failJob ${branch}: a missing job is never recreated`, async () => {
    const f = fixture({ missing: true }); const db = branch === 'transactional' ? f.db : null;
    await f.fail(db, { refunded: true });
    assert.equal(f.current(db), undefined);
    assert.equal(f.writes.length, 0);
    assert.equal(f.jobStore.size, 0);
    if (db) assert.deepEqual(f.reads, [`jobs/${jobId}`]);
  });
}

const fences = [
  { name: 'done status', job: { status: 'done' }, error: 'JOB_FINALIZATION_PENDING' },
  { name: 'accepted result checkpoint', job: { acceptedResult: { story: 'accepted prose' } }, error: 'JOB_FINALIZATION_PENDING' },
  { name: 'accepted checkpoint awaiting finalization', job: { status: 'refundPending', acceptedResult: { story: 'accepted prose' } }, error: 'JOB_FINALIZATION_PENDING' },
  { name: 'foreign environment', job: { environment: 'staging' }, error: 'JOB_ENVIRONMENT_MISMATCH' },
  { name: 'different worker owner', job: { workerId: 'new-owner' }, expectedWorkerId: 'worker-owner', error: 'JOB_LEASE_LOST' },
  { name: 'expired worker lease', job: { leaseUntil: initialTime - 1 }, expectedWorkerId: 'worker-owner', error: 'JOB_LEASE_LOST' },
  { name: 'lease expiry at the exact boundary', job: { leaseUntil: initialTime }, expectedWorkerId: 'worker-owner', error: 'JOB_LEASE_LOST' },
  { name: 'missing worker lease', job: { leaseUntil: null }, expectedWorkerId: 'worker-owner', error: 'JOB_LEASE_LOST' },
  { name: 'non-running job', job: { status: 'refundPending' }, expectedWorkerId: 'worker-owner', error: 'JOB_LEASE_LOST' },
];
for (const fence of fences) {
  test(`actual failJob transaction fences ${fence.name} before either refund outcome can change state`, async () => {
    for (const refunded of [false, true]) {
      const f = fixture({ job: fence.job }); const before = clone(f.current(f.db));
      await assert.rejects(f.fail(f.db, { refunded, expectedWorkerId: fence.expectedWorkerId }), { message: fence.error });
      assert.deepEqual(f.current(f.db), before);
      assert.equal(f.transactions, 1);
      assert.equal(f.writes.length, 0);
    }
  });
}

test('actual failJob transaction: deletion tombstone prevents resurrection or refund completion', async () => {
  for (const refunded of [false, true]) {
    const f = fixture({ deleting: true }); const before = clone(f.current(f.db));
    await f.fail(f.db, { refunded, expectedWorkerId: 'worker-owner' });
    assert.deepEqual(f.current(f.db), before);
    assert.equal(f.writes.length, 0);
    assert.deepEqual(f.reads, [`jobs/${jobId}`, 'accountDeletions/refund-owner']);
  }
});

test('actual failJob transaction accepts the current live worker and legacy production environment', async () => {
  for (const refunded of [false, true]) {
    const f = fixture({ job: { environment: undefined, leaseUntil: initialTime + 1 } });
    await f.fail(f.db, { refunded, expectedWorkerId: 'worker-owner' });
    assert.equal(f.current(f.db).status, refunded ? 'failed' : 'refundPending');
    assert.equal(Object.hasOwn(f.current(f.db), 'refundedAt'), refunded);
    assert.equal(f.writes.length, 1);
  }
});

test('actual failJob transaction propagates database failure without recording a refund outcome', async () => {
  const f = fixture(); const before = clone(f.current(f.db));
  const failingDb = { ...f.db, runTransaction: async () => { throw new Error('transient Firestore failure'); } };
  await assert.rejects(f.fail(failingDb, { refunded: true }), /transient Firestore failure/);
  assert.deepEqual(f.current(f.db), before);
  assert.equal(f.writes.length, 0);
});

for (const branch of ['transactional', 'in-memory']) {
  test(`actual failJob ${branch}: suppressed revoked credit is terminal without a false refund claim`, async () => {
    const f = fixture(); const db = branch === 'transactional' ? f.db : null;
    await f.fail(db, { refunded: true, refundDisposition: 'suppressed' });
    const job = f.current(db);
    assert.equal(job.status, 'failed');
    assert.equal(job.refundDisposition, 'suppressed');
    assert.equal(job.creditRestored, false);
    assert.equal(job.disposedAt, f.now);
    assert.equal(job.refundedAt, null);
    assert.equal(Object.hasOwn(job, 'refundAttemptAt'), false);
  });
  test(`actual failJob ${branch}: no-debit failure is terminal and does not claim refunded credit`, async () => {
    const f = fixture({ job: { consumed: null } }); const db = branch === 'transactional' ? f.db : null;
    await f.fail(db, { refundDisposition: 'no_debit' });
    assert.equal(f.current(db).status, 'failed');
    assert.equal(f.current(db).creditRestored, false);
    assert.equal(f.current(db).refundedAt, null);
  });
}

test('actual queue and worker failures propagate the private refund disposition', () => {
  assert.match(server, /failJob\(jobId, "queue_unavailable", db, \{ refunded, refundDisposition \}\)/);
  assert.match(server, /refundDisposition: data\.consumed \? refundDisposition : "no_debit"/);
  assert.match(server, /refundDisposition: consumed \? refundDisposition : "no_debit"/);
});
