import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import { SHARD_COUNT, recoveryShardFor, queryRecoveryCandidates, queryRecentJobs } from "../../services/job-shards.js";
import { classifyBillingProviderError, recoverGooglePlayProviderActions } from "../../services/billing-recovery.js";
import { runInternalRecovery } from "../../services/internal-operations.js";
import { collectPendingJobSnapshot, publishPendingJobSnapshot } from "../../infra/shelf/queue-observer.mjs";
import { SecurityContractError, assertSafeJson, assertDocumentId, assertUid, securityAlertRecord } from "../../services/security-contracts.js";
import { validateStoryTaskInput } from "../../services/story-task-contract.js";
import { storyQueueIds } from "../../services/queue-routing.js";

// Never import or start server.js, its SDKs, timers or environment loader.
// Execute only the actual selected functions/routes with synthetic local stubs.
const root = new URL("../../", import.meta.url);
const server = fs.readFileSync(new URL("server.js", root), "utf8");
const indexes = JSON.parse(fs.readFileSync(new URL("firestore.indexes.json", root), "utf8"));
const monitoring = fs.readFileSync(new URL("scripts/stage-production-monitoring.sh", root), "utf8");
const jobId = "00000000-0000-4000-8000-000000000001";
const secret = "synthetic-private-owner-child-token";

function functionSource(name, source = server) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing actual function ${name}`);
  const end = source.indexOf("\n}", start);
  assert.ok(end > start, `Missing closing brace for ${name}`);
  return (source.slice(start - 6, start) === "async " ? "async " : "") + source.slice(start, end + 2);
}
function harness(overrides = {}) {
  const raw = [];
  const context = vm.createContext({ Date, console: { log: line => raw.push(line) }, ...overrides });
  const log = vm.runInContext(`(${functionSource("logEvent")})`, context);
  context.logEvent = log;
  return { raw, context, log, records: () => raw.map(line => JSON.parse(line)) };
}
function response() {
  return { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, end() { return this; } };
}
function assertPending(record) {
  assert.equal(record.event, "refund.pending");
  assert.equal(record.status, "refundPending");
  assert.equal(record.severity, "ERROR");
}
function assertNoSecret(h) {
  assert.doesNotMatch(h.raw.join("\n"), /synthetic-private|Alice|Bearer|purchaseToken|payload|childName|"uid"|"message"|"story"/);
}
function captureRoute(h, prefix, terminator) {
  let handler;
  h.context.app = { post: (...args) => { handler = args.at(-1); } };
  const start = server.indexOf(prefix);
  assert.ok(start >= 0, `Missing route ${prefix}`);
  const end = server.indexOf(terminator, start);
  assert.ok(end > start);
  vm.runInContext(server.slice(start, end + terminator.length), h.context);
  assert.equal(typeof handler, "function");
  return handler;
}
function queryDatabase({ onGet = async () => [] } = {}) {
  const queries = [];
  let active = 0;
  let maxActive = 0;
  function chain(query) {
    return {
      where(field, operator, value) { return chain({ ...query, fields: [...query.fields, { field, operator, value }] }); },
      orderBy(field, direction = "asc") { return chain({ ...query, orders: [...query.orders, { field, direction }] }); },
      limit(value) { return chain({ ...query, limit: value }); },
      async get() {
        queries.push(query);
        maxActive = Math.max(maxActive, ++active);
        try {
          const docs = await onGet(query);
          return { docs, empty: docs.length === 0 };
        } finally { active--; }
      },
    };
  }
  return {
    queries,
    get active() { return active; },
    get maxActive() { return maxActive; },
    collection(collectionGroup) {
      return chain({ collectionGroup, fields: [], orders: [], limit: null });
    },
    runTransaction() { throw Error("Query-only monitoring tests must not run a transaction"); },
  };
}
function assertQueryIndex(query) {
  const fields = query.fields.map(entry => ({ fieldPath: entry.field, order: "ASCENDING" }));
  for (const { field, direction } of query.orders) {
    const ordered = { fieldPath: field, order: direction === "desc" ? "DESCENDING" : "ASCENDING" };
    const existing = fields.findIndex(entry => entry.fieldPath === field);
    if (existing < 0) fields.push(ordered);
    else fields[existing] = ordered;
  }
  assert.ok(indexes.indexes.some(index => index.collectionGroup === query.collectionGroup && index.queryScope === "COLLECTION" && JSON.stringify(index.fields) === JSON.stringify(fields)), `Missing exact composite for ${query.collectionGroup}: ${JSON.stringify(fields)}`);
}
const fieldValue = (query, field) => query.fields.find(entry => entry.field === field)?.value;
const tick = () => new Promise(resolve => setImmediate(resolve));
function syntheticDocument(id, data) { return { id, data: () => data }; }
function idForShard(shard, row = 0) {
  for (let suffix = 0; suffix < 100000; suffix++) {
    const id = `synthetic-${shard}-${row}-${suffix}`;
    if (recoveryShardFor(id) === shard) return id;
  }
  throw Error("Synthetic shard fixture missing");
}

// Each assertion executes the production logEvent implementation, not a copy.
test("LOCAL logger emits one single-line JSON record with only recognized top-level fields", () => {
  const h = harness();
  h.log("client_event");
  assert.equal(h.raw.length, 1);
  assert.equal(h.raw[0].includes("\n"), false);
  const record = h.records()[0];
  assert.deepEqual(Object.keys(record).sort(), ["event", "severity", "timestamp"]);
  assert.equal(record.event, "client_event");
  assert.equal(record.severity, "INFO");
  assert.ok(Number.isFinite(Date.parse(record.timestamp)));
});

test("LOCAL canonical and legacy refund inputs normalize to exact staged-alert event/status", () => {
  const h = harness();
  for (const input of ["refund.pending", "refund_pending", `[REFUND] job=${jobId} uid=${secret} FAILED: child Alice token=Bearer-secret`, "[REFUND] durable intent retained", "[REFUND] inline refund after createJob fail", "[REFUND] queue failure", "[SWEEPER] Refund pending; retry scheduled"]) {
    h.log(input, { jobId, errorCode: "REFUND_RETRY_REQUIRED", status: secret });
    const record = h.records().at(-1);
    assertPending(record);
    assert.equal(record.jobId, jobId);
    assert.equal(record.errorCode, "REFUND_RETRY_REQUIRED");
  }
  assertNoSecret(h);
});

test("LOCAL billing verification failures are ERROR for canonical and legacy call shapes", () => {
  const h = harness();
  for (const input of ["billing.verification_failed", `[GOOGLE_PLAY] direct verification failed uid=${secret}: Bearer-secret`, "[RTDN] OIDC verification failed: Alice"]) {
    h.log(input, { uid: secret, purchaseToken: secret, severity: "INFO", event: secret });
    assert.equal(h.records().at(-1).event, "billing.verification_failed");
    assert.equal(h.records().at(-1).severity, "ERROR");
    assert.equal("status" in h.records().at(-1), false);
  }
  assertNoSecret(h);
});

test("LOCAL worker operational errors retain recognized ERROR severity and event", () => {
  const h = harness();
  for (const input of ["[WORKER] task failed", "[JOBS] failed", "[JOBS] heartbeat failed", "[LOCK] refresh failed"]) {
    h.log(`${input}: ${secret}`, { jobId });
    assert.equal(h.records().at(-1).severity, "ERROR");
    assert.ok(["worker", "jobs", "lock"].includes(h.records().at(-1).event));
  }
  assertNoSecret(h);
});

test("LOCAL fields cannot inject raw UID, child data, free payload, tokens or log schema overrides", () => {
  const h = harness();
  h.log("client_event", {
    uid: secret, childName: "Alice", child: { name: "Alice" }, payload: { story: secret }, token: secret,
    purchaseToken: secret, authorization: "Bearer-secret", message: secret, event: secret, severity: "CRITICAL",
    status: secret, timestamp: secret, error: secret, requestId: secret, queueId: secret, oldestTaskAgeSeconds: 9999,
    jobId, errorCode: "SERVER_TIMEOUT", durationMs: 12.4,
  });
  assert.deepEqual(Object.keys(h.records()[0]).sort(), ["durationMs", "errorCode", "event", "jobId", "severity", "timestamp"]);
  assert.equal(h.records()[0].durationMs, 12);
  assert.equal(h.records()[0].severity, "INFO");
  assertNoSecret(h);
});

test("LOCAL plausible arbitrary event names and bracket tags cannot leak private free text", () => {
  const h = harness();
  for (const input of ["alice", "synthetic_private_owner_child_token", "[ALICE] hello", "[SYNTHETIC_PRIVATE_OWNER_CHILD_TOKEN] hello", `child Alice\nBearer-${secret}`]) {
    h.log(input);
    assert.equal(h.records().at(-1).event, "server_event");
  }
  assertNoSecret(h);
});

test("LOCAL only exact structured UUID job fields survive; message UUIDs are not harvested", () => {
  const h = harness();
  for (const value of [secret, "-".repeat(36), "a".repeat(36), `${jobId}\n`, 42, { toString() { throw Error("must not coerce fields"); } }]) {
    h.log(`[WORKER] task failed job=${jobId}`, { jobId: value });
    assert.equal("jobId" in h.records().at(-1), false);
  }
  h.log("[WORKER] task failed", { jobId });
  assert.equal(h.records().at(-1).jobId, jobId);
});

test("LOCAL unknown error strings and invalid durations are dropped rather than coerced", () => {
  const h = harness();
  for (const value of [-1, NaN, Infinity, Number.MAX_VALUE, "12", secret]) {
    h.log("client_event", { errorCode: secret, durationMs: value });
    assert.equal("durationMs" in h.records().at(-1), false);
    assert.equal("errorCode" in h.records().at(-1), false);
  }
  h.log("client_event", { durationMs: 0, errorCode: "SERVER_TIMEOUT" });
  assert.equal(h.records().at(-1).durationMs, 0);
  assert.equal(h.records().at(-1).errorCode, "SERVER_TIMEOUT");
  assertNoSecret(h);
});

test("LOCAL null and non-string inputs neither leak nor invoke arbitrary string coercion", () => {
  const h = harness();
  const object = { toString() { throw Error("must not coerce messages"); } };
  for (const value of [null, undefined, 4, object]) h.log(value, null);
  assert.equal(h.records().length, 4);
  for (const record of h.records()) assert.equal(record.event, "server_event");
});

for (const failure of [
  { status: 503, expectedStatus: 503, expectedCode: "GOOGLE_PLAY_RETRY_REQUIRED" },
  { status: 429, expectedStatus: 503, expectedCode: "GOOGLE_PLAY_RETRY_REQUIRED" },
  { status: 400, expectedStatus: 402, expectedCode: "GOOGLE_PLAY_PURCHASE_INVALID" },
  { status: undefined, expectedStatus: 503, expectedCode: "GOOGLE_PLAY_RETRY_REQUIRED" },
]) {
  test(`LOCAL actual billing route classifies ${failure.status ?? "unknown"} safely and passes the environment`, async () => {
    const chain = {};
    for (const method of ["isString", "isLength", "trim", "equals", "isIn"]) chain[method] = () => chain;
    let verificationOptions;
    const h = harness({ process: { env: { GOOGLE_PLAY_BILLING_ENABLED: "true" } }, express: { json: () => () => {} },
      corsMiddleware() {}, requireAppCheck() {}, requireAiAuth() {}, body: () => chain,
      validationResult: () => ({ isEmpty: () => true }), getFirestoreDb: () => ({}),
      RUNTIME_ENVIRONMENT: "staging", classifyBillingProviderError,
      googlePlayApi: {}, FieldValue: {}, verifyAndGrantPurchase: async options => {
        verificationOptions = options;
        throw Object.assign(Error(secret), { status: failure.status, body: { purchaseToken: secret } });
      },
    });
    const handler = captureRoute(h, 'app.post(\n  "/api/google-play/verify",', "\n);");
    const res = response();
    await handler({ authUser: { uid: secret }, body: { productId: "synthetic", purchaseToken: secret, purchaseType: "pack" } }, res);
    assert.equal(res.code, failure.expectedStatus);
    assert.equal(verificationOptions.environment, "staging");
    assert.equal(res.body.code, failure.expectedCode);
    assert.doesNotMatch(JSON.stringify(res.body), /synthetic-private|purchaseToken|Bearer/);
    assert.equal(h.records().length, 1);
    assert.equal(h.records()[0].event, "billing.verification_failed");
    assert.equal(h.records()[0].severity, "ERROR");
    assertNoSecret(h);
  });
}

test("LOCAL actual RTDN authentication catch emits safe billing ERROR without OIDC tokens", async () => {
  const h = harness({ express: { json: () => () => {} }, SecurityContractError, securityAlertRecord,
    classifyBillingProviderError, RUNTIME_ENVIRONMENT: "production",
    verifyPubSubOidcRequest: async () => { throw new SecurityContractError("INTERNAL_OIDC_TOKEN_INVALID", 401); },
  });
  const handler = captureRoute(h, 'app.post("/internal/google-play/rtdn",', "\n});");
  const res = response();
  await handler({ body: { token: secret } }, res);
  assert.equal(res.code, 401);
  assert.equal(h.records()[0].event, "billing.verification_failed");
  assert.equal(h.records()[0].severity, "ERROR");
  assert.doesNotMatch(JSON.stringify(res.body), /synthetic-private|INTERNAL_OIDC_TOKEN_INVALID|purchaseToken|Bearer/);
  assertNoSecret(h);
});

test("LOCAL actual RTDN verifier delegates to the strict shared internal OIDC verifier", async () => {
  const req = { method: "POST", body: { token: secret } };
  let called = 0;
  const claims = Object.freeze({ email_verified: true });
  const h = harness({ process: { env: { GOOGLE_PLAY_RTDN_AUDIENCE: "https://synthetic.run.app", GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT: "synthetic@synthetic-project.iam.gserviceaccount.com" } },
    verifyInternalOidcRequest: async (actualReq, options) => {
      called++;
      assert.equal(actualReq, req);
      assert.equal(options.audience, "https://synthetic.run.app");
      assert.equal(options.serviceAccount, "synthetic@synthetic-project.iam.gserviceaccount.com");
      return claims;
    },
  });
  const verify = vm.runInContext(`(${functionSource("verifyPubSubOidcRequest")})`, h.context);
  assert.equal(await verify(req), claims);
  assert.equal(called, 1);
  assertNoSecret(h);
});

test("LOCAL actual worker route catch emits worker ERROR with bounded job ID only", async () => {
  let authenticated = false;
  let dbCalls = 0;
  const h = harness({ express: { json: () => () => {} }, process: { env: { SERVICE_ROLE: "worker", WORKER_OIDC_AUDIENCE: "https://synthetic.run.app", WORKER_OIDC_SERVICE_ACCOUNT: "synthetic@synthetic-project.iam.gserviceaccount.com" } },
    RUNTIME_ENVIRONMENT: "production", assertSafeJson, assertDocumentId, assertUid, validateStoryTaskInput, securityAlertRecord, storyQueueIds,
    verifyInternalOidcRequest: async () => { authenticated = true; return { email_verified: true }; },
    getFirestoreDb: () => { dbCalls++; assert.equal(authenticated, true); throw Error(secret); },
  });
  const handler = captureRoute(h, 'app.post("/internal/story-worker",', "\n});");
  const res = response();
  await handler({ body: { type: "saint-angels-story-generation", version: 1, queue: "story-generation-production",
    uid: "synthetic-owner", idempotencyKey: "synthetic-key-00000001", jobId }, get: () => `Bearer ${secret}` }, res);
  assert.equal(dbCalls, 1, "must reach the operational catch, not auth or input rejection");
  assert.equal(res.code, 500);
  assert.equal(res.body.error, "worker_failed");
  assert.equal(h.records()[0].event, "worker");
  assert.equal(h.records()[0].severity, "ERROR");
  assert.equal(h.records()[0].jobId, jobId);
  assertNoSecret(h);
});

function workerHarness(claim) {
  const calls = [];
  const h = harness({ RUNTIME_LIMITS: { maxGenerationSeconds: 60 }, processingJobs: new Set(), INSTANCE_ID: "local-worker",
    acquireGenerationSlot: () => () => calls.push("release-slot"), claimFirestoreJob: async () => claim,
    refundStory: async () => { throw Error(secret); }, failJob: async (...args) => calls.push(args),
    releaseGenerationLock: async () => calls.push("release-lock"), clearInterval() {},
  });
  return { ...h, calls, processJob: vm.runInContext(`(${functionSource("processFirestoreJob")})`, h.context) };
}

test("LOCAL actual worker processing refund failure emits refund.pending and ERROR", async () => {
  const h = workerHarness({ claimed: true, data: { uid: secret, consumed: "starterCredits" } });
  assert.equal(await h.processJob(jobId, {}), false);
  assert.equal(h.records().some(record => record.event === "jobs" && record.severity === "ERROR"), true);
  const pending = h.records().filter(record => record.event === "refund.pending");
  assert.equal(pending.length, 1);
  assertPending(pending[0]);
  assert.equal(pending[0].jobId, jobId);
  assert.equal(pending[0].errorCode, "REFUND_RETRY_REQUIRED");
  assert.equal(h.calls.at(-1), "release-slot");
  assertNoSecret(h);
});

test("LOCAL actual worker durable refund retry entry is visible even if retry itself fails", async () => {
  const h = workerHarness({ claimed: false, reason: "refundPending", data: { uid: secret, consumed: "starterCredits" } });
  assert.equal(await h.processJob(jobId, {}), false);
  assertPending(h.records()[0]);
  assert.equal(h.records()[0].jobId, jobId);
  const failedRetry = h.records().find(record => record.event === "refund.pending" && record.errorCode === "REFUND_RETRY_REQUIRED");
  assert.ok(failedRetry, "failed durable retry must also emit the canonical refund alert contract");
  assertPending(failedRetry);
  assert.equal(h.records().some(record => record.severity === "ERROR" && record.event === "jobs"), true);
  assertNoSecret(h);
});

test("LOCAL authenticated recovery adapter awaits the bounded executor and emits retry state", async () => {
  const records = []; let called = false;
  const result = await runInternalRecovery({ input: { environment: "staging", executor: "story-recovery", recoveryShard: 7, limit: 20 },
    db: {}, environment: "staging", emit: record => records.push(record),
    storyRecovery: { run: async options => { called = true; assert.deepEqual(options.shards, [7]);
      assert.ok(options.deadlineAt > Date.now()); return { deferred: 1 }; } } });
  assert.equal(called, true); assert.equal(result.retryable, true);
  assert.equal(records[0].event, "recovery.story"); assert.equal(records[0].severity, "ERROR");
  assert.doesNotMatch(JSON.stringify(records), /synthetic-private|purchaseToken|childName/);
  assert.doesNotMatch(server, /setInterval\([^\n]*(?:sweepStalePendingJobs|dispatchPending)/);
});

test("LOCAL production story, intent, provider and newest-job queries match sharded indexes", async () => {
  const db = queryDatabase();
  for (const collection of ["jobs", "storyCreditIntents", "googlePlayProviderActions"]) {
    await queryRecoveryCandidates({ db, collection, environment: "production", shards: [0, 1], cutoff: 123, limit: 20 });
  }
  await queryRecentJobs({ db, environment: "production", limit: 20 });
  assert.equal(db.queries.length, 70);
  for (const query of db.queries) {
    assertQueryIndex(query); assert.equal(query.limit, 20);
    assert.equal(fieldValue(query, "environment"), "production");
    assert.ok(Number.isInteger(fieldValue(query, "recoveryShard")));
  }
});

test("LOCAL billing provider outbox queries environment/shard/state/due under a disabled guard", async () => {
  const db = queryDatabase();
  assert.equal((await recoverGooglePlayProviderActions({ db, environment: "production", shard: 3, enabled: false })).disabled, true);
  assert.equal(db.queries.length, 0);
  const result = await recoverGooglePlayProviderActions({ db, environment: "production", shard: 3, enabled: true });
  assert.equal(result.attempted, 0); assert.equal(db.queries.length, 2);
  for (const query of db.queries) { assertQueryIndex(query); assert.equal(fieldValue(query, "recoveryShard"), 3); }
});

test("LOCAL sequential timestamps and private payloads are exempt while sharded composites remain unique", () => {
  assert.equal(new Set(indexes.indexes.map(index => JSON.stringify(index))).size, indexes.indexes.length);
  for (const collectionGroup of ["jobs", "storyCreditIntents", "googlePlayProviderActions", "googlePlayRtdnRetries"]) {
    assert.ok(indexes.fieldOverrides.some(field => field.collectionGroup === collectionGroup && field.fieldPath === "createdAt" && field.indexes.length === 0));
  }
  for (const index of indexes.indexes) {
    assert.equal(index.queryScope, "COLLECTION");
    assert.ok(index.fields.some(field => field.fieldPath === "environment"));
    if (index.collectionGroup === "googlePlayOrders") {
      assert.deepEqual(index.fields.map(field => field.fieldPath), ["environment", "packageName", "refundCheckState", "refundCheckAt"]);
      assert.ok(index.fields.every(field => field.order === "ASCENDING"));
    } else assert.ok(index.fields.some(field => field.fieldPath === "recoveryShard"));
  }
});

test("LOCAL emitted refund and billing records match the staged alert literal contracts", () => {
  assert.ok(monitoring.includes('jsonPayload.event="refund.pending" AND jsonPayload.status="refundPending"'));
  assert.ok(monitoring.includes('severity>=ERROR AND jsonPayload.event="billing.verification_failed"'));
  const h = harness();
  h.log("refund_pending");
  h.log("billing.verification_failed");
  assertPending(h.records()[0]);
  assert.equal(h.records()[1].severity, "ERROR");
});

test("LOCAL complete queue snapshot uses all64 shards and emits no fabricated task-age fields", async () => {
  const records = []; const db = queryDatabase();
  const result = await runInternalRecovery({ input: { environment: "production", executor: "queue-snapshot", limit: 20 },
    environment: "production", db, emit: record => records.push(record) });
  assert.equal(result.snapshot.sampledShards, 64); assert.equal(result.snapshot.snapshotComplete, true);
  assert.equal(result.snapshot.oldestPendingJobAgeSeconds, 0); assert.equal(db.queries.length, 64);
  for (const query of db.queries) { assertQueryIndex(query); assert.equal(query.limit, 1); }
  assert.equal(records[0].event, "queue.snapshot"); assert.equal("oldestTaskAgeSeconds" in records[0], false);
  const failed = [];
  await assert.rejects(publishPendingJobSnapshot({ environment: "staging", queryOldestPending: async () => { throw Error(secret); } }, value => failed.push(value)));
  assert.equal(failed.length, 1); assert.equal(failed[0].event, "queue.snapshot_failed");
  assert.equal(failed[0].snapshotComplete, false); assert.doesNotMatch(JSON.stringify(failed), /synthetic-private/);
});
