import { RUNTIME_LIMITS } from "../config/runtime-limits.js";

let activeRequests = 0;
let activeGenerations = 0;
export function getActiveRequests() { return activeRequests; }
export function getActiveGenerations() { return activeGenerations; }

// Per-instance bound on actual provider work, including private workers and
// recovery. Release belongs to work completion, never to an HTTP response.
export function acquireGenerationSlot() {
  if (activeGenerations >= RUNTIME_LIMITS.maxConcurrentRequests) return null;
  activeGenerations += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeGenerations -= 1;
  };
}

export function queueGuard(req, res, next) {
  if (activeRequests >= RUNTIME_LIMITS.maxConcurrentRequests) {
    return res.status(503).json({ error: "Server is busy. Please try again in a moment.", reason: "queue_full" });
  }
  activeRequests += 1;
  let released = false;
  let held = false;
  const release = () => {
    if (released) return;
    released = true;
    activeRequests -= 1;
  };
  // Synchronous fallback owns admission until generation and finalization end,
  // even if the client disconnects or request-timeout sends an early response.
  req.holdQueueSlot = () => { held = true; return release; };
  const responseRelease = () => { if (!held) release(); };
  res.once("finish", responseRelease);
  res.once("close", responseRelease);
  next();
}

export default queueGuard;
