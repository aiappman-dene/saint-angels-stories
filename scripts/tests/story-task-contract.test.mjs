import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import {
  createStoryTaskPayload,
  normalizeIdempotencyKey,
  taskNameFor,
} from "../../services/story-task-contract.js";

function queueConfig(environment) {
  const moduleUrl = new URL("../../services/story-task-contract.js", import.meta.url).href;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e",
    `import { STORY_TASK_QUEUE_CONFIG } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(STORY_TASK_QUEUE_CONFIG));`], {
    encoding: "utf8",
    env: { ...process.env, NODE_ENV: "production", APP_ENV: "production", SERVICE_ROLE: "worker", ...environment },
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

test("staging queue contract is bounded and has a DLQ", () => {
  const config = queueConfig({ APP_ENV: "staging" });
  assert.equal(config.environment, "staging");
  assert.equal(config.queueId, "story-generation-staging");
  assert.equal(config.deadLetterQueueId, "story-generation-staging-dlq");
  assert.equal(config.maxAttempts, 5);
  assert.equal(config.maxConcurrentDispatches, 100);
});

test("production queue contract never inherits staging and explicit staging role takes precedence", () => {
  const production = queueConfig({ APP_ENV: "production" });
  assert.equal(production.environment, "production");
  assert.equal(production.queueId, "story-generation-production");
  assert.equal(production.deadLetterQueueId, "story-generation-production-dlq");
  const staging = queueConfig({ APP_ENV: "production", SERVICE_ROLE: "staging" });
  assert.equal(staging.environment, "staging");
  assert.equal(staging.queueId, "story-generation-staging");
  assert.equal(staging.deadLetterQueueId, "story-generation-staging-dlq");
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
