import { createHash } from "node:crypto";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";

export const SHARD_COUNT = 64;
const limits = RUNTIME_LIMITS.recoveryQueries;
const SPECS = Object.freeze({
  jobs: Object.freeze({ field: "status", states: ["pending", "running", "refundPending", "failed"], time: "createdAt", operator: "<" }),
  storyCreditIntents: Object.freeze({ field: "status", states: ["consumed", "attached", "refundPending"], time: "createdAt", operator: "<" }),
  googlePlayProviderActions: Object.freeze({ field: "state", states: ["pending", "in_flight"], time: "recoveryAt", operator: "<=" }),
});

// This is distribution, not an authorization boundary. Persist the result at
// creation on every job/intent/action. Never derive it from sequential time.
export function recoveryShardFor(id) {
  if (typeof id !== "string" || !id.length || id.length > 1024 || id !== id.trim() || id.includes("/")) throw new Error("RECOVERY_ID_INVALID");
  return createHash("sha256").update(id, "utf8").digest().readUInt32BE(0) % SHARD_COUNT;
}

function integer(value, min, max, code) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(code);
  return value;
}

function environmentValue(environment) {
  if (!["staging", "production"].includes(environment)) throw new Error("RECOVERY_ENVIRONMENT_INVALID");
  return environment;
}

function shardList(shards, maximum) {
  if (!Array.isArray(shards) || !shards.length || shards.length > maximum) throw new Error("RECOVERY_SHARDS_INVALID");
  shards.forEach(shard => integer(shard, 0, SHARD_COUNT - 1, "RECOVERY_SHARDS_INVALID"));
  if (new Set(shards).size !== shards.length) throw new Error("RECOVERY_SHARDS_INVALID");
  return [...shards];
}

async function boundedMap(items, concurrency, work) {
  const result = new Array(items.length);
  let next = 0;
  // Settle ALL already-started reads before rejecting. A caller must never
  // mistake a rejected promise for background work having stopped.
  let failure;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!failure) {
      const index = next++;
      if (index >= items.length) return;
      try { result[index] = await work(items[index]); }
      catch (error) { failure ||= error; }
    }
  }));
  if (failure) throw failure;
  return result;
}

function checkDocs(docs, environment, shard) {
  for (const doc of docs) {
    const data = doc.data();
    if (data.environment !== environment || data.recoveryShard !== shard || recoveryShardFor(doc.id) !== shard) {
      throw new Error("RECOVERY_QUERY_ISOLATION_MISMATCH");
    }
  }
  return docs;
}

/**
 * One recovery invocation: <=8 shards, <=4 simultaneous queries, <=100 reads
 * per shard and <=100 returned candidates. Call repeatedly with disjoint shard
 * groups to cover all 64; use a durable executor, NOT a request-lifetime timer.
 * Fresh transactional lease/tombstone/environment checks remain mandatory.
 */
export async function queryRecoveryCandidates({ db, collection = "jobs", environment, shards, cutoff,
  states, limit = 100, perShardLimit = 20, concurrency = limits.maxConcurrent } = {}) {
  environmentValue(environment);
  const selected = shardList(shards, limits.maxShardsPerRun);
  const spec = SPECS[collection];
  if (!spec) throw new Error("RECOVERY_COLLECTION_INVALID");
  if (!Number.isFinite(cutoff) || cutoff < 0) throw new Error("RECOVERY_CUTOFF_INVALID");
  integer(limit, 1, limits.maxResults, "RECOVERY_LIMIT_INVALID");
  integer(perShardLimit, 1, limits.maxPerShard, "RECOVERY_LIMIT_INVALID");
  integer(concurrency, 1, limits.maxConcurrent, "RECOVERY_CONCURRENCY_INVALID");
  states ||= spec.states;
  if (!Array.isArray(states) || !states.length || states.length > spec.states.length || new Set(states).size !== states.length || states.some(state => !spec.states.includes(state))) {
    throw new Error("RECOVERY_STATES_INVALID");
  }
  const queryLimit = Math.min(limit, perShardLimit);
  const groups = await boundedMap(selected, concurrency, async shard => {
    const snapshot = await db.collection(collection)
      .where("environment", "==", environment)
      .where("recoveryShard", "==", shard)
      .where(spec.field, "in", states)
      .where(spec.time, spec.operator, cutoff)
      .orderBy(spec.time, "asc")
      .limit(queryLimit).get();
    return checkDocs(snapshot.docs, environment, shard);
  });
  // Round-robin merge avoids one crowded shard consuming the whole run.
  const docs = [];
  for (let row = 0; row < queryLimit && docs.length < limit; row += 1) {
    for (const group of groups) {
      if (group[row]) docs.push(group[row]);
      if (docs.length === limit) break;
    }
  }
  return { docs, size: docs.length, scannedShards: selected, hasMore: groups.some(group => group.length === queryLimit) || groups.reduce((sum, group) => sum + group.length, 0) > docs.length };
}

/** Replacement for the admin's unsharded jobs.orderBy(createdAt). Each shard
 * contributes at most N rows; the bounded merge returns the global newest N
 * within one explicit environment. At N=50: <=3200 returned reads, 4 in flight.
 */
export async function queryRecentJobs({ db, environment, limit = 50, concurrency = limits.maxConcurrent } = {}) {
  environmentValue(environment);
  integer(limit, 1, limits.maxResults, "RECOVERY_LIMIT_INVALID");
  integer(concurrency, 1, limits.maxConcurrent, "RECOVERY_CONCURRENCY_INVALID");
  const groups = await boundedMap(Array.from({ length: SHARD_COUNT }, (_, shard) => shard), concurrency, async shard => {
    const snapshot = await db.collection("jobs")
      .where("environment", "==", environment)
      .where("recoveryShard", "==", shard)
      .orderBy("createdAt", "desc").limit(limit).get();
    return checkDocs(snapshot.docs, environment, shard);
  });
  const docs = groups.flat().sort((a, b) => Number(b.data().createdAt) - Number(a.data().createdAt) || a.id.localeCompare(b.id)).slice(0, limit);
  return { docs, size: docs.length };
}
