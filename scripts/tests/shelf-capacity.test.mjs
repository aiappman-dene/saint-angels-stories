import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { setImmediate as tick } from "node:timers/promises";
import { protos } from "@google-cloud/tasks";
import { createStoryTaskEnqueuer, StoryEnqueueError } from "../../services/story-queue.js";
import { SHARD_COUNT, recoveryShardFor, queryRecoveryCandidates, queryRecentJobs } from "../../services/job-shards.js";
import { recoveryShardFor as executorShardFor } from "../../services/story-recovery.js";
import { billingRecoveryShard } from "../../services/google-play-billing.js";
import { queueGuard, acquireGenerationSlot, getActiveGenerations, getActiveRequests } from "../../middleware/queue-guard.js";
import { RUNTIME_LIMITS } from "../../config/runtime-limits.js";

// All Cloud Tasks calls below are injected in-memory RPC doubles. This file
// never creates a CloudTasksClient, fetches credentials, or opens a socket.
const input = (overrides = {}) => ({ projectId: "demo-capacity", workerUrl: "https://worker.example.test", serviceAccountEmail: "worker@demo-capacity.iam.gserviceaccount.com", jobId: "11111111-1111-4111-8111-111111111111", uid: "owner-1", idempotencyKey: "offline-capacity-0001", ...overrides });
const queueConfig = { environment: "production", location: "europe-west2", queueId: "story-generation-production", deadLetterQueueId: "story-generation-production-dlq" };
const coded = (code, message = String(code)) => Object.assign(new Error(message), { code });
function setup(handler = async ({ task }) => [{ name: task.name }], options = {}) {
  const calls = []; let factories = 0;
  const client = { queuePath: (project, location, queue) => `projects/${project}/locations/${location}/queues/${queue}`,
    createTask: async (request, rpc) => { calls.push({ request, rpc }); return handler(request, rpc, calls.length); } };
  const enqueuer = createStoryTaskEnqueuer({ clientFactory: () => { factories++; return client; }, enabled: () => true, queueConfig, wait: async () => {}, ...options });
  return { ...enqueuer, calls, factories: () => factories };
}

test("768 parallel duplicate requests await ONE accepted deterministic task using one pooled client", async () => {
  let accept;
  const gate = new Promise(resolve => { accept = resolve; });
  const q = setup(async ({ task }) => { await gate; return [{ name: task.name }]; });
  let settled = 0;
  const pending = Array.from({ length: 768 }, () => q.enqueue(input()).then(result => { settled++; return result; }));
  await tick();
  assert.equal(q.calls.length, 1); assert.equal(q.factories(), 1); assert.equal(settled, 0);
  assert.deepEqual(q.getStats(), { active: 1, pending: 0, inFlight: 1 });
  accept(); const results = await Promise.all(pending);
  assert.equal(new Set(results.map(result => result.name)).size, 1);
  assert.ok(results.every(result => result.payload.jobId === input().jobId && result.payload.uid === "owner-1"));
  assert.deepEqual(q.getStats(), { active: 0, pending: 0, inFlight: 0 });
  await q.enqueue(input({ jobId: randomUUID() })); assert.equal(q.factories(), 1);
});

test("task deadline/OIDC/body survive the installed protobuf and RPC retries are explicitly disabled", async () => {
  const q = setup(); const result = await q.enqueue(input());
  const { request, rpc } = q.calls[0];
  const Type = protos.google.cloud.tasks.v2.Task;
  const wire = Type.toObject(Type.decode(Type.encode(Type.fromObject(request.task)).finish()));
  assert.equal(Number(wire.dispatchDeadline.seconds), 180);
  assert.equal(wire.httpRequest.dispatchDeadline, undefined);
  assert.equal(wire.httpRequest.oidcToken.audience, "https://worker.example.test");
  assert.equal(wire.httpRequest.oidcToken.serviceAccountEmail, input().serviceAccountEmail);
  assert.equal(wire.httpRequest.url, "https://worker.example.test/internal/story-worker");
  assert.deepEqual(JSON.parse(Buffer.from(request.task.httpRequest.body, "base64")), result.payload);
  assert.equal(rpc.retry, null); assert.ok(rpc.timeout > 0 && rpc.timeout <= 3000);
  assert.equal(request.parent, result.name.split("/tasks/")[0]);
});

test("deterministic identity isolates job, owner, environment and explicit bounded recovery dispatchAttempt", async () => {
  const q = setup(); const baseline = (await q.enqueue(input())).name;
  assert.equal((await setup().enqueue(input())).name, baseline);
  const names = await Promise.all([input({ jobId: randomUUID() }), input({ uid: "owner-2" }), input({ dispatchAttempt: 1 }), input({ dispatchAttempt: 32 })].map(value => q.enqueue(value)));
  assert.equal(new Set([baseline, ...names.map(value => value.name)]).size, 5);
  const staging = setup(undefined, { queueConfig: { ...queueConfig, environment: "staging", queueId: "story-generation-staging" } });
  assert.notEqual((await staging.enqueue(input())).name, baseline);
  for (const dispatchAttempt of [-1, 33, 0.5, "1", null]) {
    await assert.rejects(q.enqueue(input({ dispatchAttempt })), error => error.code === "STORY_DISPATCH_ATTEMPT_INVALID" && !error.uncertain);
  }
});

test("transient acceptance uncertainty retries the same name and ALREADY_EXISTS is confirmed success", async () => {
  const delays = [];
  const q = setup(async (_, __, number) => { throw coded(number === 1 ? 4 : 6); }, { wait: async ms => { delays.push(ms); }, random: () => 0 });
  const result = await q.enqueue(input());
  assert.equal(result.duplicate, true); assert.equal(q.calls.length, 2);
  assert.equal(q.calls[0].request.task.name, q.calls[1].request.task.name);
  assert.deepEqual(delays, [50]); assert.deepEqual(q.getStats(), { active: 0, pending: 0, inFlight: 0 });
});

test("all ALREADY_EXISTS codes work but matching error message alone is NOT success", async () => {
  const q = setup(async () => { throw coded("ALREADY_EXISTS"); });
  assert.equal((await q.enqueue(input())).duplicate, true);
  const forged = setup(async () => { throw coded(7, "already exists"); });
  await assert.rejects(forged.enqueue(input()), error => error.code === "STORY_QUEUE_REJECTED" && !error.uncertain);
  assert.equal(forged.calls.length, 1);
});

test("retry exhaustion is finite and uncertainty survives a later definitive failure", async () => {
  const delays = [];
  const q = setup(async () => { throw coded(14); }, { wait: async ms => { delays.push(ms); }, random: () => 1 });
  await assert.rejects(q.enqueue(input()), error => error instanceof StoryEnqueueError && error.code === "STORY_QUEUE_RETRY_EXHAUSTED" && error.uncertain && error.retryable && /\/tasks\//u.test(error.taskName));
  assert.equal(q.calls.length, 4); assert.deepEqual(delays, [100, 200, 400]);
  assert.equal(new Set(q.calls.map(call => call.request.task.name)).size, 1);
  const changed = setup(async (_, __, n) => { throw coded(n === 1 ? 4 : 7); });
  await assert.rejects(changed.enqueue(input()), error => error.uncertain && error.code === "STORY_QUEUE_REJECTED");
  assert.equal(changed.calls.length, 2);
});

test("definitive pre-dispatch rejection makes one attempt; duplicate failure storms do not leak or cache failure", async () => {
  let rejectRpc; const gate = new Promise((_, reject) => { rejectRpc = reject; });
  const q = setup(() => gate);
  const promises = Array.from({ length: 512 }, () => q.enqueue(input()));
  const settled = Promise.allSettled(promises); await tick(); rejectRpc(coded(7));
  const results = await settled;
  assert.equal(q.calls.length, 1); assert.equal(results.filter(r => r.status === "rejected").length, 512);
  assert.ok(results.every(r => !r.reason.uncertain)); assert.equal(q.getStats().inFlight, 0);
  await assert.rejects(q.enqueue(input())); assert.equal(q.calls.length, 2);
});

test("one total budget bounds RPC retries and backoffs instead of stacking SDK budgets", async () => {
  let now = 0; const delays = [];
  const q = setup(async () => { now += 7000; throw coded(4); }, { clock: () => now, random: () => 0,
    wait: async ms => { delays.push(ms); now += ms; } });
  await assert.rejects(q.enqueue(input()), error => error.uncertain && error.retryable);
  assert.equal(q.calls.length, 3); assert.deepEqual(delays, [50, 100]);
  assert.equal(q.calls[2].rpc.timeout, 850);
});

test("200 distinct enqueues have 16 active +128 waiting maximum; overflow is explicit and definitely not submitted", async () => {
  let accept; const gate = new Promise(resolve => { accept = resolve; }); let active = 0; let maxActive = 0;
  const q = setup(async ({ task }) => { active++; maxActive = Math.max(active, maxActive); await gate; active--; return [{ name: task.name }]; });
  const settled = Promise.allSettled(Array.from({ length: 200 }, () => q.enqueue(input({ jobId: randomUUID() }))));
  await tick(); assert.deepEqual(q.getStats(), { active: 16, pending: 128, inFlight: 144 });
  assert.equal(q.calls.length, 16); accept(); const results = await settled;
  assert.equal(results.filter(r => r.status === "fulfilled").length, 144);
  const rejected = results.filter(r => r.status === "rejected"); assert.equal(rejected.length, 56);
  assert.ok(rejected.every(r => r.reason.code === "STORY_QUEUE_BACKPRESSURE" && !r.reason.uncertain && r.reason.retryable));
  assert.equal(maxActive, 16); assert.equal(q.calls.length, 144);
  assert.deepEqual(q.getStats(), { active: 0, pending: 0, inFlight: 0 });
});

test("expired admission budget makes no late RPC and client initialization failure releases its slot", async () => {
  let now = 0; let accept; const gate = new Promise(resolve => { accept = resolve; });
  const q = setup(async ({ task }) => { await gate; return [{ name: task.name }]; }, { clock: () => now });
  const requests = Array.from({ length: 17 }, () => q.enqueue(input({ jobId: randomUUID() })));
  const settled = Promise.allSettled(requests); await tick(); now = 15001; accept();
  const results = await settled; assert.equal(q.calls.length, 16);
  assert.equal(results[16].status, "rejected"); assert.equal(results[16].reason.uncertain, false);
  assert.deepEqual(q.getStats(), { active: 0, pending: 0, inFlight: 0 });
  const failed = setup(undefined, { clientFactory: () => { throw Error("offline credentials missing"); } });
  await assert.rejects(failed.enqueue(input()), error => error.code === "STORY_QUEUE_CLIENT_UNAVAILABLE" && !error.uncertain);
  assert.deepEqual(failed.getStats(), { active: 0, pending: 0, inFlight: 0 });
});

test("disabled/invalid/foreign staging routing fails before client creation", async () => {
  const disabled = setup(undefined, { enabled: () => false });
  await assert.rejects(disabled.enqueue(input()), /STORY_QUEUE_DISABLED/u); assert.equal(disabled.factories(), 0);
  const q = setup();
  for (const overrides of [{ workerUrl: "http://worker.example.test" }, { workerUrl: "https://user:pass@worker.example.test" }, { workerUrl: "https://worker.example.test/path" }, { workerUrl: "https://worker.example.test?secret=1" }, { serviceAccountEmail: "not-a-service-account" }, { workerUrl: "https://staging.example.test" }, { jobId: "bad-job" }]) {
    await assert.rejects(q.enqueue(input(overrides)));
  }
  assert.equal(q.factories(), 0); assert.equal(q.calls.length, 0);
});

test("explicit runtime/queue environment mismatch fails closed before any credentials or RPC", async () => {
  const previous = process.env.STORY_ENVIRONMENT;
  try {
    process.env.STORY_ENVIRONMENT = "staging";
    const q = setup();
    await assert.rejects(q.enqueue(input()), error => error.code === "STORY_QUEUE_ENVIRONMENT_MISMATCH" && !error.uncertain);
    assert.equal(q.factories(), 0); assert.equal(q.calls.length, 0);
  } finally { if (previous === undefined) delete process.env.STORY_ENVIRONMENT; else process.env.STORY_ENVIRONMENT = previous; }
});

function doc(id, data) { return { id, data: () => data }; }
function fakeDb(records = {}, { failShard = -1, contaminated = false } = {}) {
  const queries = []; let active = 0; let maxActive = 0;
  const db = { collection(collection) {
    const fields = []; let order; let cap;
    const query = {
      where(field, operator, value) { fields.push({ field, operator, value }); return query; },
      orderBy(field, direction) { order = { field, direction }; return query; },
      limit(value) { cap = value; return query; },
      async get() {
        const shard = fields.find(f => f.field === "recoveryShard").value;
        queries.push({ collection, fields, order, limit: cap }); active++; maxActive = Math.max(maxActive, active);
        await tick(); active--;
        if (shard === failShard) throw Error("offline query outage");
        if (contaminated) return { docs: [doc("foreign", { environment: "staging", recoveryShard: shard, createdAt: 1 })] };
        let docs = (records[collection] || []).filter(d => fields.every(({ field, operator, value }) => {
          const actual = d.data()[field]; return operator === "==" ? actual === value : operator === "in" ? value.includes(actual) : operator === "<" ? actual < value : actual <= value;
        }));
        docs = docs.sort((a, b) => (order.direction === "desc" ? -1 : 1) * (a.data()[order.field] - b.data()[order.field]));
        return { docs: docs.slice(0, cap) };
      },
    }; return query;
  } };
  return { db, queries, maxActive: () => maxActive, active: () => active };
}
function recordsPerShard(collection = "jobs", count = 3) {
  const records = []; const counts = Array(SHARD_COUNT).fill(0);
  for (let i = 0; counts.some(n => n < count); i++) {
    const id = `capacity-id-${i}`; const shard = recoveryShardFor(id); if (counts[shard] >= count) continue;
    records.push(doc(id, { environment: "production", recoveryShard: shard, status: collection === "storyCreditIntents" ? "consumed" : "pending", state: "pending", createdAt: i, recoveryAt: i })); counts[shard]++;
  }
  return records;
}

test("64-way shard contract is exact stable SHA-256 first uint32 big-endian and distributes 11110 planned IDs", () => {
  assert.equal(SHARD_COUNT, 64);
  const buckets = Array(64).fill(0);
  for (let i = 0; i < 11110; i++) {
    const id = `planned-job-${i}`; const shard = recoveryShardFor(id);
    assert.equal(shard, createHash("sha256").update(id).digest().readUInt32BE(0) % 64); buckets[shard]++;
  }
  assert.ok(buckets.every(count => count > 100 && count < 250));
  for (const id of ["", " ", " bad", null, 0]) assert.throws(() => recoveryShardFor(id));
});

test("actual recovery and billing shard exports are byte-compatible for jobs/intents/actions", () => {
  for (let i = 0; i < 256; i++) {
    const id = `interoperability-id-${i}`;
    assert.equal(executorShardFor(id), recoveryShardFor(id));
    assert.equal(billingRecoveryShard(id), recoveryShardFor(id));
  }
});

test("bounded recovery queries pin environment + shard BEFORE status/timestamp, return fair capped results", async () => {
  const h = fakeDb({ jobs: recordsPerShard() });
  const result = await queryRecoveryCandidates({ db: h.db, environment: "production", shards: [0, 1, 2, 3, 4, 5, 6, 7], cutoff: 999999, perShardLimit: 2, limit: 10 });
  assert.equal(h.queries.length, 8); assert.equal(h.maxActive(), 4); assert.equal(result.size, 10); assert.equal(result.hasMore, true);
  assert.deepEqual(result.docs.slice(0, 8).map(d => d.data().recoveryShard), [0, 1, 2, 3, 4, 5, 6, 7]);
  for (const query of h.queries) {
    assert.deepEqual(query.fields.map(f => f.field), ["environment", "recoveryShard", "status", "createdAt"]);
    assert.equal(query.fields[0].value, "production"); assert.equal(query.limit, 2); assert.deepEqual(query.order, { field: "createdAt", direction: "asc" });
  }
});

test("intent and billing candidates preserve exact collection/state/due-field contracts", async () => {
  for (const collection of ["storyCreditIntents", "googlePlayProviderActions"]) {
    const h = fakeDb({ [collection]: recordsPerShard(collection) });
    const result = await queryRecoveryCandidates({ db: h.db, collection, environment: "production", shards: [3], cutoff: 999999 });
    assert.equal(result.size, 3); assert.equal(h.queries[0].collection, collection);
    const fields = h.queries[0].fields;
    assert.deepEqual(fields.map(f => f.field), ["environment", "recoveryShard", collection === "storyCreditIntents" ? "status" : "state", collection === "storyCreditIntents" ? "createdAt" : "recoveryAt"]);
    if (collection === "googlePlayProviderActions") assert.equal(fields.at(-1).operator, "<=");
  }
});

test("invalid fan-out and user-supplied collection/state/env are rejected before any query", async () => {
  const h = fakeDb(); const base = { db: h.db, environment: "production", shards: [0], cutoff: 1 };
  for (const bad of [{ shards: Array.from({ length: 9 }, (_, i) => i) }, { shards: [0, 0] }, { shards: [-1] }, { shards: [64] }, { environment: "other" }, { limit: 101 }, { perShardLimit: 101 }, { concurrency: 5 }, { collection: "users" }, { states: ["done"] }, { cutoff: NaN }]) await assert.rejects(queryRecoveryCandidates({ ...base, ...bad }));
  assert.equal(h.queries.length, 0);
});

test("query failures propagate only after all started reads settle; foreign/mis-sharded docs fail closed", async () => {
  const failed = fakeDb({}, { failShard: 0 });
  await assert.rejects(queryRecoveryCandidates({ db: failed.db, environment: "production", shards: [0, 1, 2, 3, 4, 5, 6, 7], cutoff: 1 }), /offline query outage/u);
  assert.equal(failed.active(), 0); assert.ok(failed.queries.length <= 4);
  const foreign = fakeDb({}, { contaminated: true });
  await assert.rejects(queryRecoveryCandidates({ db: foreign.db, environment: "production", shards: [0], cutoff: 1 }), /ISOLATION_MISMATCH/u);
});

test("admin newest-jobs query replaces global sequential index with 64 finite shard reads and exact top N", async () => {
  const records = recordsPerShard("jobs", 4); const h = fakeDb({ jobs: records });
  const result = await queryRecentJobs({ db: h.db, environment: "production", limit: 50 });
  assert.equal(h.queries.length, 64); assert.equal(h.maxActive(), 4); assert.equal(result.size, 50);
  assert.deepEqual(result.docs.map(d => d.id), [...records].sort((a, b) => b.data().createdAt - a.data().createdAt || a.id.localeCompare(b.id)).slice(0, 50).map(d => d.id));
  for (const q of h.queries) { assert.equal(q.limit, 50); assert.deepEqual(q.fields.map(f => f.field), ["environment", "recoveryShard"]); assert.deepEqual(q.order, { field: "createdAt", direction: "desc" }); }
});

test("index manifest preserves sharded recovery timestamps and the bounded private known-order query", () => {
  const indexes = JSON.parse(readFileSync(new URL("../../firestore.indexes.json", import.meta.url)));
  const signatures = indexes.indexes.map(index => `${index.collectionGroup}:${index.fields.map(f => `${f.fieldPath}:${f.order}`).join(",")}`);
  assert.equal(new Set(signatures).size, signatures.length);
  for (const index of indexes.indexes) {
    if (index.collectionGroup === "googlePlayOrders") {
      assert.deepEqual(index.fields.map(f => f.fieldPath), ["environment", "packageName", "refundCheckState", "refundCheckAt"]);
      assert.ok(index.fields.every(f => f.order === "ASCENDING"));
    } else assert.deepEqual(index.fields.slice(0, 2).map(f => f.fieldPath), ["environment", "recoveryShard"]);
  }
  for (const [collection, state, time] of [["jobs", "status", "createdAt"], ["storyCreditIntents", "status", "createdAt"], ["googlePlayProviderActions", "state", "recoveryAt"]]) {
    assert.ok(signatures.includes(`${collection}:environment:ASCENDING,recoveryShard:ASCENDING,${state}:ASCENDING,${time}:ASCENDING`));
    assert.ok(signatures.includes(`${collection}:environment:ASCENDING,recoveryShard:ASCENDING,${state}:ASCENDING`));
    for (const field of [time, "leaseUntil", "updatedAt"].filter(field => field === time || collection === "googlePlayProviderActions")) assert.ok(indexes.fieldOverrides.some(f => f.collectionGroup === collection && f.fieldPath === field && f.indexes.length === 0));
  }
  assert.ok(signatures.includes("jobs:environment:ASCENDING,recoveryShard:ASCENDING,createdAt:DESCENDING"));
  for (const field of ["startedAt", "completedAt", "refundedAt", "leaseUntil", "lastHeartbeatAt", "refundAttemptAt", "refundLeaseUntil", "recoveryLeaseUntil", "nextRecoveryAt"]) assert.ok(indexes.fieldOverrides.some(f => f.collectionGroup === "jobs" && f.fieldPath === field && f.indexes.length === 0));
});

test("queue I/O admission remains finite; finish/close release once and provider work NEVER exceeds three", () => {
  const old = process.env.STORY_QUEUE_ENABLED; process.env.STORY_QUEUE_ENABLED = "true";
  const admitted = [];
  function request() { const res = new EventEmitter(); res.setHeader = (k, v) => { res[k] = v; }; res.status = status => { res.statusCode = status; return res; }; res.json = data => { res.body = data; return res; }; const req = {}; let next = false; queueGuard(req, res, () => { next = true; }); return { req, res, next }; }
  try {
    for (let i = 0; i < 64; i++) admitted.push(request());
    assert.ok(admitted.every(r => r.next)); assert.equal(getActiveRequests(), 64);
    const overflow = request(); assert.equal(overflow.next, false); assert.equal(overflow.res.statusCode, 503); assert.equal(overflow.res["Retry-After"], "2");
    const releaseHeld = admitted[0].req.holdQueueSlot();
    for (const r of admitted) { r.res.emit("finish"); r.res.emit("close"); }
    assert.equal(getActiveRequests(), 1); releaseHeld(); releaseHeld(); assert.equal(getActiveRequests(), 0);
    const slots = Array.from({ length: 3 }, () => acquireGenerationSlot()); assert.ok(slots.every(Boolean)); assert.equal(acquireGenerationSlot(), null); assert.equal(getActiveGenerations(), 3);
    slots.forEach(release => { release(); release(); }); assert.equal(getActiveGenerations(), 0);
    assert.equal(RUNTIME_LIMITS.maxConcurrentGenerations, 3); assert.ok(Object.isFrozen(RUNTIME_LIMITS)); assert.ok(Object.isFrozen(RUNTIME_LIMITS.storyEnqueue));
  } finally { for (const r of admitted) { r.res.emit("close"); } if (old === undefined) delete process.env.STORY_QUEUE_ENABLED; else process.env.STORY_QUEUE_ENABLED = old; }
});
