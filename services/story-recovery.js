import crypto from "node:crypto";
import { SHARD_COUNT, recoveryShardFor } from "./job-shards.js";

export const RECOVERY_SHARD_COUNT = SHARD_COUNT;
export { recoveryShardFor };

const JOB_STATES = ["pending", "running", "refundPending", "failed"];
const INTENT_STATES = ["consumed", "attached", "refundPending"];
const DEFAULTS = Object.freeze({ pageSize: 25, maxPages: 2, maxShards: 8, staleMs: 600_000,
  workLeaseMs: 120_000, maxRunMs: 90_000, retryDelayMs: 30_000, migrateLegacy: false });
function validId(id) { return typeof id === "string" && id.length > 0 && id.length <= 256 && !id.includes("/"); }
function sameEnvironment(data, environment) { return (data.environment || "production") === environment; }
function shardValid(value) { return Number.isInteger(value) && value >= 0 && value < RECOVERY_SHARD_COUNT; }
function owns(data, token, now) { return data.recoveryOwner === token && Number(data.recoveryLeaseUntil || 0) > now; }
function active(data, now) {
  return Number(data.recoveryLeaseUntil || 0) > now || Number(data.refundLeaseUntil || 0) > now ||
    (data.status === "running" && Number(data.leaseUntil || 0) > now);
}

/** No HTTP, credentials, network clients, startup work or timers are created here.
 * The caller authenticates OIDC, selects the environment and awaits all work.
 */
export function createStoryRecoveryExecutor({ db, environment, processFirestoreJob, refundStory,
  releaseGenerationLock = async () => {}, dispatchPendingJob = null, clock = Date.now,
  tokenFactory = () => crypto.randomUUID(), config = {}, jobsCollection = "jobs" } = {}) {
  if (!db?.runTransaction || !["staging", "production"].includes(environment) ||
      typeof processFirestoreJob !== "function" || typeof refundStory !== "function") throw new Error("RECOVERY_UNCONFIGURED");
  const cfg = { ...DEFAULTS, ...config };
  for (const [key, max] of [["pageSize", 100], ["maxPages", 10], ["maxShards", 8], ["maxRunMs", 100_000]]) {
    if (!Number.isInteger(cfg[key]) || cfg[key] < 1 || cfg[key] > max) throw new Error(`RECOVERY_INVALID_${key}`);
  }
  for (const key of ["staleMs", "retryDelayMs"]) if (!Number.isFinite(cfg[key]) || cfg[key] < 0) throw new Error(`RECOVERY_INVALID_${key}`);
  if (!Number.isFinite(cfg.workLeaseMs) || cfg.workLeaseMs < cfg.maxRunMs + 5_000 || cfg.workLeaseMs > 600_000) throw new Error("RECOVERY_INVALID_workLeaseMs");
  if (typeof cfg.migrateLegacy !== "boolean") throw new Error("RECOVERY_INVALID_migrateLegacy");
  const collection = kind => db.collection(kind === "jobs" ? jobsCollection : "storyCreditIntents");
  const archiveRef = id => db.collection("storyTerminalFailures").doc(`${environment}_${id}`);
  const tombstone = uid => db.collection("accountDeletions").doc(uid);
  const refundRef = id => db.collection("creditRefunds").doc(id);
  const jobRef = id => db.collection(jobsCollection).doc(id);

  async function claim(ref, kind, shard, token, force = false) {
    return db.runTransaction(async tx => {
      const snap = await tx.get(ref);
      if (!snap.exists) return null;
      const d = snap.data();
      if (!sameEnvironment(d, environment) || d.recoveryShard !== shard || !validId(d.uid) || active(d, clock())) return null;
      if ((await tx.get(tombstone(d.uid))).exists) return null;
      const id = kind === "jobs" ? snap.id : d.jobId;
      if (!validId(id) || recoveryShardFor(id) !== shard || (kind !== "jobs" && id !== snap.id)) return null;
      if (!(kind === "jobs" ? JOB_STATES : INTENT_STATES).includes(d.status)) return null;
      if (force && !d.acceptedResult) return null;
      if (!force && (Number(d.nextRecoveryAt || 0) > clock() ||
          (d.status !== "refundPending" && Number(d.createdAt || 0) > clock() - cfg.staleMs))) return null;
      const linked = await tx.get(kind === "jobs" ? db.collection("storyCreditIntents").doc(id) : jobRef(id));
      if (kind !== "jobs" && linked.exists) return null; // The authoritative job owns recovery.
      if (kind === "jobs" && linked.exists && (!sameEnvironment(linked.data(), environment) ||
          linked.data().uid !== d.uid || linked.data().consumed !== d.consumed)) return null;
      const refunded = await tx.get(refundRef(id));
      if (refunded.exists && (refunded.data().uid !== d.uid || refunded.data().consumed !== d.consumed)) throw new Error("RECOVERY_REFUND_OWNER_MISMATCH");
      if (d.acceptedResult && (refunded.exists || d.refundedAt || linked.data()?.status === "refunded")) throw new Error("RECOVERY_ACCEPTED_REFUND_CONFLICT");
      // Terminal archived failures are harmless. Failed records without a durable
      // refund ledger remain recoverable even if an older writer set refundedAt.
      if (d.recoveryArchived === true && !d.acceptedResult && (!d.consumed || refunded.exists)) return null;
      const update = { recoveryOwner: token, recoveryLeaseUntil: clock() + cfg.workLeaseMs,
        recoveryAttempts: Number(d.recoveryAttempts || 0) + 1, recoveryLastAttemptAt: clock() };
      if (!d.acceptedResult) Object.assign(update, { status: "refundPending", refundLeaseUntil: clock() + cfg.workLeaseMs });
      tx.update(ref, update);
      return { id, data: { ...d, ...update }, kind, ref, token };
    });
  }

  async function recordFailure(work) {
    // A failed write leaves the previous durable state/lease for expiry and a
    // later invocation. Never acknowledge that outage as successful recovery.
    await db.runTransaction(async tx => {
      const snap = await tx.get(work.ref);
      if (!snap.exists) return;
      const d = snap.data();
      if (!sameEnvironment(d, environment) || !owns(d, work.token, clock()) ||
          (await tx.get(tombstone(d.uid))).exists) return;
      if (d.status === "done") {
        const archive = await tx.get(archiveRef(work.id));
        tx.update(work.ref, { recoveryOwner: null, recoveryLeaseUntil: null });
        if (archive.exists) tx.update(archiveRef(work.id), { state: "finalized", replayPolicy: "none", updatedAt: clock() });
        return;
      }
      const accepted = !!d.acceptedResult;
      tx.update(work.ref, { recoveryOwner: null, recoveryLeaseUntil: null, refundLeaseUntil: null,
        nextRecoveryAt: clock() + cfg.retryDelayMs, recoveryLastError: accepted ? "FINALIZATION_RETRY_REQUIRED" : "REFUND_RETRY_REQUIRED" });
      tx.set(archiveRef(work.id), { jobId: work.id, uid: d.uid, environment, recoveryShard: d.recoveryShard,
        state: accepted ? "finalization_pending" : "refund_pending", attempts: d.recoveryAttempts,
        replayPolicy: accepted ? "accepted_checkpoint_only" : "refund_only", updatedAt: clock() }, { merge: true });
    });
  }

  async function finishRefund(work) {
    return db.runTransaction(async tx => {
      const snap = await tx.get(work.ref);
      if (!snap.exists) return "harmless";
      const d = snap.data();
      if (!sameEnvironment(d, environment) || !owns(d, work.token, clock())) throw new Error("RECOVERY_LEASE_LOST");
      if ((await tx.get(tombstone(d.uid))).exists) return "harmless";
      const linked = await tx.get(work.kind === "jobs" ? db.collection("storyCreditIntents").doc(work.id) : jobRef(work.id));
      if (work.kind !== "jobs" && linked.exists) throw new Error("RECOVERY_ORPHAN_CHANGED");
      if (work.kind === "jobs" && linked.exists && (!sameEnvironment(linked.data(), environment) || linked.data().uid !== d.uid)) throw new Error("RECOVERY_ENVIRONMENT_CHANGED");
      if (d.acceptedResult || d.status === "done" || (d.status === "running" && Number(d.leaseUntil || 0) > clock())) throw new Error("RECOVERY_FINALIZATION_PENDING");
      const refund = await tx.get(refundRef(work.id));
      const marker = refund.data();
      const suppressed = !!d.consumed && marker?.disposition === "suppressed";
      if (d.consumed && (!refund.exists || marker.uid !== d.uid || marker.consumed !== d.consumed ||
          (!suppressed && !marker.refundedAt))) throw new Error("RECOVERY_REFUND_UNCONFIRMED");
      const archive = suppressed ? await tx.get(archiveRef(work.id)) : null;
      const now = clock();
      const disposition = suppressed ? { refundDisposition: "suppressed", disposedAt: marker.disposedAt || now,
        ...(marker.reason ? { refundReason: marker.reason } : {}) } : {};
      tx.update(work.ref, { status: suppressed ? "refund_suppressed" : work.kind === "jobs" ? "failed" : "refunded", recoveryArchived: true,
        completedAt: now, ...disposition, ...(suppressed ? (d.refundedAt !== undefined ? { refundedAt: null } : {})
          : d.consumed ? { refundedAt: marker.refundedAt } : {}),
        recoveryOwner: null, recoveryLeaseUntil: null, refundLeaseUntil: null, nextRecoveryAt: null, recoveryLastError: null });
      if (suppressed && work.kind === "jobs" && linked.exists) tx.update(linked.ref, {
        status: "refund_suppressed", ...disposition, ...(linked.data().refundedAt !== undefined ? { refundedAt: null } : {}) });
      tx.set(archiveRef(work.id), { jobId: work.id, uid: d.uid, environment, recoveryShard: d.recoveryShard,
        state: suppressed ? "refund_suppressed" : d.consumed ? "refunded" : "no_debit", ...disposition,
        ...(archive?.data()?.refundedAt !== undefined ? { refundedAt: null } : {}), replayPolicy: "fresh_authorized_request_and_new_debit_required",
        reason: "story_terminal_failure", attempts: d.recoveryAttempts, updatedAt: now }, { merge: true });
      return suppressed ? "suppressed" : d.consumed ? "refunded" : "archived";
    });
  }

  async function execute(work, deadlineAt) {
    if (work.data.acceptedResult) {
      // Parent MUST make recoveryOnly atomic in claimFirestoreJob. This guard
      // prevents a checkpoint deleted after our claim from generating new prose.
      await processFirestoreJob(work.id, db, { deadlineAt, recoveryOnly: true, recoveryLeaseOwner: work.token });
      const outcome = await db.runTransaction(async tx => {
        const snap = await tx.get(work.ref);
        if (!snap.exists) return "harmless";
        const d = snap.data();
        if (!sameEnvironment(d, environment)) throw new Error("RECOVERY_ENVIRONMENT_CHANGED");
        if ((await tx.get(tombstone(d.uid))).exists) return "harmless";
        if (d.status !== "done") throw new Error("RECOVERY_FINALIZATION_INCOMPLETE");
        if (!owns(d, work.token, clock())) throw new Error("RECOVERY_LEASE_LOST");
        const archived = await tx.get(archiveRef(work.id));
        tx.update(work.ref, { recoveryOwner: null, recoveryLeaseUntil: null, nextRecoveryAt: null, recoveryLastError: null });
        if (archived.exists) tx.update(archiveRef(work.id), { state: "finalized", replayPolicy: "none", updatedAt: clock() });
        return "finalized";
      });
      return outcome;
    }
    if (work.data.consumed) await refundStory(work.data.uid, work.data.consumed, db, work.id);
    const outcome = await finishRefund(work);
    if (outcome === "refunded" || outcome === "suppressed" || outcome === "archived") await releaseGenerationLock(work.data.uid, work.id, db);
    return outcome;
  }

  async function migratePage(shard, state, key, kind, deadlineAt) {
    // Migration is opt-in and partitioned by lexical document-ID ranges, not a
    // timestamp/global cursor. The last partition includes non-ASCII IDs.
    // '/' cannot be a standalone Firestore document ID. Adjacent ranges use
    // the same next-valid boundary so coverage remains contiguous.
    const boundary = value => value === 47 ? "0" : String.fromCharCode(value);
    const lower = shard === 0 ? "" : boundary(shard * 2 + 1);
    const upper = shard === 63 ? null : boundary((shard + 1) * 2 + 1);
    let query = collection(kind).orderBy("__name__").limit(cfg.pageSize);
    if (state[key]) query = query.startAfter(state[key]);
    else if (lower) query = query.startAt(lower);
    if (upper) query = query.endBefore(upper);
    const page = await query.get();
    let changed = 0;
    for (const item of page.docs) {
      if (clock() >= deadlineAt - 1_000) return { changed, scanned: page.docs.length, exhausted: true };
      const updated = await db.runTransaction(async tx => {
        const snap = await tx.get(item.ref);
        if (!snap.exists) return false;
        const d = snap.data();
        if (!sameEnvironment(d, environment) || !validId(d.uid)) return false;
        if ((await tx.get(tombstone(d.uid))).exists) return false;
        if (d.recoveryShard === recoveryShardFor(item.id) && d.environment === environment) return false;
        tx.update(item.ref, { recoveryShard: recoveryShardFor(item.id), environment });
        return true;
      });
      if (updated) changed++;
      state[key] = item.id;
    }
    state[key] = page.docs.length === cfg.pageSize ? page.docs.at(-1).id : null;
    return { changed, scanned: page.docs.length };
  }

  async function run({ shards, deadlineAt = clock() + cfg.maxRunMs } = {}) {
    if (!Array.isArray(shards) || shards.length < 1 || shards.length > cfg.maxShards ||
        new Set(shards).size !== shards.length || shards.some(s => !shardValid(s))) throw new Error("RECOVERY_INVALID_SHARDS");
    if (!Number.isFinite(deadlineAt)) throw new Error("RECOVERY_INVALID_DEADLINE");
    deadlineAt = Math.min(deadlineAt, clock() + cfg.maxRunMs);
    const result = { scanned: 0, claimed: 0, refunded: 0, suppressed: 0, archived: 0, finalized: 0, harmless: 0, failed: 0,
      migrated: 0, busyShards: 0, completedShards: 0, retryable: false, budgetExhausted: false };
    for (const shard of shards) {
      if (clock() >= deadlineAt - 1_000) { result.budgetExhausted = result.retryable = true; break; }
      const token = tokenFactory();
      const leaseRef = db.collection("storyRecoveryShards").doc(`${environment}-${shard}`);
      let state;
      try {
        state = await db.runTransaction(async tx => {
          const snap = await tx.get(leaseRef);
          const current = snap.exists ? snap.data() : {};
          if (Number(current.leaseUntil || 0) > clock()) return null;
          const next = { ...current, environment, shard, owner: token, leaseUntil: deadlineAt + 5_000 };
          tx.set(leaseRef, next);
          return next;
        });
        if (!state) { result.busyShards++; continue; }
        for (let page = 0; page < cfg.maxPages; page++) {
          for (const kind of ["jobs", "intents"]) {
            if (clock() >= deadlineAt - 1_000) { result.budgetExhausted = result.retryable = true; break; }
            const key = kind === "jobs" ? "jobCursor" : "intentCursor";
            let query = collection(kind).where("environment", "==", environment).where("recoveryShard", "==", shard)
              .where("status", "in", kind === "jobs" ? JOB_STATES : INTENT_STATES).orderBy("__name__").limit(cfg.pageSize);
            if (state[key]) query = query.startAfter(state[key]);
            const docs = await query.get();
            result.scanned += docs.docs.length;
            for (const doc of docs.docs) {
              if (clock() >= deadlineAt - 1_000) { result.budgetExhausted = result.retryable = true; break; }
              let work;
              try {
                work = await claim(doc.ref, kind, shard, token);
                if (work) {
                  result.claimed++;
                  const outcome = await execute(work, deadlineAt);
                  result[outcome]++;
                } else result.harmless++;
              } catch {
                result.failed++; result.retryable = true;
                if (work) await recordFailure(work).catch(() => {});
              }
              state[key] = doc.id;
            }
            if (!result.budgetExhausted && docs.docs.length < cfg.pageSize) state[key] = null;
          }
          if (result.budgetExhausted) break;
          if (cfg.migrateLegacy) for (const kind of ["jobs", "intents"]) {
            if (clock() >= deadlineAt - 1_000) { result.budgetExhausted = result.retryable = true; break; }
            const migrated = await migratePage(shard, state, `migration${kind}Cursor`, kind, deadlineAt);
            result.migrated += migrated.changed; result.scanned += migrated.scanned;
            if (migrated.exhausted) { result.budgetExhausted = result.retryable = true; break; }
          }
        }
        result.completedShards++;
      } catch { result.failed++; result.retryable = true; }
      finally {
        if (state) try {
          await db.runTransaction(async tx => {
            const fresh = await tx.get(leaseRef);
            if (!fresh.exists || fresh.data().owner !== token) return;
            tx.update(leaseRef, { jobCursor: state.jobCursor || null, intentCursor: state.intentCursor || null,
              migrationjobsCursor: state.migrationjobsCursor || null, migrationintentsCursor: state.migrationintentsCursor || null,
              owner: null, leaseUntil: null, updatedAt: clock() });
          });
        } catch { result.failed++; result.retryable = true; }
      }
    }
    return result;
  }

  async function replayTerminal({ jobId: id, deadlineAt = clock() + cfg.maxRunMs } = {}) {
    if (!validId(id)) throw new Error("RECOVERY_INVALID_ID");
    if (!Number.isFinite(deadlineAt)) throw new Error("RECOVERY_INVALID_DEADLINE");
    deadlineAt = Math.min(deadlineAt, clock() + cfg.maxRunMs);
    const token = tokenFactory();
    const snap = await jobRef(id).get();
    if (!snap.exists) return { replayed: false, reason: "missing" };
    const original = snap.data();
    if (!sameEnvironment(original, environment) || !shardValid(original.recoveryShard)) return { replayed: false, reason: "environment_or_unmigrated" };
    // Check credit ledger before any accepted/pending replay. A failed refunded
    // terminal job requires an entirely new authorized request and debit.
    const allow = await db.runTransaction(async tx => {
      const job = await tx.get(jobRef(id));
      if (!job.exists) return false;
      const d = job.data();
      if (!sameEnvironment(d, environment) || !validId(d.uid) || active(d, clock()) ||
          (await tx.get(tombstone(d.uid))).exists) return false;
      const refund = await tx.get(refundRef(id));
      const intent = await tx.get(db.collection("storyCreditIntents").doc(id));
      if (refund.exists || d.refundedAt || (intent.exists && (!sameEnvironment(intent.data(), environment) ||
          intent.data().uid !== d.uid || intent.data().consumed !== d.consumed || !INTENT_STATES.includes(intent.data().status)))) return false;
      if (!d.acceptedResult && (d.status !== "pending" || !d.consumed || !intent.exists || typeof dispatchPendingJob !== "function")) return false;
      if (d.status === "done") return false;
      return d.acceptedResult ? "accepted" : "pending";
    });
    if (!allow) return { replayed: false, reason: "unsafe_or_terminal" };
    if (allow === "accepted") {
      const work = await claim(jobRef(id), "jobs", original.recoveryShard, token, true);
      if (!work || !work.data.acceptedResult) {
        if (work) await recordFailure(work);
        return { replayed: false, reason: "changed" };
      }
      try { await execute(work, deadlineAt); return { replayed: true, kind: "accepted_checkpoint" }; }
      catch { await recordFailure(work).catch(() => {}); return { replayed: false, reason: "retry_required", retryable: true }; }
    }
    // Parent dispatch MUST transactionally repeat all replay guards before its
    // fresh named dispatch; never call createJob or consume/refund from here.
    const dispatched = await dispatchPendingJob(id, db, { deadlineAt, pendingOnly: true });
    return dispatched === true ? { replayed: true, kind: "pending_dispatch" }
      : { replayed: false, kind: "pending_dispatch", reason: "dispatch_not_confirmed", retryable: true };
  }
  return Object.freeze({ run, replayTerminal });
}

export async function runStoryRecovery({ shards, deadlineAt, ...options } = {}) {
  return createStoryRecoveryExecutor(options).run({ shards, deadlineAt });
}
