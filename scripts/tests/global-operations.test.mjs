import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import test from "node:test";
import { RUNTIME_LIMITS } from "../../config/runtime-limits.js";
import { acquireGenerationSlot } from "../../middleware/queue-guard.js";
import { recoveryShardFor } from "../../services/job-shards.js";
import { createStoryRecoveryExecutor } from "../../services/story-recovery.js";
import { assertUid, assertDocumentId, assertOwnedChild } from "../../services/security-contracts.js";
import { cancelGooglePlayAccountSubscriptions } from "../../services/account-subscriptions.js";
import { createJobCostReservation } from "../../services/story-cost-budget.js";
import { googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked, verifyAndGrantPurchase, processRtdnPurchase, purchaseTokenHash } from "../../services/google-play-entitlements.js";

// Never import server.js: its boot dispatchers can contact deployed services.
// Extract unchanged production functions/handlers and supply only local dependencies.
const root = new URL("../../", import.meta.url);
const source = fs.readFileSync(new URL("server.js", root), "utf8");
const rules = fs.readFileSync(new URL("firestore.rules", root), "utf8");
function functionSource(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `Missing production function ${name}`);
  const end = source.indexOf("\n}", start);
  assert.ok(end > start);
  const prefix = source.slice(start - 6, start) === "async " ? "async " : "";
  return prefix + source.slice(start, end + 2);
}
function context(overrides = {}) {
  const logs = [];
  const c = vm.createContext({ console, crypto, Date, RUNTIME_LIMITS, acquireGenerationSlot, recoveryShardFor, createStoryRecoveryExecutor, createJobCostReservation, assertUid, assertDocumentId, assertOwnedChild, dispatchRecoveredPendingJob: async () => false, INSTANCE_ID: "operations-worker", JOB_LEASE_MS: 45000, setTimeout, clearTimeout, setInterval, clearInterval, AbortController,
    cancelGooglePlayAccountSubscriptions, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked, googlePlayApi: {}, process: { env: { GOOGLE_PLAY_BILLING_ENABLED: "false" } },
    STAGING_TEST_CREDITS_ENABLED: false, JOBS_COLLECTION: "jobs", USER_RATE_COLLECTION: "userRateLimits",
    USER_LOCKS_COLLECTION: "generationLocks", RUNTIME_ENVIRONMENT: "production", JOB_STALE_MS: 1000,
    JOB_HEARTBEAT_MS: 100000, processingJobs: new Set(), jobStore: new Map(),
    logEvent: message => logs.push(message), releaseGenerationLock: async () => {},
    hasFirebaseAdminConfigured: () => true, ...overrides });
  for (const name of ["billingLedgerRef", "billingProfileRef", "readBillingBuckets", "idempotencyDocId", "consumeStory", "refundStory", "retireGooglePlayFraudRecords", "generateWithTimeout", "failJob", "loadJob", "sweepStalePendingJobs", "processFirestoreJob", "requireAiAuth", "requireAppCheck"]) {
    vm.runInContext(`${name} = (${functionSource(name)});`, c);
  }
  Object.assign(c, overrides);
  return { c, logs };
}
function response() {
  return { code: 200, body: null, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; }, end() { return this; } };
}
function captureRoute(prefix, overrides = {}) {
  let handler;
  const app = { get: (...args) => { handler = args.at(-1); }, delete: (...args) => { handler = args.at(-1); } };
  const { c, logs } = context({ app, corsMiddleware: () => {}, ...overrides });
  const start = source.indexOf(prefix);
  assert.ok(start >= 0);
  const end = source.indexOf("\n});", start);
  vm.runInContext(source.slice(start, end + 4), c);
  assert.equal(typeof handler, "function");
  return { handler, c, logs };
}

test("LOCAL actual auth and App Check middleware fail closed without valid tokens", async () => {
  let calls = 0;
  const { c } = context({ REQUIRE_AUTH_FOR_AI_ROUTES: true, REQUIRE_APP_CHECK: true,
    getFirebaseAdminInstance: () => ({ verifyIdToken: async token => { calls++; if (token !== "synthetic-good") throw Error("invalid"); return { uid: "synthetic-owner" }; } }),
    getAppCheck: () => ({ verifyToken: async token => { if (token !== "synthetic-good") throw Error("invalid"); } }) });
  for (const name of ["requireAiAuth", "requireAppCheck"]) {
    for (const headers of [{}, { authorization: "Bearer synthetic-bad", "x-firebase-appcheck": "synthetic-bad" }]) {
      const res = response(); let next = false;
      await c[name]({ headers, path: "/synthetic", ip: "127.0.0.1" }, res, () => { next = true; });
      assert.equal(res.code, 401); assert.equal(next, false);
    }
    let next = false;
    await c[name]({ headers: { authorization: "Bearer synthetic-good", "x-firebase-appcheck": "synthetic-good" } }, response(), () => { next = true; });
    assert.equal(next, true);
  }
  assert.equal(calls, 2);
});

test("LOCAL actual job loader refuses another authenticated owner", async () => {
  const { c } = context({ jobStore: new Map([["synthetic-job", { uid: "owner-a", story: "private" }]]) });
  assert.equal((await c.loadJob("synthetic-job", "owner-b")).status, "forbidden");
  assert.equal((await c.loadJob("synthetic-job", "owner-a")).story, "private");
});

test("LOCAL actual health is liveness; readiness fails closed for unavailable configuration/dependency", async () => {
  const health = captureRoute('app.get("/health"', { AI_ENABLED: false });
  let res = response(); health.handler({}, res); assert.equal(res.code, 200); assert.equal(res.body.aiEnabled, false);
  const notConfigured = captureRoute('app.get(["/ready", "/readiness"]', { AI_ENABLED: false });
  res = response(); await notConfigured.handler({}, res); assert.equal(res.code, 503); assert.equal(res.body.reason, "dependencies_unconfigured");
  const unavailable = captureRoute('app.get(["/ready", "/readiness"]', { AI_ENABLED: true, getFirestoreDb: () => ({ collection: () => ({ limit: () => ({ get: async () => { throw Error("synthetic unavailable"); } }) }) }) });
  res = response(); await unavailable.handler({}, res); assert.equal(res.code, 503); assert.equal(res.body.reason, "dependency_unavailable");
});

test("LOCAL actual timeout aborts the underlying synthetic operation", async () => {
  const { c } = context(); let aborted = false;
  await assert.rejects(c.generateWithTimeout(signal => new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => { aborted = true; reject(signal.reason); }, { once: true });
  }), 15), /SERVER_TIMEOUT/);
  assert.equal(aborted, true);
  assert.equal(await c.generateWithTimeout(async () => "complete", 100), "complete");
});

test("LOCAL account deletion rejects stale authentication before any database/payment call", async () => {
  const { handler } = captureRoute('app.delete("/api/account"', { getFirestoreDb: () => { throw Error("must not touch DB"); }, cancelSubscription: () => { throw Error("must not call payment"); } });
  const res = response(); await handler({ authUser: { uid: "synthetic-owner", auth_time: 1 } }, res);
  assert.equal(res.code, 401); assert.equal(res.body.code, "recent_auth_required");
});

const host = process.env.FIRESTORE_EMULATOR_HOST;
const emulatorEnabled = process.env.OPERATIONS_EMULATOR_TESTS === "true";
let adminDb, rulesEnv, firestoreSdk, FieldValue;
async function emulator() {
  if (adminDb) return adminDb;
  assert.equal(emulatorEnabled, true, "explicit emulator opt-in required");
  assert.match(host || "", /^(127\.0\.0\.1|localhost):\d+$/, "loopback emulator only");
  const tools = process.env.OPERATIONS_EMULATOR_TOOLS;
  assert.ok(tools, "set OPERATIONS_EMULATOR_TOOLS to standalone emulator-tools/node_modules");
  const testing = await import(pathToFileURL(path.join(tools, "@firebase/rules-unit-testing/dist/esm/index.esm.js")));
  firestoreSdk = await import(pathToFileURL(path.join(tools, "firebase/firestore/dist/esm/index.esm.js")));
  const { initializeApp } = await import("firebase-admin/app");
  const admin = await import("firebase-admin/firestore");
  FieldValue = admin.FieldValue;
  // A canceled or parallel test process must not leave locks in this run's
  // cleanup namespace. This remains a demo-only project on the same loopback
  // emulator; every original assertion still uses real Rules/transactions.
  const projectId = `demo-saint-angels-operations-${process.pid}`;
  const app = initializeApp({ projectId }, "operations-local-emulator");
  adminDb = admin.getFirestore(app);
  // The Admin SDK checks instanceof Promise. VM async callbacks have a
  // different realm, so adapt only that boundary to a host-native Promise.
  // Transactions still execute on the real loopback Firestore emulator.
  const runTransaction = adminDb.runTransaction.bind(adminDb);
  adminDb.runTransaction = (callback, options) => runTransaction(async tx => await callback(tx), options);
  const [hostname, port] = host.split(":");
  rulesEnv = await testing.initializeTestEnvironment({ projectId, firestore: { host: hostname, port: Number(port), rules } });
  return adminDb;
}
const emuTest = (name, fn) => test(`EMULATED ${name}`, { skip: !emulatorEnabled, timeout: 90000 }, async () => {
  const db = await emulator(); await rulesEnv.clearFirestore(); await fn(db);
});
async function seedUser(db, uid, buckets, ledger = true) {
  await db.doc(`users/${uid}`).set({ uid, ...buckets });
  if (ledger) await db.doc(`users/${uid}/billing/ledger`).set({ uid, ...buckets });
}
function actual(db, overrides = {}) { return context({ FieldValue, getFirestoreDb: () => db, ...overrides }); }

emuTest("Firestore rules isolate owner, child thread and jobs and deny financial writes", async db => {
  const { doc, getDoc, setDoc, updateDoc } = firestoreSdk;
  await seedUser(db, "owner-a", { monthlyRemaining: 1 });
  await db.doc("jobs/private-a").set({ uid: "owner-a", story: "private" });
  await db.doc("users/owner-a/children/child-a/everlastingThread/current").set({ childId: "child-a", canon: "private" });
  const a = rulesEnv.authenticatedContext("owner-a").firestore();
  const b = rulesEnv.authenticatedContext("owner-b").firestore();
  const anon = rulesEnv.unauthenticatedContext().firestore();
  assert.equal((await getDoc(doc(a, "users/owner-a"))).exists(), true);
  for (const client of [b, anon]) for (const p of ["users/owner-a", "jobs/private-a", "users/owner-a/children/child-a/everlastingThread/current"]) await assert.rejects(getDoc(doc(client, p)), /permission/i);
  assert.equal((await getDoc(doc(a, "jobs/private-a"))).exists(), true);
  await assert.rejects(setDoc(doc(a, "users/owner-a/children/child-a/everlastingThread/current"), { canon: "owner edited" }), /permission/i);
  await assert.rejects(setDoc(doc(b, "users/owner-a/children/child-a/everlastingThread/current"), { canon: "attacker" }), /permission/i);
  await assert.rejects(updateDoc(doc(a, "users/owner-a"), { monthlyRemaining: 100 }), /permission/i);
  await assert.rejects(setDoc(doc(a, "users/owner-a/billing/ledger"), { monthlyRemaining: 100 }), /permission/i);
  await assert.rejects(setDoc(doc(a, "jobs/private-a"), { uid: "owner-a" }), /permission/i);
});

emuTest("actual atomic deduction permits only one simultaneous spender of one credit", async db => {
  await seedUser(db, "owner-a", { monthlyRemaining: 1, storiesRemaining: 1 });
  const { c } = actual(db);
  const results = await Promise.all(Array.from({ length: 4 }, () => c.consumeStory("owner-a", {}, db)));
  assert.equal(results.filter(x => x.ok).length, 1);
  assert.equal((await db.doc("users/owner-a").get()).data().monthlyRemaining, 0);
  assert.equal((await db.doc("users/owner-a/billing/ledger").get()).data().monthlyRemaining, 0);
});

emuTest("actual idempotency reuses matching key, rejects changed request and different owner", async db => {
  await seedUser(db, "owner-a", { starterCredits: 3 }); await seedUser(db, "owner-b", { starterCredits: 3 });
  const { c } = actual(db); const options = { idempotencyKey: "synthetic-key", jobId: "synthetic-job", requestFingerprint: "fingerprint-a" };
  const results = await Promise.all([c.consumeStory("owner-a", {}, db, options), c.consumeStory("owner-a", {}, db, options)]);
  assert.equal(results.filter(x => x.reused).length, 1);
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 2);
  await assert.rejects(c.consumeStory("owner-a", {}, db, { ...options, requestFingerprint: "changed" }), /REQUEST_MISMATCH/);
  await assert.rejects(c.consumeStory("owner-b", {}, db, options), /OWNER_MISMATCH/);
});

emuTest("actual consumption initializes a missing billing ledger from existing user credits", async db => {
  await seedUser(db, "owner-a", { monthlyRemaining: 3, storiesRemaining: 3 }, false);
  const { c } = actual(db); assert.equal((await c.consumeStory("owner-a", {}, db)).ok, true);
  const ledger = (await db.doc("users/owner-a/billing/ledger").get()).data();
  assert.equal(ledger.monthlyRemaining, 2, "missing ledger must retain user balance; increment(-1) on absent field writes -1");
});

emuTest("actual refunds restore every supported bucket exactly once under duplicate calls", async db => {
  const { c } = actual(db, { STAGING_TEST_CREDITS_ENABLED: true });
  for (const bucket of ["monthlyRemaining", "starterCredits", "bonusCredits", "stagingTestCredits", "oneOff"]) {
    const uid = `owner-${bucket}`; const initial = bucket === "oneOff" ? { oneOffAvailable: false } : { [bucket]: 0, storiesRemaining: 0, extraStoryCredits: 0 };
    await seedUser(db, uid, initial);
    await Promise.all([c.refundStory(uid, bucket, db, `job-${bucket}`), c.refundStory(uid, bucket, db, `job-${bucket}`)]);
    const user = (await db.doc(`users/${uid}`).get()).data();
    assert.equal(bucket === "oneOff" ? user.oneOffAvailable : user[bucket], bucket === "oneOff" ? true : 1);
    assert.equal((await db.collection("creditRefunds").where("uid", "==", uid).get()).size, 1);
  }
});

emuTest("actual worker safety, quality and timeout failures refund and mark terminal jobs", async db => {
  for (const error of ["SAFETY_FILTER", "QUALITY_GATE_FAILED", "SERVER_TIMEOUT", "STORY_BUDGET_INFEASIBLE", "STORY_COST_LIMIT", "STORY_MONTHLY_COST_LIMIT"]) {
    const uid = `owner-${error}`, jobId = `job-${error}`;
    await seedUser(db, uid, { starterCredits: 0 });
    const payload = { storyInputs: { name: "synthetic" }, pipeline: { mode: "sleepy" } };
    await db.doc(`jobs/${jobId}`).set({ uid, consumed: "starterCredits", status: "running", workerId: "operations-worker", leaseUntil: Date.now() + 60000, payload });
    const { c } = actual(db, { claimFirestoreJob: async () => ({ claimed: true, data: { uid, consumed: "starterCredits", payload } }), runStoryPipeline: async () => { throw Error(error); } });
    assert.equal(await c.processFirestoreJob(jobId, db), false);
    const job = (await db.doc(`jobs/${jobId}`).get()).data();
    assert.equal(job.status, "failed"); assert.ok(job.refundedAt);
    assert.equal((await db.doc(`users/${uid}`).get()).data().starterCredits, 1);
  }
});

emuTest("actual sweeper retries transient refund failure and cannot refund twice", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  await db.doc("jobs/stale-a").set({ uid: "owner-a", consumed: "starterCredits", status: "pending", createdAt: 1, environment: "production" });
  const { c } = actual(db); const refund = c.refundStory; let attempts = 0;
  c.refundStory = async (...args) => { if (++attempts === 1) throw Error("synthetic transient Firestore failure"); return refund(...args); };
  await c.sweepStalePendingJobs(); let job = (await db.doc("jobs/stale-a").get()).data();
  assert.equal(job.status, "refundPending"); assert.equal(job.refundedAt, undefined);
  assert.ok(job.nextRecoveryAt > Date.now(), "failed recovery persists bounded backoff");
  await db.doc("jobs/stale-a").update({ nextRecoveryAt: Date.now() - 1 });
  await c.sweepStalePendingJobs(); job = (await db.doc("jobs/stale-a").get()).data();
  assert.equal(job.status, "failed"); assert.ok(job.refundedAt);
  await c.sweepStalePendingJobs(); assert.equal(attempts, 2);
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 1);
});

emuTest("actual sweeper respects a current worker lease", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  await db.doc("jobs/leased-a").set({ uid: "owner-a", consumed: "starterCredits", status: "running", createdAt: 1, leaseUntil: Date.now() + 60000 });
  const { c } = actual(db); await c.sweepStalePendingJobs();
  assert.equal((await db.doc("jobs/leased-a").get()).data().status, "running");
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 0);
});

emuTest("staging sweeper never refunds a production environment job", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  await db.doc("jobs/production-a").set({ uid: "owner-a", consumed: "starterCredits", status: "pending", createdAt: 1, environment: "production" });
  const { c } = actual(db, { RUNTIME_ENVIRONMENT: "staging" }); await c.sweepStalePendingJobs();
  assert.equal((await db.doc("jobs/production-a").get()).data().status, "pending", "sweeper must filter environment before claiming");
});

async function deletion(db, uid, overrides = {}) {
  let deletedAuth = false;
  const { handler } = captureRoute('app.delete("/api/account"', {
    FieldValue, getFirestoreDb: () => db, invalidateProfile: () => {},
    getFirebaseAdminInstance: () => ({ deleteUser: async value => { assert.equal(value, uid); deletedAuth = true; } }),
    cancelSubscription: async () => { throw Error("NO_PAYMENT_ALLOWED"); }, ...overrides });
  const res = response(); await handler({ authUser: { uid, auth_time: Math.floor(Date.now() / 1000) } }, res);
  return { res, deletedAuth };
}

emuTest("actual deletion paginates 501 owned jobs and preserves another user's records", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 }); await seedUser(db, "owner-b", { starterCredits: 2 });
  for (let start = 0; start < 501; start += 400) {
    const batch = db.batch(); for (let i = start; i < Math.min(start + 400, 501); i++) batch.set(db.doc(`jobs/a-${i}`), { uid: "owner-a", payload: "synthetic" }); await batch.commit();
  }
  await db.doc("jobs/b-private").set({ uid: "owner-b", payload: "other user" });
  for (const collection of ["storyIdempotency", "creditRefunds", "financialLedger", "googlePlayPurchaseTokens"]) await db.doc(`${collection}/a-record`).set({ uid: "owner-a" });
  const { res, deletedAuth } = await deletion(db, "owner-a"); assert.equal(res.code, 200); assert.equal(deletedAuth, true);
  assert.equal((await db.collection("jobs").where("uid", "==", "owner-a").get()).size, 0);
  assert.equal((await db.doc("users/owner-a").get()).exists, false);
  assert.equal((await db.doc("users/owner-a/billing/ledger").get()).exists, false);
  assert.equal((await db.doc("jobs/b-private").get()).exists, true);
  assert.equal((await db.doc("users/owner-b").get()).exists, true);
});

emuTest("actual deletion removes nested child profiles and everlasting thread data", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  const child = "users/owner-a/children/child-a", thread = `${child}/everlastingThread/current`;
  await db.doc(child).set({ name: "synthetic child" }); await db.doc(thread).set({ canon: "synthetic personal canon" });
  const { res } = await deletion(db, "owner-a"); assert.equal(res.code, 200);
  assert.equal((await db.doc(thread).get()).exists, false, "Firestore parent deletion does not recursively remove child threads");
  assert.equal((await db.doc(child).get()).exists, false);
});

emuTest("actual deletion removes owned Google Play entitlement events", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  await db.doc("googlePlayEntitlements/a-event").set({ uid: "owner-a", orderId: "synthetic-order" });
  const tokenHash = crypto.createHash("sha256").update("synthetic-token").digest("hex");
  for (const collection of ["googlePlayPurchaseTokens", "googlePlayOrders"]) {
    await db.doc(`${collection}/a-barrier`).set({ uid: "owner-a", environment: "production", tokenHash,
      packageName: "com.saintangelsstories.app", productId: "monthly_subscription_599", purchaseToken: "synthetic-private-token",
      orderId: "synthetic-order", accountId: "synthetic-account", childName: "synthetic-child", state: "revoked" });
    await db.doc(`${collection}/b-private`).set({ uid: "owner-b", purchaseToken: "other-private-token" });
  }
  const { res } = await deletion(db, "owner-a"); assert.equal(res.code, 200);
  assert.equal((await db.doc("googlePlayEntitlements/a-event").get()).exists, false, "owned entitlement event is outside current deletion collection list");
  for (const collection of ["googlePlayPurchaseTokens", "googlePlayOrders"]) {
    const marker = (await db.doc(`${collection}/a-barrier`).get()).data();
    assert.deepEqual(Object.keys(marker).sort(), ["uid", "environment", "accountDeleted", "retiredAt", "tokenHash", "packageName", "productId"].sort());
    assert.equal(marker.uid, null); assert.equal(marker.accountDeleted, true); assert.equal(marker.tokenHash, tokenHash);
    assert.equal((await db.collection(collection).where("uid", "==", "owner-a").get()).size, 0);
    assert.equal((await db.doc(`${collection}/b-private`).get()).data().purchaseToken, "other-private-token");
  }
});

emuTest("actual deletion payment failure preserves Auth and data for retry without a payment call", async db => {
  await seedUser(db, "owner-a", { subscriptionId: "synthetic-subscription" });
  const { res, deletedAuth } = await deletion(db, "owner-a");
  assert.equal(res.code, 503); assert.equal(deletedAuth, false);
  assert.equal((await db.doc("users/owner-a").get()).exists, true);
  assert.equal((await db.doc("accountDeletions/owner-a").get()).data().status, "retry_required");
});

test.after(async () => {
  if (rulesEnv) await rulesEnv.cleanup();
  if (adminDb) await adminDb.terminate();
});

test("LOCAL structured logger drops child text, UID, payload and tokens and emits monitoring event", () => {
  const lines = [];
  const log = vm.runInNewContext(`(${functionSource("logEvent")})`, { console: { log: line => lines.push(JSON.parse(line)) }, Date });
  const jobId = "00000000-0000-4000-8000-000000000001";
  log(`[REFUND] job=${jobId} uid=secret-owner FAILED: child Alice token=Bearer-secret`, { uid: "secret-owner", token: "secret", story: "private" });
  log("refund_pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED", durationMs: 12, name: "Alice" });
  assert.equal(lines[0].event, "refund.pending"); assert.equal(lines[1].errorCode, "REFUND_RETRY_REQUIRED");
  assert.equal(lines[0].status, "refundPending"); assert.equal(lines[1].status, "refundPending");
  assert.equal(lines[1].severity, "ERROR"); assert.equal(lines[1].jobId, jobId);
  for (const errorCode of ["STORY_BUDGET_INFEASIBLE", "STORY_MONTHLY_COST_LIMIT", "STORY_COST_BLOCKED", "STORY_USAGE_ENVELOPE_EXCEEDED"]) {
    log("[JOBS] generation failed", { jobId, errorCode, child: "Alice" });
    assert.equal(lines.at(-1).errorCode, errorCode); assert.equal(lines.at(-1).jobId, jobId);
  }
  log("[JOBS] generation failed", { jobId, errorCode: "Alice private secret", payload: "private" });
  assert.equal(lines.at(-1).errorCode, undefined);
  assert.doesNotMatch(JSON.stringify(lines), /Alice|secret|private|uid|Bearer/);
});

emuTest("missing and partial paid ledgers initialize every chosen bucket and synchronize aliases", async db => {
  for (const bucket of ["monthlyRemaining", "starterCredits", "bonusCredits"]) {
    for (const partial of [false, true]) {
      const uid = `${bucket}-${partial}`;
      await seedUser(db, uid, { [bucket]: 3, ...(bucket === "monthlyRemaining" ? { storiesRemaining: 3 } : {}), ...(bucket === "bonusCredits" ? { extraStoryCredits: 3 } : {}) }, false);
      if (partial) await db.doc(`users/${uid}/billing/ledger`).set({ uid, unrelated: 10 });
      const { c } = actual(db); assert.equal((await c.consumeStory(uid, {}, db)).ok, true);
      const ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
      assert.equal(ledger[bucket], 2); assert.equal((await db.doc(`users/${uid}`).get()).data()[bucket], 2);
    }
  }
});

emuTest("orphan debit crash intent is durable, refund retryable and idempotent", async db => {
  await seedUser(db, "owner-a", { starterCredits: 2 });
  const { c } = actual(db); const options = { idempotencyKey: "crash-key", jobId: "crash-job", requestFingerprint: "same" };
  await c.consumeStory("owner-a", {}, db, options);
  const intent = db.doc("storyCreditIntents/crash-job");
  assert.equal((await intent.get()).data().status, "consumed");
  await intent.update({ createdAt: 1 });
  const refund = c.refundStory; let attempts = 0;
  c.refundStory = async (...args) => { if (++attempts === 1) throw Error("synthetic transient"); return refund(...args); };
  await c.sweepStalePendingJobs(); assert.equal((await intent.get()).data().status, "refundPending");
  assert.ok((await intent.get()).data().nextRecoveryAt > Date.now());
  await intent.update({ nextRecoveryAt: Date.now() - 1 });
  await c.sweepStalePendingJobs(); await c.sweepStalePendingJobs();
  assert.equal((await intent.get()).data().status, "refunded");
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 2); assert.equal(attempts, 2);
});

emuTest("deletion tombstone prevents new debit, worker generation, child save and refund resurrection", async db => {
  await seedUser(db, "owner-a", { starterCredits: 1 }); await db.doc("accountDeletions/owner-a").set({ status: "in_progress" });
  const { c } = actual(db); await assert.rejects(c.consumeStory("owner-a", {}, db), /ACCOUNT_DELETING/);
  await db.doc("users/owner-a").delete(); await c.refundStory("owner-a", "starterCredits", db, "deleted-job");
  assert.equal((await db.doc("users/owner-a").get()).exists, false);
  const claim = vm.runInContext(`(${functionSource("claimFirestoreJob")})`, c);
  await db.doc("jobs/deleting-job").set({ uid: "owner-a", status: "pending", environment: "production" });
  assert.equal((await claim("deleting-job", db)).reason, "deleted");
});

emuTest("deletion removes descendants with missing parents and retries recursive failures before Auth", async db => {
  const orphan = "users/owner-a/children/missing/everlastingThread/current";
  await db.doc(orphan).set({ privateCanon: "synthetic" });
  const recursive = db.recursiveDelete.bind(db); let attempts = 0;
  db.recursiveDelete = async (...args) => { if (++attempts === 1) throw Error("synthetic subtree failure"); return recursive(...args); };
  try {
    const first = await deletion(db, "owner-a"); assert.equal(first.res.code, 503); assert.equal(first.deletedAuth, false);
    assert.equal((await db.doc("accountDeletions/owner-a").get()).data().status, "retry_required");
    const second = await deletion(db, "owner-a"); assert.equal(second.res.code, 200); assert.equal(second.deletedAuth, true);
    assert.equal((await db.doc(orphan).get()).exists, false);
  } finally { db.recursiveDelete = recursive; }
});

emuTest("staging claims and direct refund reject production and legacy jobs", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  const { c } = actual(db, { RUNTIME_ENVIRONMENT: "staging" });
  const claim = vm.runInContext(`(${functionSource("claimFirestoreJob")})`, c);
  for (const environment of ["production", null]) {
    const id = `isolation-${environment}`;
    await db.doc(`jobs/${id}`).set({ uid: "owner-a", status: "pending", consumed: "starterCredits", ...(environment ? { environment } : {}) });
    assert.equal((await claim(id, db)).reason, "environment");
    await assert.rejects(c.refundStory("owner-a", "starterCredits", db, id), /ENVIRONMENT_MISMATCH/);
  }
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 0);
});

emuTest("sweeper rechecks environment on fresh transaction snapshot after query race", async db => {
  await seedUser(db, "owner-a", { starterCredits: 0 });
  const ref = db.doc("jobs/environment-race");
  await ref.set({ uid: "owner-a", status: "pending", consumed: "starterCredits", createdAt: 1, environment: "production" });
  const transaction = db.runTransaction.bind(db); let switched = false;
  db.runTransaction = async (callback, options) => {
    if (!switched) { switched = true; await ref.update({ environment: "staging" }); }
    return transaction(callback, options);
  };
  try { const { c } = actual(db); await c.sweepStalePendingJobs(); }
  finally { db.runTransaction = transaction; }
  const job = (await ref.get()).data(); assert.equal(job.status, "pending"); assert.equal(job.environment, "staging");
  assert.equal((await db.doc("users/owner-a").get()).data().starterCredits, 0);
});

emuTest("actual concurrent proportional subscription refunds commit one cumulative audit and preserve unrelated credits", async db => {
  const uid = "financial-owner", packageName = "com.saintangelsstories.app", orderId = "GPA.EMULATOR..0", purchaseToken = "LOCAL_EMULATOR_PURCHASE";
  await seedUser(db, uid, { monthlyRemaining: 0, starterCredits: 6, bonusCredits: 8, testCredits: 5 });
  let events = [{ createTime: "2026-12-28T00:00:01Z", processTime: "2026-12-28T00:01:01Z", state: "PROCESSED_SUCCESSFULLY", refundDetails: { total: { currencyCode: "GBP", units: "5", nanos: 0 } } }];
  const playApi = {
    getSubscription: async () => ({ subscriptionState: "SUBSCRIPTION_STATE_ACTIVE", acknowledgementState: "ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED", lineItems: [{ productId: "monthly_subscription_599", latestSuccessfulOrderId: orderId, expiryTime: "2098-01-01T00:00:00Z" }] }),
    getOrder: async () => ({ orderId, purchaseToken, state: "PARTIALLY_REFUNDED", lineItems: [{ productId: "monthly_subscription_599" }], total: { currencyCode: "GBP", units: "10", nanos: 0 }, orderHistory: { partialRefundEvents: events } }),
  };
  const verify = () => verifyAndGrantPurchase({ db, uid, packageName, productId: "monthly_subscription_599", purchaseToken, purchaseType: "subscription", playApi, environment: "production" });
  await verify();
  await db.doc(`users/${uid}/billing/ledger`).update({ monthlyRemaining: 17 });
  await db.doc(`users/${uid}`).update({ monthlyRemaining: 17 });
  const refund = (full = false) => processRtdnPurchase({ db, packageName, environment: "production", playApi,
    classified: { kind: "voided", purchaseToken, orderId, productType: 1, refundType: full ? 1 : 2 } });
  await Promise.all(Array.from({ length: 4 }, () => refund()));
  let ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
  assert.equal(ledger.monthlyRemaining, 9); assert.equal(ledger.starterCredits, 6); assert.equal(ledger.bonusCredits, 8); assert.equal(ledger.testCredits, 5);
  assert.equal((await db.collection("googlePlayReconciliation").get()).size, 1);
  events = [...events, { createTime: "2026-12-28T00:00:02Z", processTime: "2026-12-28T00:01:02Z", state: "PROCESSED_SUCCESSFULLY", refundDetails: { total: { currencyCode: "GBP", units: "2", nanos: 500000000 } } }];
  await Promise.all(Array.from({ length: 4 }, () => refund()));
  assert.equal((await db.doc(`users/${uid}/billing/ledger`).get()).data().monthlyRemaining, 5);
  await Promise.all(Array.from({ length: 4 }, () => refund(true)));
  ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
  assert.equal(ledger.monthlyRemaining, 0); assert.equal(ledger.bonusCredits, 8); assert.equal(ledger.starterCredits, 6); assert.equal(ledger.testCredits, 5);
  await assert.rejects(verify(), /PURCHASE_REVOKED/);
  const order = (await googlePlayOrderRef(db, "production", packageName, orderId).get()).data();
  assert.equal(order.refundUnusedBasis, 17); assert.equal(order.state, "revoked");
});

emuTest("actual historic starter refund deterministically migrates pooled credits once without reclaiming unrelated balances", async db => {
  const uid = "historic-owner", packageName = "com.saintangelsstories.app", orderId = "GPA.EMULATOR.A", purchaseToken = "LOCAL_HISTORIC_PURCHASE";
  await seedUser(db, uid, { starterCredits: 0, bonusCredits: 7, testCredits: 5, monthlyRemaining: 9 });
  const playApi = { getProduct: async () => ({ productId: "starter_3_stories_099", orderId, purchaseState: 0, consumptionState: 1, quantity: 1, refundableQuantity: 1 }) };
  await verifyAndGrantPurchase({ db, uid, packageName, productId: "starter_3_stories_099", purchaseToken, purchaseType: "topup", playApi, environment: "production" });
  await db.doc(`users/${uid}/billing/ledger`).update({ starterAllocations: [], starterCredits: 4 });
  await db.doc(`users/${uid}`).update({ starterCredits: 4 });
  const second = purchaseTokenHash("LOCAL_HISTORIC_SECOND");
  await db.doc(`googlePlayPurchaseTokens/${second}`).set({ uid, tokenHash: second, environment: "production", packageName, productId: "starter_3_stories_099", purchaseType: "topup", lastSuccessfulOrderId: "GPA.EMULATOR.Z", originalGrant: 3 });
  const refund = () => processRtdnPurchase({ db, packageName, environment: "production", playApi,
    classified: { kind: "voided", purchaseToken, orderId, productType: 2, refundType: 1 } });
  await Promise.all(Array.from({ length: 4 }, refund));
  const ledger = (await db.doc(`users/${uid}/billing/ledger`).get()).data();
  assert.equal(ledger.starterCredits, 2); assert.equal(ledger.bonusCredits, 7); assert.equal(ledger.testCredits, 5); assert.equal(ledger.monthlyRemaining, 9);
  assert.deepEqual(ledger.starterAllocations.map(row => [row.orderId, row.remaining]), [[orderId, 0], ["GPA.EMULATOR.Z", 2]]);
  assert.equal(ledger.starterAllocationMigration.historicalUsageInferred, false);
  assert.equal((await db.collection("googlePlayReconciliation").get()).size, 1);
});
