/**
 * One retry owner for unary structured Gemini calls. No network/unknown-error
 * retries: an ambiguous transport failure may already have generated a story.
 */
import { ApiError } from "@google/genai";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";

const MAX_ATTEMPTS = 3;
const MAX_BACKOFF_MS = 4000;
const TRANSIENT_HTTP = new Set([429, 500, 502, 503, 504]);
const TRANSIENT_GRPC = new Set([4, 8, 13, 14]);
const TRANSIENT_NAMES = new Set(["RESOURCE_EXHAUSTED", "INTERNAL", "UNAVAILABLE", "DEADLINE_EXCEEDED"]);
const PERMANENT_NAMES = new Set([
  "CANCELLED", "CANCELED", "ABORT_ERR", "ABORTERROR", "TIMEOUTERROR", "SERVER_TIMEOUT",
  "INVALID_ARGUMENT", "UNAUTHENTICATED", "PERMISSION_DENIED", "NOT_FOUND", "ALREADY_EXISTS",
  "FAILED_PRECONDITION", "OUT_OF_RANGE", "UNIMPLEMENTED", "DATA_LOSS", "UNKNOWN", "ABORTED",
  "SAFETY", "BLOCKED", "BLOCKLIST", "PROHIBITED_CONTENT", "RECITATION", "SPII",
  "MODEL_JSON_INVALID", "STORY_OUTPUT_INVALID", "STORY_PLAN_INVALID", "CRITIC_JSON_INVALID",
]);

function timeoutError() {
  return Object.assign(new Error("SERVER_TIMEOUT"), { code: "SERVER_TIMEOUT" });
}
function abortError(signal) {
  if (signal?.reason instanceof Error) return signal.reason;
  return Object.assign(new Error("Provider request cancelled"), { name: "AbortError", code: "ABORT_ERR" });
}
function checkSignal(signal) {
  if (signal?.aborted) throw abortError(signal);
}

// Bound traversal, including JSON ApiError.message and gRPC/google-gax shapes.
function errorShapes(error) {
  const queue = [error]; const shapes = []; const seen = new Set();
  while (queue.length && shapes.length < 24) {
    const value = queue.shift();
    if (!value || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value); shapes.push(value);
    for (const key of ["cause", "error", "response", "data", "body"]) queue.push(value[key]);
    if (typeof value.message === "string" && value.message.length <= 65536 && value.message.trim().startsWith("{")) {
      try { queue.push(JSON.parse(value.message)); } catch { /* Not a JSON SDK error. */ }
    }
  }
  return shapes;
}

export function isRetryableProviderError(error) {
  let transient = false;
  for (const shape of errorShapes(error)) {
    const values = [shape.code, shape.status, shape.statusCode, shape.httpStatus, shape.httpStatusCode,
      shape.name, shape.blockReason, shape.finishReason, shape.promptFeedback?.blockReason];
    // Some gRPC adapters expose the status only as "8 RESOURCE_EXHAUSTED: ...".
    const grpcMessage = typeof shape.message === "string" && shape.message.match(/^(?:(\d{1,2})[ :]+)?([A-Z_]+)(?::|$)/u);
    if (grpcMessage) values.push(grpcMessage[1], grpcMessage[2]);
    for (const value of values) {
      if (value === undefined || value === null || value === "") continue;
      const text = String(value).trim().toUpperCase();
      if (PERMANENT_NAMES.has(text)) return false;
      if (TRANSIENT_NAMES.has(text)) transient = true;
      if (!/^\d+$/u.test(text)) continue;
      const status = Number(text);
      if (TRANSIENT_HTTP.has(status) || TRANSIENT_GRPC.has(status)) transient = true;
      else if ((status >= 400 && status <= 599) || (status >= 1 && status <= 16)) return false;
    }
  }
  return transient;
}

export function parseRetryAfter(value, now = Date.now()) {
  if (Array.isArray(value)) [value] = value;
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value).trim();
  if (!text) return undefined;
  if (/^\d+(?:\.\d+)?$/u.test(text)) {
    const delay = Number(text) * 1000;
    return Number.isFinite(delay) ? delay : undefined;
  }
  // Do not let Date.parse turn malformed numeric seconds (e.g. -1) into dates.
  if (!/[a-z]/iu.test(text) || /^[+-]?\d+(?:\.\d+)?$/u.test(text)) return undefined;
  const timestamp = Date.parse(text);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - now) : undefined;
}

function headerValue(headers, name) {
  if (!headers) return undefined;
  if (typeof headers.get === "function") return headers.get(name);
  const entry = Object.entries(headers).find(([key]) => key.toLowerCase() === name);
  return entry?.[1];
}
function retryAfterMs(error, now) {
  const delays = [];
  for (const shape of errorShapes(error)) {
    for (const headers of [shape.headers, shape.metadata]) {
      const delay = parseRetryAfter(headerValue(headers, "retry-after"), now);
      if (delay !== undefined) delays.push(delay);
    }
    // Google RPC RetryInfo can survive in an ApiError JSON body instead.
    for (const detail of Array.isArray(shape.details) ? shape.details : []) {
      if (!String(detail?.["@type"] || "").endsWith("google.rpc.RetryInfo")) continue;
      const duration = detail.retryDelay;
      if (typeof duration === "string" && /^\d+(?:\.\d+)?s$/u.test(duration)) {
        delays.push(Number(duration.slice(0, -1)) * 1000);
      } else if (duration && typeof duration === "object") {
        const seconds = Number(duration.seconds || 0); const nanos = Number(duration.nanos || 0);
        if (Number.isFinite(seconds) && seconds >= 0 && Number.isFinite(nanos) && nanos >= 0 && nanos < 1e9) delays.push(seconds * 1000 + nanos / 1e6);
      }
    }
  }
  return delays.length ? Math.max(...delays) : 0;
}

/** SDK 3.6.1 otherwise discards response headers when constructing ApiError. */
export function createRetryAwareFetch(fetchImpl) {
  return async (url, init) => {
    checkSignal(init?.signal);
    // Resolve native fetch at call time, so local tests can deny all network.
    const response = await (fetchImpl || globalThis.fetch)(url, init);
    if (response.ok) return response;
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { error: { code: response.status, message: text } }; }
    const error = new ApiError({ status: response.status, message: JSON.stringify(data) });
    error.headers = response.headers;
    error.response = { status: response.status, headers: response.headers, data };
    throw error;
  };
}

/** Fixed admission bound; queued callers can always cancel before acquiring. */
export function createProviderLimiter({ maxConcurrent = RUNTIME_LIMITS.maxConcurrentGenerations || RUNTIME_LIMITS.maxConcurrentRequests, maxPending = 1024 } = {}) {
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || !Number.isInteger(maxPending) || maxPending < 0) throw new TypeError("Invalid provider admission limits");
  let active = 0; const pending = [];
  const grant = (entry) => {
    entry.signal?.removeEventListener("abort", entry.cancel);
    active += 1;
    let released = false;
    entry.resolve(() => {
      if (released) return;
      released = true; active -= 1;
      if (pending.length) grant(pending.shift());
    });
  };
  return {
    acquire(signal) {
      checkSignal(signal);
      return new Promise((resolve, reject) => {
        const entry = { resolve, reject, signal };
        entry.cancel = () => {
          const index = pending.indexOf(entry);
          if (index !== -1) pending.splice(index, 1);
          signal.removeEventListener("abort", entry.cancel);
          reject(abortError(signal));
        };
        if (active < maxConcurrent) return grant(entry);
        if (pending.length >= maxPending) return reject(Object.assign(new Error("PROVIDER_CAPACITY_EXCEEDED"), { code: "PROVIDER_CAPACITY_EXCEEDED" }));
        pending.push(entry);
        signal?.addEventListener("abort", entry.cancel, { once: true });
      });
    },
    snapshot: () => ({ active, pending: pending.length, maxConcurrent, maxPending }),
  };
}
const providerLimiter = createProviderLimiter();

export function providerDeadline({ deadlineAt, providerDeadlineAt, finalizationReserveMs = RUNTIME_LIMITS.finalizationReserveSeconds * 1000 } = {}, now = Date.now()) {
  if (!Number.isFinite(finalizationReserveMs) || finalizationReserveMs < 0) throw new TypeError("Invalid finalization reserve");
  if (deadlineAt !== undefined && !Number.isFinite(deadlineAt)) throw new TypeError("Invalid generation deadline");
  if (providerDeadlineAt !== undefined && !Number.isFinite(providerDeadlineAt)) throw new TypeError("Invalid provider deadline");
  const fullDeadline = deadlineAt ?? now + RUNTIME_LIMITS.maxGenerationSeconds * 1000;
  return Math.min(fullDeadline - finalizationReserveMs, providerDeadlineAt ?? Infinity);
}

function abortableAwait(promise, signal) {
  checkSignal(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => { cleanup(); reject(abortError(signal)); };
    const cleanup = () => signal.removeEventListener("abort", cancel);
    signal.addEventListener("abort", cancel, { once: true });
    promise.then(value => { cleanup(); resolve(value); }, error => { cleanup(); reject(error); });
  });
}
function sleep(ms, signal) {
  checkSignal(signal);
  return new Promise((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); signal.removeEventListener("abort", cancel); reject(abortError(signal)); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", cancel); resolve(); }, ms);
    signal.addEventListener("abort", cancel, { once: true });
  });
}

/**
 * Retries only explicit provider rejection, never successful but invalid output.
 * deadlineAt is the FULL job deadline; providerDeadlineAt is an earlier cutoff.
 * The admission slot is retained until an aborted underlying call really settles:
 * even an uncooperative transport cannot cause overlapping replacement calls.
 */
export async function withProviderRetry(operation, options = {}) {
  const { signal, now = Date.now, random = Math.random, sleep: wait = sleep, limiter = providerLimiter } = options;
  checkSignal(signal);
  for (const key of ["maxAttempts", "initialDelayMs", "maxDelayMs"]) {
    if (options[key] !== undefined && (!Number.isFinite(options[key]) || options[key] < 1)) throw new TypeError(`Invalid provider retry ${key}`);
  }
  const cutoff = providerDeadline(options, now());
  if (now() >= cutoff) throw timeoutError();
  const controller = new AbortController();
  const cancel = () => controller.abort(abortError(signal));
  signal?.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(() => controller.abort(timeoutError()), Math.min(2147483647, Math.max(1, cutoff - now())));
  const maxAttempts = Math.min(MAX_ATTEMPTS, Math.max(1, Math.floor(options.maxAttempts || MAX_ATTEMPTS)));
  const initialDelay = Math.min(MAX_BACKOFF_MS, Math.max(1, options.initialDelayMs || 250));
  const maxDelay = Math.min(MAX_BACKOFF_MS, Math.max(initialDelay, options.maxDelayMs || MAX_BACKOFF_MS));
  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      checkSignal(controller.signal);
      if (now() >= cutoff) throw timeoutError();
      try {
        const release = await limiter.acquire(controller.signal);
        let underlying;
        try {
          checkSignal(controller.signal);
          const remainingMs = cutoff - now();
          if (remainingMs <= 0) throw timeoutError();
          underlying = Promise.resolve(operation(controller.signal, remainingMs, attempt));
        } catch (error) { release(); throw error; }
        // Both handlers resolve, preventing an unhandled late rejection on abort.
        underlying.then(release, release);
        const value = await abortableAwait(underlying, controller.signal);
        checkSignal(controller.signal);
        if (now() >= cutoff) throw timeoutError();
        return value;
      } catch (error) {
        checkSignal(controller.signal);
        if (now() >= cutoff) throw timeoutError();
        if (attempt === maxAttempts || !isRetryableProviderError(error)) throw error;
        const exponential = Math.min(maxDelay, initialDelay * 2 ** (attempt - 1));
        const sample = Math.max(0, Math.min(1, Number(random()) || 0));
        const delay = Math.max(Math.ceil(exponential * (0.5 + sample * 0.5)), retryAfterMs(error, now()));
        // Never shorten Retry-After to fit or sleep when no new attempt can fit.
        if (delay >= cutoff - now()) throw timeoutError();
        await abortableAwait(Promise.resolve(wait(delay, controller.signal)), controller.signal);
      }
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", cancel);
  }
}

export function generateContentWithRetry(client, request, options = {}) {
  return withProviderRetry(async (signal, remainingMs) => {
    const reservation = await options.costBudget?.beforeAttempt(request, options.stage);
    let response;
    try {
      checkSignal(signal);
      response = await client.models.generateContent({
    ...request,
    config: {
      ...request.config,
      abortSignal: signal,
      // A structured response must finish in one bounded call. Truncation is
      // rejected by the existing validators, not silently continued/restarted.
      automaticContinuation: false,
      httpOptions: {
        ...request.config?.httpOptions,
        timeout: Math.max(1, Math.floor(Math.min(remainingMs,
          request.config?.httpOptions?.timeout > 0 ? request.config.httpOptions.timeout : Infinity))),
        retryOptions: { attempts: 1 },
      },
    },
    });
    } catch (error) { await reservation?.finish(); throw error; }
    // Also runs on late completion after cancellation; durable breach reporting
    // is awaited before any successful response can reach the caller.
    await reservation?.finish(response);
    return response;
  }, { ...options, signal: options.signal ?? request.config?.abortSignal });
}
