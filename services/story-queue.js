import { createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { CloudTasksClient } from "@google-cloud/tasks";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";
import { createStoryTaskPayload, STORY_TASK_QUEUE_CONFIG, taskNameFor } from "./story-task-contract.js";
import { storyQueueFor } from "./queue-routing.js";

function configured() {
  return process.env.STORY_QUEUE_ENABLED === "true" || process.env.STAGING_QUEUE_MODE === "true";
}

export function isStoryQueueEnabled() { return configured(); }

export class StoryEnqueueError extends Error {
  constructor(code, { uncertain = false, retryable = false, taskName = null, cause } = {}) {
    super(code, { cause });
    this.name = "StoryEnqueueError";
    this.code = code;
    // A transport timeout does NOT prove createTask failed. Callers must retain
    // the durable job and retry its same name, never refund a possibly live task.
    this.uncertain = uncertain;
    this.retryable = retryable;
    this.taskName = taskName;
  }
}

const TRANSIENT = new Set([1, 2, 4, 8, 10, 13, 14, "CANCELLED", "UNKNOWN", "DEADLINE_EXCEEDED", "RESOURCE_EXHAUSTED", "ABORTED", "INTERNAL", "UNAVAILABLE"]);
const DEFINITIVE_REJECTION = new Set([3, 5, 7, 9, 11, 12, 16, "INVALID_ARGUMENT", "NOT_FOUND", "PERMISSION_DENIED", "FAILED_PRECONDITION", "OUT_OF_RANGE", "UNIMPLEMENTED", "UNAUTHENTICATED"]);
const isAlreadyExists = error => error?.code === 6 || error?.code === "ALREADY_EXISTS";

/**
 * One enqueuer owns one lazily created pooled gRPC client. Injection is for
 * offline tests; production uses the module singleton below, never per-request
 * clients. No credential lookup/network occurs at module import.
 */
export function createStoryTaskEnqueuer({ client: suppliedClient, clientFactory = () => new CloudTasksClient(), enabled = configured,
  queueConfig = STORY_TASK_QUEUE_CONFIG, wait = sleep, clock = () => performance.now(), random = Math.random } = {}) {
  let client = suppliedClient;
  let active = 0;
  const waiting = [];
  const inFlight = new Map();
  const limits = RUNTIME_LIMITS.storyEnqueue;

  function release() {
    active -= 1;
    // Wake exactly one waiter; the slot is reserved before resolving it.
    const next = waiting.shift();
    if (next) { active += 1; clearTimeout(next.timer); next.resolve(); }
  }

  async function acquire(startedAt) {
    if (active < limits.maxConcurrent) { active += 1; return; }
    if (waiting.length >= limits.maxPending) {
      throw new StoryEnqueueError("STORY_QUEUE_BACKPRESSURE", { retryable: true });
    }
    const remaining = limits.totalTimeoutMs - (clock() - startedAt);
    if (remaining <= 0) throw new StoryEnqueueError("STORY_QUEUE_ADMISSION_TIMEOUT", { retryable: true });
    await new Promise((resolve, reject) => {
      const entry = { resolve, timer: null };
      entry.timer = setTimeout(() => {
        const index = waiting.indexOf(entry);
        if (index < 0) return;
        waiting.splice(index, 1);
        reject(new StoryEnqueueError("STORY_QUEUE_ADMISSION_TIMEOUT", { retryable: true }));
      }, remaining);
      waiting.push(entry);
    });
  }

  async function submit({ projectId, workerUrl, serviceAccountEmail, payload, taskName, queueId, startedAt }) {
    await acquire(startedAt);
    let uncertain = false;
    try {
      client ||= clientFactory();
      const queuePath = client.queuePath(projectId, queueConfig.location, queueId);
      // Keep the task's deadline at the Task level (not HttpRequest). The SDK
      // gRPC call has its own much shorter deadline below.
      const task = {
        name: taskName,
        dispatchDeadline: { seconds: 180 },
        httpRequest: {
          httpMethod: "POST",
          url: `${String(workerUrl).replace(/\/$/u, "")}/internal/story-worker`,
          headers: { "Content-Type": "application/json" },
          body: Buffer.from(JSON.stringify(payload)).toString("base64"),
          oidcToken: { serviceAccountEmail, audience: String(workerUrl).replace(/\/$/u, "") },
        },
      };
      try {
        let lastError;
        for (let attempt = 0; attempt < limits.maxAttempts; attempt += 1) {
          const remaining = limits.totalTimeoutMs - (clock() - startedAt);
          if (remaining <= 0) break;
          try {
            // Disable automatic SDK retries: all attempts and their deadlines
            // belong to this single bounded budget. Same immutable task name.
            const [created] = await client.createTask({ parent: queuePath, task }, {
              timeout: Math.max(1, Math.min(limits.rpcTimeoutMs, remaining)), retry: null,
            });
            if (created?.name && created.name !== taskName) {
              throw new StoryEnqueueError("STORY_QUEUE_RESPONSE_MISMATCH", { uncertain: true, taskName });
            }
            return { name: taskName, payload, duplicate: false };
          } catch (error) {
            if (isAlreadyExists(error)) return { name: taskName, payload, duplicate: true };
            lastError = error;
            uncertain ||= !DEFINITIVE_REJECTION.has(error?.code);
            if (!TRANSIENT.has(error?.code)) {
              throw new StoryEnqueueError("STORY_QUEUE_REJECTED", { uncertain, taskName, cause: error });
            }
            if (attempt + 1 >= limits.maxAttempts) break;
            const available = limits.totalTimeoutMs - (clock() - startedAt);
            const ceiling = Math.min(limits.maxBackoffMs, limits.initialBackoffMs * (2 ** attempt));
            const delay = Math.min(available, Math.floor(ceiling * (0.5 + random() * 0.5)));
            if (delay <= 0 || available <= delay) break;
            await wait(delay);
          }
        }
        throw new StoryEnqueueError("STORY_QUEUE_RETRY_EXHAUSTED", { uncertain, retryable: true, taskName, cause: lastError });
      } catch (error) {
        if (error instanceof StoryEnqueueError) throw error;
        throw new StoryEnqueueError("STORY_QUEUE_UNAVAILABLE", { uncertain, retryable: true, taskName, cause: error });
      }
    } catch (error) {
      if (error instanceof StoryEnqueueError) throw error;
      throw new StoryEnqueueError("STORY_QUEUE_CLIENT_UNAVAILABLE", { uncertain, retryable: true, taskName, cause: error });
    } finally { release(); }
  }

  async function enqueue(input) {
    if (!enabled()) throw new StoryEnqueueError("STORY_QUEUE_DISABLED");
    const { projectId, workerUrl, serviceAccountEmail, dispatchAttempt = 0 } = input;
    if (!/^[a-z][a-z0-9-]{4,61}[a-z0-9]$/u.test(String(projectId || "")) || !workerUrl || !serviceAccountEmail) {
      throw new StoryEnqueueError("STORY_QUEUE_UNCONFIGURED");
    }
    let url;
    try { url = new URL(workerUrl); } catch { throw new StoryEnqueueError("STORY_QUEUE_UNCONFIGURED"); }
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/^\/$/u.test(url.pathname) || !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/u.test(serviceAccountEmail)) {
      throw new StoryEnqueueError("STORY_QUEUE_UNCONFIGURED");
    }
    if (queueConfig.environment === "production" && /staging/iu.test(`${queueConfig.queueId}${queueConfig.deadLetterQueueId}${workerUrl}`)) {
      throw new StoryEnqueueError("PRODUCTION_STAGING_QUEUE_GUARD");
    }
    if (process.env.STORY_ENVIRONMENT && process.env.STORY_ENVIRONMENT !== queueConfig.environment) {
      throw new StoryEnqueueError("STORY_QUEUE_ENVIRONMENT_MISMATCH");
    }
    if (!Number.isInteger(dispatchAttempt) || dispatchAttempt < 0 || dispatchAttempt > limits.maxDispatchAttempt) {
      throw new StoryEnqueueError("STORY_DISPATCH_ATTEMPT_INVALID");
    }
    const queueId = storyQueueFor({ ...input, environment: queueConfig.environment, shardCount: queueConfig.shardCount ?? 1 });
    const payload = Object.freeze({ ...createStoryTaskPayload(input), queue: queueId });
    // Scope identity to owner AND immutable job, not just a caller-supplied key.
    // Recovery advances dispatchAttempt only under a durable transaction claim.
    const identity = createHash("sha256").update(JSON.stringify([
      queueConfig.environment, payload.uid, payload.jobId, payload.idempotencyKey, dispatchAttempt,
    ])).digest("hex");
    const taskName = taskNameFor({ projectId, location: queueConfig.location, queueId, idempotencyKey: identity });
    const existing = inFlight.get(taskName);
    if (existing) return existing;
    // Do not retain an unbounded pending map even under distinct-key floods.
    if (inFlight.size >= limits.maxConcurrent + limits.maxPending) {
      throw new StoryEnqueueError("STORY_QUEUE_BACKPRESSURE", { retryable: true, taskName });
    }
    const promise = submit({ projectId, workerUrl, serviceAccountEmail, payload, taskName, queueId, startedAt: clock() });
    inFlight.set(taskName, promise);
    try { return await promise; }
    finally { if (inFlight.get(taskName) === promise) inFlight.delete(taskName); }
  }

  return Object.freeze({ enqueue, getStats: () => ({ active, pending: waiting.length, inFlight: inFlight.size }) });
}

const sharedEnqueuer = createStoryTaskEnqueuer();
export const enqueueStoryTask = input => sharedEnqueuer.enqueue(input);
