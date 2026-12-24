import assert from "node:assert/strict";
import test from "node:test";
import {
  STORY_TASK_QUEUE_CONFIG,
  createStoryTaskPayload,
  normalizeIdempotencyKey,
  taskNameFor,
} from "../../services/story-task-contract.js";

test("staging queue contract is bounded and has a DLQ", () => {
  assert.equal(STORY_TASK_QUEUE_CONFIG.environment, "staging");
  assert.equal(STORY_TASK_QUEUE_CONFIG.queueId, "story-generation-staging");
  assert.equal(STORY_TASK_QUEUE_CONFIG.deadLetterQueueId, "story-generation-staging-dlq");
  assert.equal(STORY_TASK_QUEUE_CONFIG.maxAttempts, 5);
  assert.equal(STORY_TASK_QUEUE_CONFIG.maxConcurrentDispatches, 100);
});

test("idempotency keys are normalized and duplicate task names are deterministic", () => {
  const key = normalizeIdempotencyKey("android-user-123:request-0001");
  const input = { jobId: "123e4567-e89b-12d3-a456-426614174000", uid: "user-123", idempotencyKey: key };
  const payload = createStoryTaskPayload(input);
  assert.equal(payload.type, "saint-angels-story-generation");
  assert.equal(payload.idempotencyKey, key);
  assert.equal(taskNameFor({ projectId: "saint-angels-stories", idempotencyKey: key }), taskNameFor({ projectId: "saint-angels-stories", idempotencyKey: key }));
});

test("invalid idempotency keys fail closed", () => {
  assert.throws(() => normalizeIdempotencyKey("short"), /INVALID_IDEMPOTENCY_KEY/);
  assert.throws(() => normalizeIdempotencyKey("contains spaces and is too long"), /INVALID_IDEMPOTENCY_KEY/);
});
