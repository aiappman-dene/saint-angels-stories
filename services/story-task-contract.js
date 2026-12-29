import crypto from "node:crypto";
import { storyQueueIds } from "./queue-routing.js";

// Cloud Run sets NODE_ENV=production for both production and staging images.
// An explicit staging service role must therefore take precedence so staging
// can never accidentally enqueue into production queues or fail the staging
// worker URL guard.
const serviceRole = String(process.env.SERVICE_ROLE || "").trim().toLowerCase();
const requestedEnvironment = String(
  serviceRole === "staging" ? "staging" : process.env.APP_ENV || process.env.NODE_ENV || "staging",
).trim().toLowerCase();
const environment = requestedEnvironment === "production" ? "production" : "staging";
if (environment !== "staging" && environment !== "production") throw new Error("APP_ENV must be staging or production for story queue configuration.");
const queuePrefix = environment === "production" ? "story-generation-production" : "story-generation-staging";

export const STORY_TASK_QUEUE_CONFIG = Object.freeze({
  environment,
  queueId: queuePrefix,
  shardCount: Number(process.env.STORY_QUEUE_SHARD_COUNT || 1),
  queueIds: storyQueueIds(environment, Number(process.env.STORY_QUEUE_SHARD_COUNT || 1)),
  location: process.env.CLOUD_TASKS_LOCATION || "europe-west2",
  maxDispatchesPerSecond: 25,
  maxConcurrentDispatches: 100,
  maxAttempts: 5,
  maxRetrySeconds: 1800,
  maxBackoffSeconds: 300,
  deadLetterQueueId: `${queuePrefix}-dlq`,
});
if (environment === "production" && /staging/u.test(`${STORY_TASK_QUEUE_CONFIG.queueId} ${STORY_TASK_QUEUE_CONFIG.deadLetterQueueId}`)) {
  throw new Error("Production story queue configuration cannot use staging queue or DLQ names.");
}

const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function normalizeIdempotencyKey(value) {
  const key = String(value || "").trim();
  if (!IDEMPOTENCY_PATTERN.test(key)) throw new Error("INVALID_IDEMPOTENCY_KEY");
  return key;
}

export function validateStoryTaskInput({ jobId, uid, idempotencyKey }) {
  if (!UUID_PATTERN.test(String(jobId || ""))) throw new Error("INVALID_JOB_ID");
  if (!String(uid || "").trim() || String(uid).length > 256) throw new Error("INVALID_UID");
  return {
    jobId: String(jobId),
    uid: String(uid),
    idempotencyKey: normalizeIdempotencyKey(idempotencyKey),
  };
}

export function createStoryTaskPayload(input) {
  const valid = validateStoryTaskInput(input);
  return Object.freeze({
    type: "saint-angels-story-generation",
    version: 1,
    ...valid,
    queue: STORY_TASK_QUEUE_CONFIG.queueId,
  });
}

export function taskNameFor({ projectId, location = STORY_TASK_QUEUE_CONFIG.location, queueId = STORY_TASK_QUEUE_CONFIG.queueId, idempotencyKey }) {
  const key = normalizeIdempotencyKey(idempotencyKey);
  const digest = crypto.createHash("sha256").update(key).digest("hex").slice(0, 40);
  return `projects/${projectId}/locations/${location}/queues/${queueId}/tasks/${digest}`;
}
