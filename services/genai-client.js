/**
 * Shared Gemini platform client for server-side AI calls.
 * Uses Google Cloud ADC/IAM only; consumer API keys are intentionally unsupported.
 */
import { GoogleGenAI } from "@google/genai";
import { createRetryAwareFetch } from "./provider-retry.js";

// Native fetch reuses Node's process-wide connection pool. Do not construct a
// new Agent or ADC client per story, critic pass, translation, or retry.
const retryAwareFetch = createRetryAwareFetch();
const clients = new Map();
const MAX_CACHED_CLIENTS = 8;
const identities = new WeakMap();
let nextIdentity = 0;

function snapshot(value, seen = new Set()) {
  if (!value || typeof value !== "object") return value;
  if (Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) return value;
  if (seen.has(value)) throw new TypeError("Cyclic Vertex client options");
  seen.add(value);
  const copy = Array.isArray(value) ? value.map(item => snapshot(item, seen))
    : Object.fromEntries(Object.entries(value).map(([key, item]) => [key, snapshot(item, seen)]));
  seen.delete(value);
  return copy;
}
function optionKey(value) {
  if ((typeof value === "object" && value !== null && Object.getPrototypeOf(value) !== Object.prototype && !Array.isArray(value)) || typeof value === "function") {
    if (!identities.has(value)) identities.set(value, ++nextIdentity);
    return `identity:${identities.get(value)}`;
  }
  if (Array.isArray(value)) return `[${value.map(optionKey).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${optionKey(value[key])}`).join(",")}}`;
  return `${typeof value}:${JSON.stringify(value)}`;
}

export function vertexProject() {
  return String(process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID || "").trim();
}

export function isVertexConfigured() {
  return Boolean(vertexProject());
}

export function createVertexClient(options = {}) {
  const project = vertexProject();
  if (!project) throw new Error("AI_UNCONFIGURED");
  const config = snapshot({
    vertexai: true,
    project,
    location: process.env.GOOGLE_CLOUD_LOCATION || "global",
    ...options,
  });
  const key = optionKey(config);
  if (clients.has(key)) {
    const client = clients.get(key);
    clients.delete(key); clients.set(key, client);
    return client;
  }
  config.httpOptions = {
    ...config.httpOptions,
    fetch: config.httpOptions?.fetch ? createRetryAwareFetch(config.httpOptions.fetch) : retryAwareFetch,
    // The deadline-aware wrapper, not the SDK's independent backoff loop, owns
    // retries. Other callers remain single attempt until explicitly integrated.
    retryOptions: { attempts: 1 },
  };
  const client = new GoogleGenAI(config);
  clients.set(key, client);
  if (clients.size > MAX_CACHED_CLIENTS) clients.delete(clients.keys().next().value);
  return client;
}
