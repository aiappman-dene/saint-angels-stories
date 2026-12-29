import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";

// Never import or start server.js, its SDKs, timers or environment loader.
// Execute only the actual selected functions/routes with synthetic local stubs.
const root = new URL("../../", import.meta.url);
const server = fs.readFileSync(new URL("server.js", root), "utf8");
const entitlements = fs.readFileSync(new URL("services/google-play-entitlements.js", root), "utf8");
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
function queryDatabase() {
  const queries = [];
  function chain(query) {
    return {
      where(field, operator, value) { return chain({ ...query, fields: [...query.fields, { field, operator, value }] }); },
      limit(value) { return chain({ ...query, limit: value }); },
      async get() { queries.push(query); return { docs: [] }; },
    };
  }
  return {
    queries,
    collection(collectionGroup) {
      return chain({ collectionGroup, fields: [], limit: null });
    },
    runTransaction() { throw Error("Empty synthetic queries must not run a transaction"); },
  };
}
function assertQueryIndex(query) {
  const fields = query.fields.map(entry => ({ fieldPath: entry.field, order: "ASCENDING" }));
  assert.ok(indexes.indexes.some(index => index.collectionGroup === query.collectionGroup && index.queryScope === "COLLECTION" && JSON.stringify(index.fields) === JSON.stringify(fields)), `Missing exact composite for ${query.collectionGroup}: ${JSON.stringify(fields)}`);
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

test("LOCAL actual billing verification route failure emits the canonical event without tokens", async () => {
  const chain = {};
  for (const method of ["isString", "isLength", "trim", "equals", "isIn"]) chain[method] = () => chain;
  const h = harness({ process: { env: { GOOGLE_PLAY_BILLING_ENABLED: "true" } }, express: { json: () => () => {} },
    corsMiddleware() {}, requireAppCheck() {}, requireAiAuth() {}, body: () => chain,
    validationResult: () => ({ isEmpty: () => true }), getFirestoreDb: () => ({}),
    googlePlayApi: {}, FieldValue: {}, verifyAndGrantPurchase: async () => { throw Error(secret); },
  });
  const handler = captureRoute(h, 'app.post(\n  "/api/google-play/verify",', "\n);");
  const res = response();
  await handler({ authUser: { uid: secret }, body: { productId: "synthetic", purchaseToken: secret, purchaseType: "pack" } }, res);
  assert.equal(res.code, 402);
  assert.equal(h.records().length, 1);
  assert.equal(h.records()[0].event, "billing.verification_failed");
  assert.equal(h.records()[0].severity, "ERROR");
  assertNoSecret(h);
});

test("LOCAL actual RTDN authentication catch emits safe billing ERROR without OIDC tokens", async () => {
  const h = harness({ express: { json: () => () => {} }, verifyPubSubOidcRequest: async () => { throw Error(`RTDN_OIDC_${secret}`); } });
  const handler = captureRoute(h, 'app.post("/internal/google-play/rtdn",', "\n});");
  const res = response();
  await handler({ body: { token: secret } }, res);
  assert.equal(res.code, 401);
  assert.equal(h.records()[0].event, "billing.verification_failed");
  assert.equal(h.records()[0].severity, "ERROR");
  assertNoSecret(h);
});

test("LOCAL actual worker route catch emits worker ERROR with bounded job ID only", async () => {
  const h = harness({ express: { json: () => () => {} }, process: { env: { SERVICE_ROLE: "worker", WORKER_OIDC_AUDIENCE: "synthetic", WORKER_OIDC_SERVICE_ACCOUNT: "synthetic@example.test" } }, getFirestoreDb: () => { throw Error(secret); } });
  const handler = captureRoute(h, 'app.post("/internal/story-worker",', "\n});");
  const res = response();
  await handler({ body: { jobId }, get: () => `Bearer ${secret}` }, res);
  assert.equal(res.code, 500);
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

for (const kind of ["orphan intent", "stale job"]) {
  test(`LOCAL actual sweeper ${kind} entry and failed refund retry both emit the safe contract`, async () => {
    const data = { uid: secret, jobId, consumed: "starterCredits", status: "consumed", environment: "staging", createdAt: 1 };
    const document = { id: jobId, ref: { synthetic: true }, data: () => data };
    const writes = [];
    const db = {
      collection(name) {
        const chain = {
          where() { return chain; }, limit() { return chain; },
          async get() { return { docs: name === (kind === "orphan intent" ? "storyCreditIntents" : "jobs") ? [document] : [] }; },
        };
        return chain;
      },
      async runTransaction(callback) {
        return callback({
          async get(ref) {
            if (ref === document.ref) return { exists: true, data: () => ({ ...data, status: kind === "orphan intent" ? "consumed" : "pending" }) };
            return { exists: false };
          },
          update(ref, value) { writes.push(value); },
        });
      },
    };
    // Reference-only collection/doc stubs are never a live Firestore client.
    const collection = db.collection.bind(db);
    db.collection = name => ({ ...collection(name), doc: id => ({ collection: name, id }) });
    const h = harness({ hasFirebaseAdminConfigured: () => true, getFirestoreDb: () => db,
      JOB_STALE_MS: 1000, JOBS_COLLECTION: "jobs", RUNTIME_ENVIRONMENT: "staging",
      refundStory: async () => { throw Error(secret); },
    });
    const sweep = vm.runInContext(`(${functionSource("sweepStalePendingJobs")})`, h.context);
    await sweep();
    assert.equal(writes.some(value => value.status === "refundPending"), true);
    const records = h.records().filter(record => record.event === "refund.pending");
    assert.equal(records.length, 2);
    for (const record of records) { assertPending(record); assert.equal(record.jobId, jobId); }
    assert.equal(records[1].errorCode, "REFUND_RETRY_REQUIRED");
    assertNoSecret(h);
  });
}

test("LOCAL actual recovery query chains exactly match staged composite indexes", async () => {
  const db = queryDatabase();
  const h = harness({ hasFirebaseAdminConfigured: () => true, getFirestoreDb: () => db,
    JOB_STALE_MS: 1000, JOBS_COLLECTION: "jobs", RUNTIME_ENVIRONMENT: "production" });
  const sweep = vm.runInContext(`(${functionSource("sweepStalePendingJobs")})`, h.context);
  await sweep();
  assert.equal(db.queries.length, 3);
  assert.deepEqual(db.queries.map(query => query.collectionGroup), ["storyCreditIntents", "jobs", "jobs"]);
  for (const query of db.queries) {
    assertQueryIndex(query);
    assert.equal(query.limit, 20);
    assert.equal(query.fields.at(-1).field, "createdAt");
    assert.equal(query.fields.at(-1).operator, "<");
    assert.ok(Number.isFinite(query.fields.at(-1).value));
  }
  assert.equal(db.queries[0].fields[0].value, "production");
  assert.equal(db.queries[1].fields[0].value, "production");
});

test("LOCAL actual billing outbox expired-lease query matches state/leaseUntil index", async () => {
  const db = queryDatabase();
  const h = harness();
  const drain = vm.runInContext(`(${functionSource("retryPendingGooglePlayProviderActions", entitlements)})`, h.context);
  const result = await drain({ db, playApi: { getProduct() { throw Error("must not call a provider for empty results"); } }, now: 123, limit: 20 });
  assert.equal(result.length, 0);
  assert.equal(db.queries.length, 2);
  assert.deepEqual(db.queries[0].fields.map(entry => entry.field), ["state"]);
  assert.equal(db.queries[0].fields[0].value, "pending");
  assert.equal(db.queries[1].fields[0].value, "in_flight");
  assert.equal(db.queries[1].fields[1].operator, "<=");
  assert.equal(db.queries[1].fields[1].value, 123);
  assertQueryIndex(db.queries[1]);
});

test("LOCAL legacy jobs index is preserved, indexes are unique, timestamps are not exempted", () => {
  assertQueryIndex({ collectionGroup: "jobs", fields: [{ field: "status" }, { field: "createdAt" }] });
  assert.equal(indexes.indexes.length, 4);
  assert.equal(new Set(indexes.indexes.map(index => JSON.stringify(index))).size, indexes.indexes.length);
  assert.deepEqual(indexes.fieldOverrides, []);
  for (const index of indexes.indexes) {
    assert.equal(index.queryScope, "COLLECTION");
    assert.ok(index.fields.every(field => field.order === "ASCENDING"));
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

test("LOCAL queue.snapshot remains unimplemented and cannot fabricate an oldest task age", () => {
  const h = harness();
  h.log("queue.snapshot", { queueProjectId: "synthetic", queueLocation: "synthetic", queueId: "synthetic", oldestTaskAgeSeconds: 9999 });
  assert.equal(h.records()[0].event, "server_event");
  assert.deepEqual(Object.keys(h.records()[0]).sort(), ["event", "severity", "timestamp"]);
  assert.doesNotMatch(server, /logEvent\(["'`]queue\.snapshot|\b(?:listTasks|listQueues)\s*\(/);
  assert.ok(monitoring.includes("BLOCKED until a reviewed queue.snapshot producer"));
});
