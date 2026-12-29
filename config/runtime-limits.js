/**
 * Runtime Limits
 *
 * Single source of truth for all server-level caps.
 * Story content limits live in story-engine/config/story-limits.js.
 */

export const RUNTIME_LIMITS = Object.freeze({
  // Story generation budget
  storiesPerMonth:         30,
  defaultStoryMaxWords:    900,
  familyMagicMaxWords:     900,

  // Pipeline caps — prevent infinite loops
  maxValidationPasses:     2,
  maxRefinementPasses:     1,
  maxGenerationSeconds:    180,
  finalizationReserveSeconds: 20,
  maxTokensPerStory:       14000,

  // Server concurrency
  // Legacy/synchronous admission stays at three. Queue acceptance performs no
  // generation and gets a separate finite I/O bound; provider work is ALWAYS 3.
  maxConcurrentRequests:   3,
  maxConcurrentQueuedRequests: 64,
  maxConcurrentGenerations: 3,
  storyEnqueue: Object.freeze({
    maxConcurrent: 16,
    maxPending: 128,
    maxAttempts: 4,
    rpcTimeoutMs: 3000,
    totalTimeoutMs: 15000,
    initialBackoffMs: 100,
    maxBackoffMs: 1000,
    maxDispatchAttempt: 32,
  }),
  recoveryQueries: Object.freeze({
    maxConcurrent: 4,
    maxShardsPerRun: 8,
    maxPerShard: 100,
    maxResults: 100,
  }),

  // Per-IP rate limit (requests per hour)
  rateLimitPerHour:        20,

  // Retry budget for failed generations
  retryLimit:              2,
});

export default RUNTIME_LIMITS;
