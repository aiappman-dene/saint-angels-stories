import { CloudTasksClient } from "@google-cloud/tasks";
import { createStoryTaskPayload, STORY_TASK_QUEUE_CONFIG, taskNameFor } from "./story-task-contract.js";

let client;

function configured() {
  return process.env.STORY_QUEUE_ENABLED === "true" || process.env.STAGING_QUEUE_MODE === "true";
}

export function isStoryQueueEnabled() {
  return configured();
}

export async function enqueueStoryTask({ projectId, workerUrl, serviceAccountEmail, jobId, uid, idempotencyKey }) {
  if (!configured()) throw new Error("STORY_QUEUE_DISABLED");
  if (!projectId || !workerUrl || !serviceAccountEmail) throw new Error("STORY_QUEUE_UNCONFIGURED");
  if (STORY_TASK_QUEUE_CONFIG.environment === "production" && /staging/i.test(`${STORY_TASK_QUEUE_CONFIG.queueId}${STORY_TASK_QUEUE_CONFIG.deadLetterQueueId}${workerUrl}`)) throw new Error("PRODUCTION_STAGING_QUEUE_GUARD");
  const payload = createStoryTaskPayload({ jobId, uid, idempotencyKey });
  client ||= new CloudTasksClient();
  const queuePath = client.queuePath(projectId, STORY_TASK_QUEUE_CONFIG.location, STORY_TASK_QUEUE_CONFIG.queueId);
  const taskName = taskNameFor({ projectId, idempotencyKey });
  const task = {
    name: taskName,
    httpRequest: {
      httpMethod: "POST",
      url: `${String(workerUrl).replace(/\/$/u, "")}/internal/story-worker`,
      headers: { "Content-Type": "application/json" },
      body: Buffer.from(JSON.stringify(payload)).toString("base64"),
      oidcToken: { serviceAccountEmail, audience: String(workerUrl).replace(/\/$/u, "") },
      // Vertex generation plus one retry must not be cut off mid-request.
      dispatchDeadline: { seconds: 180 },
    },
  };
  try {
    const [created] = await client.createTask({ parent: queuePath, task });
    return { name: created.name || taskName, payload };
  } catch (error) {
    if (error?.code === 6 || /already exists/i.test(String(error?.message || ""))) {
      return { name: taskName, payload, duplicate: true };
    }
    throw error;
  }
}
