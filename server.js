import dotenv from "dotenv";
import { fileURLToPath } from "url";
import path from "path";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from the server's own directory so the server boots correctly
// regardless of the working directory it was started from.
dotenv.config({ path: path.join(__dirname, ".env") });

function logEvent(message, fields = {}) {
  // Existing call sites may contain child input/provider messages: never emit
  // their free text, including plausible event names or arbitrary bracket tags.
  const text = typeof message === "string" ? message : "";
  const allowedEvents = new Set(["server_event", "account_deletion_failed", "client_event", "refund.pending", "billing.verification_failed", "admin", "appcheck", "delete", "everlasting", "firebase", "framework", "generate", "google_play", "jobs", "keepwarm", "lock", "memory", "post_process", "quality_critic", "quality_gate", "quality_gate_failed", "quality_gate_passed", "queue", "rate", "ready", "refund", "repeat", "rtdn", "subscription", "sweeper", "worker"]);
  const tag = text.match(/^\[([A-Za-z_]+)\]/)?.[1]?.toLowerCase();
  const pending = text === "refund_pending" || (/refund/i.test(text) && /pending|retry|fail|retained/i.test(text));
  const billingFailure = /\[(?:GOOGLE_PLAY|RTDN)\].*verification failed/i.test(text);
  const event = pending ? "refund.pending" : billingFailure ? "billing.verification_failed" : allowedEvents.has(text) ? text : allowedEvents.has(tag) ? tag : "server_event";
  const severity = event === "refund.pending" || event === "billing.verification_failed" || /fail|error|fatal/i.test(text) ? "ERROR" : "INFO";
  const record = { timestamp: new Date().toISOString(), severity, event };
  if (event === "refund.pending") record.status = "refundPending";
  const safeFields = fields && typeof fields === "object" ? fields : {};
  const jobId = safeFields.jobId;
  if (typeof jobId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(jobId)) record.jobId = jobId;
  const allowedErrors = new Set(["SERVER_TIMEOUT", "QUALITY_GATE_FAILED", "CHILD_SAFETY_FAILED", "STORY_MEMORY_UNAVAILABLE", "EVERLASTING_CHAPTER_CONFLICT", "JOB_LEASE_LOST", "ACCOUNT_DELETING", "REFUND_RETRY_REQUIRED", "STORY_QUEUE_UNAVAILABLE", "STORY_BUDGET_INFEASIBLE", "STORY_COST_BUDGET_REQUIRED", "STORY_BUDGET_CONFIG_INVALID", "STORY_BUDGET_STATE_INVALID", "STORY_BUDGET_STATE_CONFLICT", "STORY_COST_BLOCKED", "STORY_BUDGET_CONCURRENT_CALL", "STORY_BUDGET_UNSUPPORTED_REQUEST", "STORY_INPUT_TOKEN_LIMIT", "STORY_OUTPUT_TOKEN_LIMIT", "STORY_COST_LIMIT", "STORY_MONTHLY_COST_LIMIT", "STORY_USAGE_ENVELOPE_EXCEEDED", "STORY_PRICING_REVIEW_REQUIRED", "STORY_PRICING_REGION_UNREVIEWED", "STORY_MODEL_UNPRICED", "STORY_WRITER_FLASH_REQUIRED"]);
  if (allowedErrors.has(safeFields.errorCode)) record.errorCode = safeFields.errorCode;
  if (Number.isInteger(safeFields.attempt) && safeFields.attempt >= 1 && safeFields.attempt <= 20) record.attempt = safeFields.attempt;
  if (Number.isFinite(safeFields.score) && safeFields.score >= 0 && safeFields.score <= 10) record.score = Number(safeFields.score.toFixed(2));
  if (Number.isInteger(safeFields.wordCount) && safeFields.wordCount >= 0 && safeFields.wordCount <= 10000) record.wordCount = safeFields.wordCount;
  if (typeof safeFields.rejectionCategory === "string" && /^[A-Z0-9_]{1,48}$/.test(safeFields.rejectionCategory)) record.rejectionCategory = safeFields.rejectionCategory;
  if (typeof safeFields.model === "string" && /^[a-z0-9._-]{1,80}$/i.test(safeFields.model)) record.model = safeFields.model;
  if (Number.isFinite(safeFields.durationMs) && safeFields.durationMs >= 0 && safeFields.durationMs <= Number.MAX_SAFE_INTEGER) record.durationMs = Math.round(safeFields.durationMs);
  console.log(JSON.stringify(record));
}

const SAFE_DIAGNOSTIC_CODES = new Set([
  "MODEL_JSON_INVALID", "STORY_OUTPUT_INVALID", "STORY_PLAN_INVALID", "STORY_LENGTH_INVALID",
  "CHILD_SAFETY_FAILED", "QUALITY_GATE_FAILED", "SERVER_TIMEOUT", "STORY_MEMORY_UNAVAILABLE",
  "EVERLASTING_CHAPTER_CONFLICT", "STORY_COST_LIMIT", "STORY_INPUT_TOKEN_LIMIT", "STORY_OUTPUT_TOKEN_LIMIT",
]);
function safePipelineDiagnostics(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-6).map(item => {
    const code = String(item?.code || "");
    const row = { code: SAFE_DIAGNOSTIC_CODES.has(code) ? code : "PIPELINE_REJECTED" };
    if (Number.isInteger(item?.attempt) && item.attempt >= 1 && item.attempt <= 20) row.attempt = item.attempt;
    if (Number.isInteger(item?.wordCount) && item.wordCount >= 0 && item.wordCount <= 10000) row.wordCount = item.wordCount;
    if (Number.isFinite(item?.score) && item.score >= 0 && item.score <= 10) row.score = Number(item.score.toFixed(2));
    if (typeof item?.passed === "boolean") row.passed = item.passed;
    if (item?.critic && Number.isFinite(item.critic.weakestScore)) row.criticMinimum = Number(item.critic.weakestScore.toFixed(2));
    return row;
  });
}

const PUBLIC_DIR = path.join(__dirname, "public");
const POLISH_LIMIT_WINDOW_MS = 60 * 1000; // 1 minute
const POLISH_LIMIT_MAX = 10;
// Locale validation helper
function isSupportedStoryLocale(lang) {
  return isContentLanguage(lang);
}
// =============================================================================
// Saint Angels Stories — Server
// AI-powered bedtime story generator for children aged 2–12
// =============================================================================


import express from "express";
import rateLimit from "express-rate-limit";
import cors from "cors";
import helmet from "helmet";
import compression from "compression";
import { applicationDefault, getApps, initializeApp as initializeAdminApp } from "firebase-admin/app";
import { getAuth as getAdminAuth } from "firebase-admin/auth";
import { getFirestore, FieldValue } from "firebase-admin/firestore";
import { getAppCheck } from "firebase-admin/app-check";

// Authenticated families behind one carrier NAT must not share an IP quota.
const generateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  keyGenerator: req => req.authUser?.uid ? `uid:${req.authUser.uid}` : `ip:${req.ip || "unknown"}`,
});

// Per-user sliding window rate limiter (in-memory, resets on restart)
const userRequests = new Map();
const activeRequests = new Set();

function isRateLimited(userId) {
  const now = Date.now();
  const windowMs = 10000;
  const maxRequests = 3;
  const timestamps = (userRequests.get(userId) || []).filter(t => now - t < windowMs);
  if (timestamps.length >= maxRequests) return true;
  if (!userRequests.has(userId) && userRequests.size >= 10000) {
    for (const [key, values] of userRequests) if (!values.length || now - values.at(-1) >= windowMs) userRequests.delete(key);
    if (userRequests.size >= 10000) userRequests.delete(userRequests.keys().next().value);
  }
  timestamps.push(now);
  userRequests.set(userId, timestamps);
  return false;
}

function releaseRateLimitReservation(userId) {
  if (!userId) return;
  const timestamps = userRequests.get(userId);
  if (!timestamps?.length) return;
  timestamps.pop();
  if (timestamps.length) userRequests.set(userId, timestamps);
  else userRequests.delete(userId);
}

// =============================
// Middleware definitions
// =============================
// Allowed origins are sourced from ALLOWED_ORIGINS (comma-separated) so we
// never deploy production with cors({ origin: "*" }) — a wildcard CORS would
// let any website on the internet trigger story generation against this
// server using a victim's stored Firebase token, spending the configured AI budget.
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "https://localhost,capacitor://localhost")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const ADMIN_ORIGINS = (process.env.ADMIN_ORIGINS || process.env.BASE_URL || "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
const CORS_ALLOWED_ORIGINS = new Set([...ALLOWED_ORIGINS, ...ADMIN_ORIGINS]);

const corsMiddleware = cors({
  origin(origin, callback) {
    // No Origin header → same-origin browser request, curl, or a native
    // mobile app (Capacitor uses capacitor:// which omits Origin). Allow it.
    if (!origin) return callback(null, true);
    if (CORS_ALLOWED_ORIGINS.has(origin)) return callback(null, true);
    // In dev with no allowlist configured, accept anything so local testing
    // doesn't require fiddling with env. Production preflight refuses to
    // boot when the allowlist is empty, so this branch is dev-only.
    if (process.env.NODE_ENV !== "production" && ALLOWED_ORIGINS.length === 0) {
      return callback(null, true);
    }
    logEvent(`Blocked by CORS: ${origin}`);
    return callback(new Error("Not allowed by CORS"));
  },
  credentials: true,
});
import { body, validationResult } from "express-validator";
import fs from "fs";
import https from "https";
import crypto from "node:crypto";
import { OAuth2Client } from "google-auth-library";

// Cost protection & runtime safety
import { budgetGuard }  from "./middleware/budget-guard.js";
import { createStoryBudget, createJobCostReservation } from "./services/story-cost-budget.js";
import { STORY_GEMINI_MODEL, STORY_HELPER_MODEL } from "./services/story-quality-passes.js";
import { requestTimeout }          from "./middleware/request-timeout.js";
import { queueGuard, acquireGenerationSlot }              from "./middleware/queue-guard.js";
import { getCachedProfile, setCachedProfile, invalidateProfile } from "./cache/profile-cache.js";
import RUNTIME_LIMITS              from "./config/runtime-limits.js";




import {
  EDITOR_SYSTEM_PROMPT,
  buildGrammarPrompt,
} from "./prompts.js";
// Phase 5 — Global Scaling & Premiumization
import { frameworkLoader } from "./story-engine/runtime/framework-loader.js";
import { calculateStoryQuality } from "./story-engine/analytics/story-quality-engine.js";
import { PremiumQualityValidator } from "./story-engine/validation/premium-quality-validator.js";
import { applyPostProcessing } from "./story-engine/runtime/story-runtime.js";
import { assessNarrativeQuality } from "./services/story-narrative-quality.js";

import {
  normalizeStoryOutput,
  detectStoryQualityIssues,
  assertStoryQuality,
  isStoryValid,
} from "./story-quality.js";
import { createCheckoutSession, handleWebhook, validateAndConsumeGuestOneoff, refundGuestOneoffClaim, cancelSubscription } from "./stripe.js";
import { generateStory as generateGeminiStory, DREAMBRAIN_SYSTEM_PROMPT } from "./services/ai-service.js";
import { DREAMBRAIN_POLICY_VERSION } from "./public/modules/dreambrain.js";
import { createGlobalDreamVault } from "./services/global-dream-vault.js";
import { isVertexConfigured } from "./services/genai-client.js";
import { enqueueStoryTask, isStoryQueueEnabled } from "./services/story-queue.js";
import { normalizeIdempotencyKey, validateStoryTaskInput } from "./services/story-task-contract.js";
import { storyQueueIds } from "./services/queue-routing.js";
import { controlEverlastingThread } from "./services/thread-controls.js";
import { recoveryShardFor, queryRecentJobs } from "./services/job-shards.js";
import { createStoryRecoveryExecutor } from "./services/story-recovery.js";
import { runInternalRecovery } from "./services/internal-operations.js";
import { recoverGooglePlayBilling, recordFailedRtdnEvent, classifyBillingProviderError } from "./services/billing-recovery.js";
import { recoverCommercialVoidedPurchases } from "./services/commercial-billing-maintenance.js";
import { configureFirestoreClient } from "./services/firestore-client.js";
import { cancelGooglePlayAccountSubscriptions } from "./services/account-subscriptions.js";
import { SecurityContractError, assertSafeJson, assertDocumentId, assertUid, assertOwnedChild, validateGenerationBoundary,
  validateThreadControlRequest, internalOidcRequirements, assertVerifiedInternalClaims, securityAlertRecord } from "./services/security-contracts.js";
import { parseRtdnEnvelope, classifyRtdnEvent } from "./services/google-play-billing.js";
import { createGooglePlayClient, verifyAndGrantPurchase, processRtdnPurchase, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked } from "./services/google-play-entitlements.js";
import { registerProfileLocalizationRoutes } from "./services/profile-localization.js";
import { translateStoryContent } from "./services/story-translation.js";
import { scoreLocalizedStoryQuality, requestedStoryCompanions } from "./services/localized-story-quality.js";
import { criticStory, buildTargetedRewriteFeedback } from "./services/story-quality-passes.js";
import { normalizeRecentThemes, normalizeDreamKeywords, buildRecentTheme, mergeHeroState } from "./services/story-memory.js";
import { normalizeCoreCanon, normalizeEverlastingHeroState, normalizeEverlastingThread, normalizeRecentChapters, updateEverlastingThreadFromResult, validateEverlastingApiInput, createEverlastingValidators, sanitizeEverlastingText } from "./services/everlasting-request.js";
import { isContentLanguage, normalizeContentLanguage, isEnglishContent, hasEnglishLeak, hasExpectedScript, countContentWords } from "./public/modules/story-locale.js";

// =============================================================================
// Environment / config
// =============================================================================
const AI_ENABLED = isVertexConfigured();
const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || "";
const REQUIRE_AUTH_FOR_AI_ROUTES = process.env.REQUIRE_AUTH_FOR_AI_ROUTES !== "false";
// Both environments enforce attestation. A staging label must not disable it.
const REQUIRE_APP_CHECK = true;
const USE_FULL_AI_PIPELINE = false;
const ADMIN_EMAILS = new Set((process.env.ADMIN_EMAILS || "")
  .split(",").map((value) => value.trim().toLowerCase()).filter(Boolean));
const ADMIN_UIDS = new Set((process.env.ADMIN_UIDS || "")
  .split(",").map((value) => value.trim()).filter(Boolean));
const ADMIN_DIAGNOSTICS_ENABLED = process.env.ADMIN_DIAGNOSTICS_ENABLED === "true";
const SERVICE_ROLE = String(process.env.SERVICE_ROLE || "").trim().toLowerCase();
const RUNTIME_ENVIRONMENT = process.env.STORY_ENVIRONMENT === "staging" || SERVICE_ROLE === "staging" ? "staging" : "production";
const STAGING_TEST_CREDITS_ENABLED = SERVICE_ROLE === "staging"
  && process.env.STAGING_TEST_CREDITS_ENABLED === "true";

// Only broad, child-safe themes may enter the shared inspiration pool. Never
// store names, locations, family details, photos, or free-form profile text.
const SHARED_THEME_KEYWORDS = new Set([
  "animals", "art", "football", "sport", "dance", "dinosaurs", "dragons",
  "elephants", "fairies", "friendship", "magic", "mermaids", "music",
  "nature", "pirates", "princesses", "robots", "science", "space",
  "superheroes", "trains", "unicorns", "vehicles", "cooking", "reading",
]);

function extractSharedThemeKeywords(values = []) {
  return [...new Set(values
    .flatMap((value) => String(value || "").toLowerCase().split(/[^a-z]+/))
    .filter((word) => SHARED_THEME_KEYWORDS.has(word))
  )].slice(0, 5);
}

async function recordSharedThemeKeywords(db, keywords, language) {
  if (!db || !Array.isArray(keywords) || !keywords.length) return;
  for (const keyword of extractSharedThemeKeywords(keywords)) {
    const ref = db.collection("globalKeywords").doc(keyword);
    const shard = ref.collection("countShards").doc(String(crypto.randomInt(64)));
    await db.runTransaction(async tx => {
      const metadata = await tx.get(ref);
      if (!metadata.exists) tx.create(ref, { keyword, language: String(language || "en-GB").slice(0, 10) });
      tx.set(shard, { count: FieldValue.increment(1) }, { merge: true });
    });
  }
}
// =============================
// App init
// =============================
const app = express();
const internalOidcVerifier = new OAuth2Client();

async function verifyInternalOidcRequest(req, { audience, serviceAccount }) {
  const requirements = internalOidcRequirements(req, { audience, serviceAccount });
  try {
    const ticket = await internalOidcVerifier.verifyIdToken({ idToken: requirements.idToken, audience: requirements.audience });
    return assertVerifiedInternalClaims(ticket.getPayload(), requirements);
  } catch (error) {
    if (error instanceof SecurityContractError) throw error;
    throw new SecurityContractError("INTERNAL_OIDC_TOKEN_INVALID", 401);
  }
}

// Worker endpoint. Cloud Run IAM is only the outer boundary; verify the
// Cloud Tasks OIDC token here as well so SERVICE_ROLE cannot be forged.
app.post("/internal/story-worker", express.json({ limit: "8kb" }), async (req, res) => {
  if (process.env.SERVICE_ROLE !== "worker") return res.status(404).json({ error: "not_found" });
  const expectedAudience = String(process.env.WORKER_OIDC_AUDIENCE || process.env.BASE_URL || "").replace(/\/$/, "");
  const expectedEmail = String(process.env.WORKER_OIDC_SERVICE_ACCOUNT || "").trim().toLowerCase();
  try { await verifyInternalOidcRequest(req, { audience: expectedAudience, serviceAccount: expectedEmail }); }
  catch (error) {
    const status = error.status === 503 ? 503 : 401;
    console.log(JSON.stringify(securityAlertRecord("security.oidc_rejected", { code: error.code, route: "story-worker", status })));
    return res.status(status).json({ error: "worker_auth_failed" });
  }
  let jobId;
  try {
    assertSafeJson(req.body, { maxBytes: 8192 });
    if (Object.keys(req.body).some(key => !["type", "version", "jobId", "uid", "idempotencyKey", "queue"].includes(key))
      || req.body.type !== "saint-angels-story-generation" || req.body.version !== 1
      || !storyQueueIds(RUNTIME_ENVIRONMENT, Number(process.env.STORY_QUEUE_SHARD_COUNT || 1)).includes(req.body.queue)) throw new Error("INVALID_TASK");
    validateStoryTaskInput(req.body);
    jobId = assertDocumentId(req.body.jobId, "job");
    assertUid(req.body.uid);
  } catch { return res.status(400).json({ error: "invalid_job" }); }
  try {
    const db = getFirestoreDb();
    const jobSnap = await db.collection(JOBS_COLLECTION).doc(jobId).get();
    if (!jobSnap.exists || !jobSnap.data()?.uid) return res.status(404).json({ error: "job_not_found" });
    if (jobSnap.data().uid !== req.body.uid || jobSnap.data().idempotencyKey !== req.body.idempotencyKey) return res.status(403).json({ error: "task_owner_mismatch" });
    if ((jobSnap.data().environment || "production") !== RUNTIME_ENVIRONMENT) return res.status(409).json({ error: "job_environment_mismatch" });
    const processed = await processFirestoreJob(jobId, db);
    return processed === false ? res.status(500).json({ error: "worker_failed" }) : res.status(204).end();
  } catch (error) {
    logEvent("[WORKER] task failed", { jobId });
    return res.status(500).json({ error: "worker_failed" });
  }
});

// Security Headers
app.post("/internal/recovery/run", express.json({ limit: "2kb" }), async (req, res) => {
  if (SERVICE_ROLE !== "worker") return res.status(404).json({ error: "not_found" });
  try {
    await verifyInternalOidcRequest(req, {
      audience: process.env.RECOVERY_OIDC_AUDIENCE || "",
      serviceAccount: process.env.RECOVERY_OIDC_SERVICE_ACCOUNT || "",
    });
  } catch (error) {
    const status = error.status === 503 ? 503 : 401;
    console.log(JSON.stringify(securityAlertRecord("security.oidc_rejected", { code: error.code, route: "story-worker", status })));
    return res.status(status).json({ error: "recovery_auth_failed" });
  }
  try {
    const db = getFirestoreDb();
    const storyRecovery = createStoryRecoveryExecutor({ db, environment: RUNTIME_ENVIRONMENT,
      processFirestoreJob, refundStory, releaseGenerationLock, dispatchPendingJob: dispatchRecoveredPendingJob,
      config: { migrateLegacy: true }, jobsCollection: JOBS_COLLECTION });
    const result = await runInternalRecovery({ input: req.body, db, environment: RUNTIME_ENVIRONMENT, storyRecovery,
      billingRecovery: options => recoverGooglePlayBilling({ ...options, playApi: googlePlayApi, fieldValue: FieldValue,
        enabled: process.env.GOOGLE_PLAY_BILLING_ENABLED === "true",
        rtdnEnabled: process.env.GOOGLE_PLAY_RTDN_ENABLED === "true" }),
      voidedRecovery: options => recoverCommercialVoidedPurchases({ ...options, playApi: googlePlayApi,
        packageName: process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app",
        enabled: process.env.GOOGLE_PLAY_BILLING_ENABLED === "true",
        rtdnEnabled: process.env.GOOGLE_PLAY_RTDN_ENABLED === "true" }) });
    return res.status(result.retryable ? 503 : 200).json(result);
  } catch (error) {
    return res.status(error.status === 400 ? 400 : 503).json({ error: "recovery_retry_required" });
  }
});

app.post("/internal/recovery/replay", express.json({ limit: "1kb" }), async (req, res) => {
  if (SERVICE_ROLE !== "worker") return res.status(404).json({ error: "not_found" });
  try {
    await verifyInternalOidcRequest(req, { audience: process.env.RECOVERY_OIDC_AUDIENCE || "",
      serviceAccount: process.env.RECOVERY_REPLAY_SERVICE_ACCOUNT || "" });
  } catch (error) { return res.status(error.status === 503 ? 503 : 401).json({ error: "replay_auth_failed" }); }
  try {
    assertSafeJson(req.body, { maxBytes: 1024 });
    if (Object.keys(req.body).length !== 1) return res.status(400).json({ error: "invalid_replay" });
    const jobId = assertDocumentId(req.body.jobId, "job");
    const db = getFirestoreDb();
    const executor = createStoryRecoveryExecutor({ db, environment: RUNTIME_ENVIRONMENT,
      processFirestoreJob, refundStory, releaseGenerationLock, dispatchPendingJob: dispatchRecoveredPendingJob });
    const result = await executor.replayTerminal({ jobId });
    return res.status(result.retryable ? 503 : 200).json(result);
  } catch (error) { return res.status(error.status === 400 ? 400 : 503).json({ error: "replay_retry_required" }); }
});

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'", 
        "'unsafe-inline'", 
        "https://www.gstatic.com", 
        "https://apis.google.com",
        "https://www.google.com",
        "https://*.googleapis.com",
        "https://recaptchaenterprise.googleapis.com"
      ],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "https://*.stripe.com", "https://*.googleusercontent.com", "https://*.gstatic.com", "https://www.google.com"],
      connectSrc: [
        "'self'", 
        "https://*.googleapis.com", 
        "https://*.firebaseio.com", 
        "https://*.firebasestorage.app",
        "https://www.gstatic.com",
        "https://fonts.gstatic.com",
        "https://www.google.com",
        "https://content-firebaseappcheck.googleapis.com"
      ],
      frameSrc: ["'self'", "https://*.stripe.com"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

// Gzip compression for faster asset delivery
app.use(compression());

app.use(corsMiddleware);

// Request ID
app.use((req, _res, next) => {
  req.requestId = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
  next();
});

app.use(budgetGuard);




function normalizeGenerateMode(mode) {
  switch (mode) {
    case "sleepy":
    case "medium-surprise":
      return mode === "medium-surprise" ? "random" : "sleepy";
    case "long-surprise":
      // Keep the public legacy name accepted, but give the worker a stable
      // semantic mode. Prompt and quality logic must not depend on a UI label.
      return "adventure";
    case "therapeutic":
    case "custom":
      return "hero";
    case "family-magic":
      return "family-magic";
    default:
      return mode;
  }
}

// Helper: Hash an IP address for rate-limit key generation
function ipKeyGenerator(ip) {
  return crypto.createHash("sha256").update(ip || "").digest("hex").substring(0, 16);
}

// Helper: Return token budget based on story length and pipeline stage
function getStoryTokenBudget(length, stage, dialect, storyType) {
  const isNonEnglish = dialect && !["en", "en-GB", "en-US", "en-gb", "en-us"].includes(dialect);
  const budgets = {
    sample:   { story: 600,  editor: 600,  validator: 600,  title: 40,  delivery: 500 },
    short:    { story: 700,  editor: 700,  validator: 700,  title: 40,  delivery: 600 },
    medium:   { story: 1800, editor: 1800, validator: 1800, title: 40,  delivery: 1600 },
    long:     { story: 3200, editor: 3200, validator: 3200, title: 40,  delivery: 2800 },
    keepsake: { story: 2400, editor: 2400, validator: 2400, title: 60,  delivery: 2200 },
  };
  // Route by storyType overrides first
  const key = storyType === "oneoff-sample" ? "sample"
            : storyType === "keepsake" ? "keepsake"
            : (length in budgets ? length : "medium");
  const row = budgets[key] ?? budgets.medium;
  const base = row[stage] ?? 1400;
  return isNonEnglish ? Math.ceil(base * 1.15) : base;
}

// Helper: Get Firestore instance
function getFirestoreDb() {
  // getAdminAuth() only reads the default app; it does not create one.
  // Readiness and background Firestore work must use the same ADC initializer
  // as authenticated routes before requesting the Firestore client.
  if (!getApps().length) getFirebaseAdminInstance();
  return configureFirestoreClient(getFirestore());
}

// =============================================================================
// Subscription helpers
// =============================================================================

function addOneMonth(ts) {
  const d = new Date(ts);
  d.setMonth(d.getMonth() + 1);
  return d.getTime();
}

function billingLedgerRef(db, uid) {
  return db.collection("users").doc(uid).collection(RUNTIME_ENVIRONMENT === "staging" ? "stagingBilling" : "billing").doc("ledger");
}

function billingProfileRef(db, uid) {
  const root = db.collection("users").doc(uid);
  return RUNTIME_ENVIRONMENT === "staging" ? root.collection("stagingBilling").doc("profile") : root;
}

function readBillingBuckets(userData = {}, ledgerData = {}) {
  const paidFallback = RUNTIME_ENVIRONMENT === "production" ? userData : {};
  return {
    monthlyRemaining: Math.max(0, Number(ledgerData.monthlyRemaining ?? paidFallback.monthlyRemaining ?? paidFallback.storiesRemaining ?? 0)),
    bonusCredits: Math.max(0, Number(ledgerData.bonusCredits ?? paidFallback.bonusCredits ?? paidFallback.extraStoryCredits ?? 0)),
    starterCredits: Math.max(0, Number(ledgerData.starterCredits ?? paidFallback.starterCredits ?? 0)),
    stagingTestCredits: STAGING_TEST_CREDITS_ENABLED
      ? Math.max(0, Number(ledgerData.stagingTestCredits ?? paidFallback.stagingTestCredits ?? 0))
      : 0,
  };
}

// Expiry is not a payment. Only a verified provider renewal may grant a new
// monthly allowance; the calendar must never mint another thirty credits.
async function ensureSubscriptionFresh(uid, userData, db) {
  if (RUNTIME_ENVIRONMENT === "production" && !userData.isSubscribed) return userData;
  let authoritative = userData;
  await db.runTransaction(async (tx) => {
    const userRef = db.collection("users").doc(uid);
    const paidRef = billingProfileRef(db, uid);
    const ledgerRef = billingLedgerRef(db, uid);
    const [userSnap, ledgerSnap, paidSnap] = await Promise.all([tx.get(userRef), tx.get(ledgerRef), tx.get(paidRef)]);
    const current = paidSnap.exists ? paidSnap.data() : {};
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    authoritative = RUNTIME_ENVIRONMENT === "staging"
      ? { ...(userSnap.exists ? userSnap.data() : {}), ...current, ...readBillingBuckets({}, ledger), isSubscribed: current.isSubscribed === true, isPremium: current.isPremium === true, oneOffAvailable: false }
      : current;
    const rawExpiry = ledger.billingCycleEnd ?? current.subscriptionExpiryTime ?? current.subscriptionEndDate;
    const expiry = typeof rawExpiry === "number" ? rawExpiry : Date.parse(rawExpiry || "");
    if (!current.isSubscribed || (Number.isFinite(expiry) && expiry > Date.now())) return;
    if (!userSnap.exists) return;
    const expired = { isSubscribed: false, isPremium: false, monthlyRemaining: 0, storiesRemaining: 0 };
    tx.set(paidRef, expired, { merge: true });
    tx.set(ledgerRef, { uid, monthlyRemaining: 0, updatedAt: Date.now() }, { merge: true });
    authoritative = { ...authoritative, ...expired };
  });
  return authoritative;
}

// Total paid credits a user has right now — sum, not nullish-coalesce.
// The previous `??` chain hid extras and one-offs whenever storiesRemaining
// was 0 (a real value, not null), so a subscribed user with both buckets
// only saw the first number. Always sum.
function getTotalCredits(userData = {}) {
  const subBucket = Number(userData.monthlyRemaining ?? userData.storiesRemaining ?? 0);
  const extras   = Number(userData.bonusCredits ?? userData.extraStoryCredits ?? 0);
  const starter = Number(userData.starterCredits ?? 0);
  const staging = STAGING_TEST_CREDITS_ENABLED ? Number(userData.stagingTestCredits ?? 0) : 0;
  const oneOff   = userData.oneOffAvailable ? 1 : 0;
  return subBucket + extras + starter + staging + oneOff;
}

function idempotencyDocId(key) {
  return crypto.createHash("sha256").update(String(key)).digest("hex");
}

function stableRequestFingerprint(value) {
  const normalize = (input) => {
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === "object") return Object.keys(input).sort().reduce((out, key) => {
      if (key !== "idempotencyKey") out[key] = normalize(input[key]);
      return out;
    }, {});
    return input;
  };
  return crypto.createHash("sha256").update(JSON.stringify(normalize(value))).digest("hex");
}

// Consume one story credit in a Firestore transaction so concurrent Cloud Run
// instances cannot spend the same balance or drive a bucket negative. When a
// client key is supplied, the key reservation and credit deduction are atomic.
async function consumeStory(uid, userData, db, { idempotencyKey = null, jobId = null, requestFingerprint = null, childId = null } = {}) {
  jobId ||= crypto.randomUUID();
  const ref = db.collection("users").doc(uid);
  const paidRef = billingProfileRef(db, uid);
  const intentRef = db.collection("storyCreditIntents").doc(jobId);
  const deletionRef = db.collection("accountDeletions").doc(uid);
  const ledgerRef = billingLedgerRef(db, uid);
  const idemRef = idempotencyKey ? db.collection("storyIdempotency").doc(idempotencyDocId(idempotencyKey)) : null;
  return db.runTransaction(async (tx) => {
    if ((await tx.get(deletionRef)).exists) throw new Error("ACCOUNT_DELETING");
    if (idemRef) {
      const idem = await tx.get(idemRef);
      if (idem.exists) {
        const record = idem.data() || {};
        if (record.uid !== uid) throw new Error("IDEMPOTENCY_KEY_OWNER_MISMATCH");
        if (record.requestFingerprint && record.requestFingerprint !== requestFingerprint) throw new Error("IDEMPOTENCY_KEY_REQUEST_MISMATCH");
        return { ok: true, reused: true, jobId: record.jobId, consumed: null };
      }
    }
    const snap = await tx.get(ref);
    if (!snap.exists) throw new Error("ACCOUNT_NOT_FOUND");
    const current = snap.data();
    if (childId) assertOwnedChild(current, childId);
    const ledgerSnap = await tx.get(ledgerRef);
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    if (ledger.environment !== undefined && ledger.environment !== RUNTIME_ENVIRONMENT) throw new Error("BILLING_ENVIRONMENT_MISMATCH");
    if (ledger.uid && ledger.uid !== uid) throw new Error("BILLING_OWNER_MISMATCH");
    const buckets = readBillingBuckets(current, ledger);
    const consumedCycle = ledger.monthlyCreditOrderId ?? ledger.subscriptionOrderId ?? current.subscriptionOrderId
      ?? ledger.billingCycleStart ?? current.subscriptionStartDate ?? null;
    const consumedTokenHash = ledger.monthlyCreditTokenHash ?? ledger.googlePlayPurchaseTokenHash ?? current.googlePlayPurchaseTokenHash ?? null;
    const packageName = (typeof process !== "undefined" && process.env.GOOGLE_PLAY_PACKAGE_NAME) || "com.saintangelsstories.app";
    const providerLinked = !!consumedTokenHash || ledger.monthlyCreditOrderId != null;
    if (providerLinked && !ledgerSnap.exists) throw new Error("BILLING_LEDGER_MISSING");
    // Read the durable paid-cycle fence before ANY writes, including independent
    // buckets. A concurrent confirmed void must invalidate this transaction.
    const orderSnap = typeof consumedCycle === "string" && consumedCycle.length
      ? await tx.get(googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, consumedCycle)) : null;
    const order = orderSnap?.exists ? orderSnap.data() : null;
    if (order) {
      if ((order.environment === undefined ? "production" : order.environment) !== RUNTIME_ENVIRONMENT) throw new Error("GOOGLE_PLAY_ENVIRONMENT_MISMATCH");
      if (order.packageName !== packageName || (order.orderId !== consumedCycle && !(order.accountDeleted && order.orderId == null))) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
      if (order.uid !== uid && !(order.accountDeleted && order.uid == null)) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
      if (!order.accountDeleted && (!consumedTokenHash || order.tokenHash !== consumedTokenHash)) throw new Error("GOOGLE_PLAY_TOKEN_MISMATCH");
    }
    const monthlyBlocked = ["suspended", "revoked", "expired"].includes(ledger.monthlyCreditState)
      || order?.accountDeleted || ["revoked", "expired", "partial_review", "unresolved_void"].includes(order?.state)
      || (providerLinked && (!ledgerSnap.exists || !order));
    let consumed = null;
    let starterAllocation = null, starterOrder = null;
    const starterAllocations = googlePlayStarterAllocations(ledger);
    // FIFO among known private receipts; unassociated pooled credits remain a
    // distinct legacy source, never an invented purchase token/order.
    if ((monthlyBlocked || buckets.monthlyRemaining <= 0) && buckets.starterCredits > 0) {
      const candidate = [...starterAllocations].sort((a, b) => a.orderId.localeCompare(b.orderId)).find(r => r.remaining > 0);
      if (candidate) {
        const snap = await tx.get(googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, candidate.orderId));
        starterOrder = snap.data();
        if (!starterOrder || starterOrder.accountDeleted || ["revoked", "expired", "unresolved_void", "partial_review"].includes(starterOrder.state)) throw new Error("GOOGLE_PLAY_STARTER_ORDER_UNRESOLVED");
        if ((starterOrder.environment ?? "production") !== RUNTIME_ENVIRONMENT || starterOrder.uid !== uid || starterOrder.packageName !== packageName
          || starterOrder.orderId !== candidate.orderId || starterOrder.tokenHash !== candidate.tokenHash) throw new Error("GOOGLE_PLAY_STARTER_ORDER_MISMATCH");
        starterAllocation = starterAllocations.find(r => r.orderId === candidate.orderId);
      }
    }
    if (!monthlyBlocked && buckets.monthlyRemaining > 0) {
      tx.set(ledgerRef, { uid, monthlyRemaining: buckets.monthlyRemaining - 1, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { monthlyRemaining: buckets.monthlyRemaining - 1, storiesRemaining: buckets.monthlyRemaining - 1 }, { merge: true });
      consumed = "monthlyRemaining";
    } else if (buckets.starterCredits > 0) {
      if (starterAllocation) starterAllocation.remaining--;
      tx.set(ledgerRef, { uid, starterCredits: buckets.starterCredits - 1, starterAllocations, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { starterCredits: buckets.starterCredits - 1 }, { merge: true });
      consumed = "starterCredits";
    } else if (buckets.bonusCredits > 0) {
      tx.set(ledgerRef, { uid, bonusCredits: buckets.bonusCredits - 1, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { bonusCredits: buckets.bonusCredits - 1, extraStoryCredits: buckets.bonusCredits - 1 }, { merge: true });
      consumed = "bonusCredits";
    } else if (buckets.stagingTestCredits > 0) {
      tx.set(ledgerRef, { uid, stagingTestCredits: buckets.stagingTestCredits - 1, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { stagingTestCredits: buckets.stagingTestCredits - 1 }, { merge: true });
      consumed = "stagingTestCredits";
    } else if (RUNTIME_ENVIRONMENT === "production" && current.oneOffAvailable === true) {
      tx.update(ref, { oneOffAvailable: false });
      consumed = "oneOff";
    } else {
      return { ok: false, message: "🌙 Tonight's stories are complete. Continue the magic with 10 more stories, or rest until tomorrow." };
    }
    tx.create(intentRef, { uid, jobId, idempotencyKey, requestFingerprint, consumed,
      consumedCycle: consumed === "monthlyRemaining" ? consumedCycle : null,
      consumedTokenHash: consumed === "monthlyRemaining" ? consumedTokenHash : null,
      packageName: (consumed === "monthlyRemaining" && providerLinked) || starterAllocation ? packageName : null,
      starterOrderId: consumed === "starterCredits" ? starterAllocation?.orderId || null : null,
      starterTokenHash: consumed === "starterCredits" ? starterAllocation?.tokenHash || null : null,
      consumedRefundNumerator: (consumed === "monthlyRemaining" ? order : starterOrder)?.refundNumerator || "0",
      consumedRefundDenominator: (consumed === "monthlyRemaining" ? order : starterOrder)?.refundDenominator || "1",
      starterAllocationVersion: consumed === "starterCredits" ? 1 : null,
      starterMigrationVersionAtDebit: consumed === "starterCredits" ? ledger.starterAllocationMigration?.version || 0 : null,
      status: "consumed", environment: RUNTIME_ENVIRONMENT, recoveryShard: recoveryShardFor(jobId), createdAt: Date.now() });
    if (idemRef) tx.create(idemRef, { uid, jobId, idempotencyKey, requestFingerprint, consumed, createdAt: Date.now() });
    return { ok: true, consumed, jobId };
  });
}

// Reverse a consumption once on pipeline failure. The per-job ledger prevents
// worker/sweeper races from returning the same credit twice.
async function refundStory(uid, consumed, db, jobId = null, { expectedWorkerId = null } = {}) {
  if (!consumed) return;
  if (!db) return;
  const userRef = db.collection("users").doc(uid);
  const paidRef = billingProfileRef(db, uid);
  const billingRef = billingLedgerRef(db, uid);
  const ledgerRef = jobId ? db.collection("creditRefunds").doc(jobId) : null;
  const disposition = await db.runTransaction(async (tx) => {
    if ((await tx.get(db.collection("accountDeletions").doc(uid))).exists) return;
    const intentRef = jobId ? db.collection("storyCreditIntents").doc(jobId) : null;
    const intent = intentRef ? await tx.get(intentRef) : null;
    if (intent?.exists && (intent.data().environment === undefined ? "production" : intent.data().environment) !== RUNTIME_ENVIRONMENT) throw new Error("JOB_ENVIRONMENT_MISMATCH");
    const intentData = intent?.exists ? intent.data() : {};
    if (intent?.exists && (intentData.uid !== uid || intentData.consumed !== consumed)) throw new Error("CREDIT_INTENT_OWNER_MISMATCH");
    if (intentData.status === "completed") throw new Error("JOB_FINALIZATION_PENDING");
    const job = jobId ? await tx.get(db.collection(JOBS_COLLECTION).doc(jobId)) : null;
    if (job?.exists) {
      const data = job.data();
      if ((data.environment === undefined ? "production" : data.environment) !== RUNTIME_ENVIRONMENT) throw new Error("JOB_ENVIRONMENT_MISMATCH");
      if (data.uid !== uid || (data.consumed && data.consumed !== consumed)) throw new Error("CREDIT_INTENT_OWNER_MISMATCH");
      if (data.status === "done" || data.acceptedResult) throw new Error("JOB_FINALIZATION_PENDING");
      if (expectedWorkerId && (data.status !== "running" || data.workerId !== expectedWorkerId || Number(data.leaseUntil || 0) <= Date.now())) throw new Error("JOB_LEASE_LOST");
      if (data.status === "running" && Number(data.leaseUntil || 0) > Date.now() && data.workerId !== expectedWorkerId) throw new Error("JOB_LEASE_LOST");
    }
    if (ledgerRef) {
      const existing = await tx.get(ledgerRef);
      if (existing.exists) {
        if (existing.data().uid !== uid || existing.data().consumed !== consumed) throw new Error("REFUND_OWNER_MISMATCH");
        return existing.data().disposition === "suppressed" ? "suppressed"
          : Number.isFinite(existing.data().refundedAt) ? "refunded" : undefined;
      }
    }
    const userSnap = await tx.get(userRef);
    const ledgerSnap = await tx.get(billingRef);
    if (!userSnap.exists) return; // Never resurrect a deleted profile.
    const user = userSnap.data();
    const ledger = ledgerSnap.exists ? ledgerSnap.data() : {};
    const paidUser = RUNTIME_ENVIRONMENT === "production" ? user : {};
    if (ledger.environment !== undefined && ledger.environment !== RUNTIME_ENVIRONMENT) throw new Error("BILLING_ENVIRONMENT_MISMATCH");
    if (ledger.uid && ledger.uid !== uid) throw new Error("BILLING_OWNER_MISMATCH");
    const monthly = consumed === "monthlyRemaining" || consumed === "storiesRemaining";
    const consumedCycle = intentData.consumedCycle ?? null;
    const currentCycle = typeof consumedCycle === "number"
      ? ledger.billingCycleStart ?? paidUser.subscriptionStartDate ?? null
      : ledger.monthlyCreditOrderId ?? ledger.subscriptionOrderId ?? paidUser.subscriptionOrderId
        ?? ledger.billingCycleStart ?? paidUser.subscriptionStartDate ?? null;
    const changedCycle = consumedCycle != null && currentCycle != null && consumedCycle !== currentCycle;
    const packageName = (typeof process !== "undefined" && process.env.GOOGLE_PLAY_PACKAGE_NAME) || "com.saintangelsstories.app";
    if (monthly && intentData.packageName && intentData.packageName !== packageName) throw new Error("GOOGLE_PLAY_PACKAGE_MISMATCH");
    // Never turn a legacy timestamp into a provider order or infer an old token
    // from the new cycle. Only the consumed source can identify the old receipt.
    const tokenHash = intentData.consumedTokenHash ?? (!changedCycle
      ? ledger.monthlyCreditTokenHash ?? ledger.googlePlayPurchaseTokenHash ?? paidUser.googlePlayPurchaseTokenHash ?? null : null);
    const orderSnap = monthly && typeof consumedCycle === "string" && consumedCycle.length
      ? await tx.get(googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, consumedCycle)) : null;
    const order = orderSnap?.exists ? orderSnap.data() : null;
    if (order) {
      if ((order.environment === undefined ? "production" : order.environment) !== RUNTIME_ENVIRONMENT) throw new Error("GOOGLE_PLAY_ENVIRONMENT_MISMATCH");
      if (order.packageName !== packageName || (order.orderId !== consumedCycle && !(order.accountDeleted && order.orderId == null))) throw new Error("GOOGLE_PLAY_ORDER_MISMATCH");
      if (order.uid !== uid && !(order.accountDeleted && order.uid == null)) throw new Error("PURCHASE_TOKEN_OWNER_MISMATCH");
      if (!tokenHash || order.tokenHash !== tokenHash) throw new Error("GOOGLE_PLAY_TOKEN_MISMATCH");
    }
    let starterOrder = null, starterRef = null, sourceAllocation = null;
    const starterAllocations = googlePlayStarterAllocations(ledger);
    if (consumed === "starterCredits" && intentData.starterOrderId) {
      if (intentData.packageName !== packageName || !intentData.starterTokenHash) throw new Error("GOOGLE_PLAY_STARTER_ORDER_MISMATCH");
      starterRef = googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, intentData.starterOrderId);
      starterOrder = (await tx.get(starterRef)).data();
      if (!starterOrder) throw new Error("REFUND_ORDER_UNRESOLVED");
      if ((starterOrder.environment ?? "production") !== RUNTIME_ENVIRONMENT || starterOrder.packageName !== packageName || starterOrder.orderId !== intentData.starterOrderId
        || (starterOrder.uid !== uid && !starterOrder.accountDeleted) || starterOrder.tokenHash !== intentData.starterTokenHash) throw new Error("GOOGLE_PLAY_STARTER_ORDER_MISMATCH");
      sourceAllocation = starterAllocations.find(r => r.orderId === intentData.starterOrderId && r.tokenHash === intentData.starterTokenHash);
      if (!sourceAllocation && !starterOrder.accountDeleted && starterOrder.state !== "revoked") throw new Error("REFUND_STARTER_PROVENANCE_UNRESOLVED");
    }
    // Old jobs without a source receipt must not recreate a financially removed
    // pooled unit. New unassociated debits carry a private versioned receipt.
    if (consumed === "starterCredits" && !intentData.starterOrderId && intentData.starterMigrationVersionAtDebit !== 1 && ledger.starterAllocationMigration?.version === 1) throw new Error("REFUND_STARTER_PROVENANCE_UNRESOLVED");
    const refundSource = monthly ? order : starterOrder;
    const consumedN = BigInt(intentData.consumedRefundNumerator || "0"), consumedD = BigInt(intentData.consumedRefundDenominator || "1");
    const sourceN = BigInt(refundSource?.refundNumerator || "0"), sourceD = BigInt(refundSource?.refundDenominator || "1");
    const partialChanged = refundSource && sourceN > 0n && sourceN < sourceD && sourceN * consumedD > consumedN * sourceD;
    const recoveryOrdinal = Math.max(0, Number(refundSource?.failedStoryRefundOrdinal) || 0) + 1;
    const proportionalSuppressed = partialChanged && googlePlayRefundUnitRevoked({ refundNumerator: (sourceN * consumedD - consumedN * sourceD).toString(),
      refundDenominator: (sourceD * (consumedD - consumedN)).toString() }, recoveryOrdinal);
    const confirmed = (consumed === "starterCredits" && (starterOrder?.accountDeleted || ["revoked", "expired"].includes(starterOrder?.state))) || proportionalSuppressed || monthly && (order?.accountDeleted || ["revoked", "expired"].includes(order?.state)
      || (consumedCycle != null && currentCycle != null && consumedCycle === currentCycle && ["revoked", "expired"].includes(ledger.monthlyCreditState)));
    if (confirmed) {
      if (!ledgerRef) throw new Error("REFUND_JOB_ID_REQUIRED");
      const reason = proportionalSuppressed ? "proportional_refund" : (refundSource?.accountDeleted ? "account_deleted" : ["revoked", "expired"].includes(refundSource?.state) ? refundSource.state : ledger.monthlyCreditState);
      if (partialChanged) tx.set(monthly ? googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, consumedCycle) : starterRef, { failedStoryRefundOrdinal: recoveryOrdinal }, { merge: true });
      tx.create(ledgerRef, { uid, consumed, environment: RUNTIME_ENVIRONMENT, disposition: "suppressed",
        reason, consumedCycle, consumedTokenHash: tokenHash, creditRestored: false, disposedAt: Date.now() });
      if (intent?.exists) tx.update(intentRef, { status: "refund_suppressed", refundDisposition: "suppressed", refundReason: reason, disposedAt: Date.now() });
      return "suppressed";
    }
    if (monthly && ["partial_review", "unresolved_void"].includes(order?.state)) throw new Error("REFUND_REVIEW_REQUIRED");
    if (monthly && (intentData.consumedTokenHash || intentData.packageName) && typeof consumedCycle === "string" && !order) throw new Error("REFUND_ORDER_UNRESOLVED");
    if (monthly && consumedCycle == null && (tokenHash || ledger.monthlyCreditOrderId != null)) throw new Error("REFUND_CYCLE_UNRESOLVED");
    if (monthly && !changedCycle && ["revoked", "expired"].includes(ledger.monthlyCreditState)) throw new Error("REFUND_CYCLE_UNRESOLVED");
    if (!ledgerSnap.exists && (monthly || RUNTIME_ENVIRONMENT === "staging")) throw new Error("BILLING_LEDGER_MISSING");
    if (partialChanged) tx.set(monthly ? googlePlayOrderRef(db, RUNTIME_ENVIRONMENT, packageName, consumedCycle) : starterRef, { failedStoryRefundOrdinal: recoveryOrdinal }, { merge: true });
    if (consumed === "oneOff" && RUNTIME_ENVIRONMENT === "production") tx.set(userRef, { oneOffAvailable: true }, { merge: true });
    else if (consumed === "stagingTestCredits" && STAGING_TEST_CREDITS_ENABLED) {
      const restored = Math.max(0, Number(ledger.stagingTestCredits ?? paidUser.stagingTestCredits ?? 0)) + 1;
      if (ledgerSnap.exists) tx.set(billingRef, { uid, stagingTestCredits: restored, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { stagingTestCredits: restored }, { merge: true });
    }
    else if (consumed === "starterCredits") {
      const restored = Math.max(0, Number(ledger.starterCredits ?? paidUser.starterCredits ?? 0)) + 1;
      if (sourceAllocation) sourceAllocation.remaining = Math.min(sourceAllocation.originalGrant, sourceAllocation.remaining + 1);
      if (ledgerSnap.exists) tx.set(billingRef, { uid, starterCredits: restored, starterAllocations, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { starterCredits: restored }, { merge: true });
    }
    else if (consumed === "monthlyRemaining" || consumed === "storiesRemaining") {
      const currentMonthly = Math.max(0, Number(ledger.monthlyRemaining ?? paidUser.monthlyRemaining ?? paidUser.storiesRemaining ?? 0));
      if (!changedCycle && ledger.monthlyCreditState === "suspended") {
        const parked = Math.max(0, Math.min(30, Number(ledger.monthlySuspendedRemaining) || 0));
        if (parked >= 30) throw new Error("REFUND_SUSPENDED_CAP_REVIEW_REQUIRED");
        tx.set(billingRef, { uid, monthlySuspendedRemaining: Math.min(30, parked + 1), updatedAt: Date.now() }, { merge: true });
      } else if (!changedCycle && currentMonthly < 30) {
        const restoredMonthly = Math.min(30, currentMonthly + 1);
        tx.set(billingRef, { uid, monthlyRemaining: restoredMonthly, updatedAt: Date.now() }, { merge: true });
        tx.set(paidRef, { monthlyRemaining: restoredMonthly, storiesRemaining: restoredMonthly }, { merge: true });
      } else {
        // A paid renewal may already have restored the new month's allowance.
        // Preserve the old owed unit separately rather than losing it at cap30.
        const restoredBonus = Math.max(0, Number(ledger.bonusCredits ?? paidUser.bonusCredits ?? paidUser.extraStoryCredits ?? 0)) + 1;
        tx.set(billingRef, { uid, bonusCredits: restoredBonus, updatedAt: Date.now() }, { merge: true });
        tx.set(paidRef, { bonusCredits: restoredBonus, extraStoryCredits: restoredBonus }, { merge: true });
      }
    } else {
      const restored = Math.max(0, Number(ledger.bonusCredits ?? paidUser.bonusCredits ?? paidUser.extraStoryCredits ?? 0)) + 1;
      if (ledgerSnap.exists) tx.set(billingRef, { uid, bonusCredits: restored, updatedAt: Date.now() }, { merge: true });
      tx.set(paidRef, { bonusCredits: restored, extraStoryCredits: restored }, { merge: true });
    }
    if (ledgerRef) tx.create(ledgerRef, { uid, consumed, refundedAt: Date.now() });
    if (intent?.exists) tx.update(intentRef, { status: "refunded", refundedAt: Date.now() });
    return "refunded";
  });
  if (disposition === "refunded") logEvent(`[REFUND] ${consumed} refunded for ${uid}`);
  else if (disposition === "suppressed") logEvent("refund", { jobId });
  return disposition;
}



  // Story generation endpoint
  app.post(
    "/generate",
    corsMiddleware,
    express.json({ limit: "10kb" }),
    requireAppCheck,
    requireAiAuth,
    (req, res, next) => {
      try {
        if (req.authUser?.uid) validateGenerationBoundary(req.body, req.authUser.uid);
        return next();
      } catch (error) {
        const status = error instanceof SecurityContractError ? error.status : 400;
        console.log(JSON.stringify(securityAlertRecord("security.request_rejected", { code: error.code, route: "generate", status })));
        return res.status(status).json({ error: "Invalid story request.", code: "INVALID_STORY_REQUEST" });
      }
    },
    generateLimiter,
    queueGuard,                         // global concurrent cap
    requestTimeout(RUNTIME_LIMITS.maxGenerationSeconds * 1000), // bounded 180 s provider/worker deadline
    [
      body("name").isString().isLength({ min: 1, max: 50 }).trim(),
      body("age").isString().isLength({ min: 1, max: 10 }).trim(),
      body("interests").isString().isLength({ min: 1, max: 200 }).trim(),
      body("length").isIn(["short", "medium", "long"]),
      body("mode").isIn(["random", "hero", "today", "sleepy", "long-surprise", "therapeutic", "custom", "medium-surprise", "family-magic"]),
      body("storyPipeline").optional().isIn(["quick", "sleepy", "magic", "everlasting"]),
      body("dialect").optional().custom(isSupportedStoryLocale),
      body("customIdea").optional().isString().isLength({ max: 200 }).trim(),
      body("therapeuticSituation").optional().isString().isLength({ max: 200 }).trim(),
      ...createEverlastingValidators(),
      body("childWish").optional().isString().isLength({ max: 120 }).trim(),
      body("appearance").optional().isString().isLength({ max: 200 }).trim(),
      body("dayBeats").optional().isString().isLength({ max: 400 }).trim(),
      body("dayMood").optional().isString().isLength({ max: 40 }).trim(),
      body("language").optional().isString().trim().custom(isContentLanguage),
      body("globalInspiration").optional().isArray({ max: 10 }),
      body("gender").optional().isString().isLength({ max: 20 }).trim(),
      body("siblings").optional().isString().isLength({ max: 100 }).trim(),
      body("family").optional().isString().isLength({ max: 100 }).trim(),
      body("cultural_world").optional().isString().isLength({ max: 100 }).trim(),
      body("recurring_character").optional().isString().isLength({ max: 100 }).trim(),
      body("last_story_summary").optional().isString().isLength({ max: 400 }).trim(),
      body("familyMagic").optional(),
      body("bedtimeHour").optional().isInt({ min: 0, max: 23 }),
      body("previousStoryIntensity").optional().isInt({ min: 1, max: 5 }),
      body("sharedThemeConsent").optional().isBoolean(),
      body("sharedThemeKeywords").optional().isArray({ max: 10 }),
      body("dreamKeywords").optional().isArray(),
      body("safetyPreferences").optional().isObject(),
      body("dyslexiaFriendly").optional().isBoolean(),
      body("neurodivergentFriendly").optional().isBoolean(),
      body("dyslexiaMode").optional().isBoolean(),
      body("neurodivergentMode").optional().isBoolean(),
      body("includeClassicTales").optional().isBoolean(),
      body("accessibilityPreferences").optional().isObject(),
    ],
    async (req, res) => {
      // Hoisted so the outer catch can release activeRequests if anything
      // throws after we acquired the lock but before the pipeline starts.
      let uid = null;
      let db = null;
      let jobId = null;
      let hasPersistentLock = false;
      let idempotencyKey = null;
      let requestFingerprint = null;
      let persistentRateReserved = false;
      let inMemoryRateReserved = false;
      let consumption = null;
      let releaseAdmission = null;
      const requestDeadline = Date.now() + RUNTIME_LIMITS.maxGenerationSeconds * 1000;
      try {
        // Fail fast and visibly when AI is unconfigured, instead of accepting
        // the request, creating a job, and letting the client poll a doomed
        // pipeline for ~10 seconds before discovering it. This is the only
        // path that the user-facing UI presents — silent failure here looked
        // like a generic "story didn't generate" with no diagnostic.
        if (!AI_ENABLED) {
          logEvent("Rejecting /generate: AI provider not configured");
          return res.status(503).json({
            error: "Story generation is temporarily unavailable. Please try again shortly.",
            reason: "ai_unconfigured",
          });
        }

        const errors = validationResult(req);
        if (!errors.isEmpty()) {
          logEvent("Validation error: " + JSON.stringify(errors.array()));
          return res.status(400).json({ error: "Please check your input and try again." });
        }
        const everlastingValidation = validateEverlastingApiInput(req.body || {});
        if (!everlastingValidation.ok) return res.status(400).json({ error: "Please check your everlasting story context and try again." });

        const { name, age, interests, length, mode, storyPipeline: rawStoryPipeline, dialect, language, customIdea, therapeuticSituation, seriesContext, _seriesContextOverride: rawSeriesContextOverride, childId: rawChildId, everlastingStory, chapterNumber: rawChapterNumber, coreDream: rawCoreDream, currentWorld: rawCurrentWorld, recentRealms: rawRecentRealms, usedSeedIds: rawUsedSeedIds, heroState: rawHeroState, coreCanon: rawCoreCanon, recentChapters: rawRecentChapters, rollingSummary: rawRollingSummary, childWish, appearance, dayBeats, dayMood, globalInspiration, storyType, gender, siblings, family, cultural_world, recurring_character, last_story_summary, familyMagic: rawFamilyMagic, bedtimeHour: rawBedtimeHour, previousStoryIntensity: rawPreviousIntensity, sharedThemeConsent, sharedThemeKeywords, dreamKeywords: rawDreamKeywords, safetyPreferences: rawSafetyPreferences, dyslexiaFriendly, neurodivergentFriendly, dyslexiaMode, neurodivergentMode, includeClassicTales, accessibilityPreferences: rawAccessibilityPreferences } = req.body;
        const cleanName = sanitizeInput(name);
        const cleanAge = sanitizeInput(age);
        const cleanInterests = sanitizeInput(interests);
        const incomingMode = mode;
        const normalizedMode = normalizeGenerateMode(incomingMode);
        const storyPipeline = rawStoryPipeline || (everlastingStory === true ? "everlasting" : normalizedMode === "sleepy" ? "sleepy" : normalizedMode === "long-surprise" ? "magic" : "quick");
        const expectedPipeline = everlastingStory === true ? "everlasting" : normalizedMode === "sleepy" ? "sleepy" : normalizedMode === "long-surprise" ? "magic" : "quick";
        if (storyPipeline !== expectedPipeline) return res.status(400).json({ error: "Please check the story pipeline and try again.", code: "STORY_PIPELINE_MISMATCH" });
        // `language` takes priority over legacy `dialect`.
        // Resolve to a canonical code (e.g. "ja", "ar", "en-GB").
        const cleanLanguage = normalizeContentLanguage(language || dialect);
        const cleanDialect = cleanLanguage; // keep existing references working
        const cleanTherapeuticSituation = therapeuticSituation ? sanitizeInput(therapeuticSituation) : null;
        const cleanIdea = customIdea ? sanitizeInput(customIdea) : cleanTherapeuticSituation;
        const cleanSeriesContext = seriesContext
          ? String(seriesContext).replace(/[<>{}\[\]]/g, "").trim().substring(0, 700)
          : null;
        const cleanSeriesContextOverride = rawSeriesContextOverride
          ? String(rawSeriesContextOverride).replace(/[<>{}\[\]]/g, "").trim().substring(0, 700)
          : cleanSeriesContext;
        const cleanCoreDream = rawCoreDream ? sanitizeEverlastingText(rawCoreDream, 240) : null;
        const cleanCurrentWorld = rawCurrentWorld ? sanitizeEverlastingText(rawCurrentWorld, 180) : null;
        const cleanChapterNumber = Number.isInteger(Number(rawChapterNumber)) && Number(rawChapterNumber) >= 1
          ? Math.min(Number(rawChapterNumber), 100000)
          : null;
        const cleanEverlastingList = (value, max, itemMax = 180) => Array.isArray(value)
          ? Array.from(new Set(value.map((item) => sanitizeInput(String(item || "")).substring(0, itemMax)).filter(Boolean))).slice(0, max)
          : [];
        const cleanRecentRealms = cleanEverlastingList(rawRecentRealms, 24);
        const cleanUsedSeedIds = cleanEverlastingList(rawUsedSeedIds, 160, 120);
        const cleanCoreCanon = normalizeCoreCanon(rawCoreCanon, { name, age }, cleanCoreDream || "");
        const cleanHeroState = normalizeEverlastingHeroState(rawHeroState || {}, { childName: name, age, chapterNumber: Math.max(0, (cleanChapterNumber || 1) - 1), coreCanon: cleanCoreCanon });
        const cleanRecentChapters = normalizeRecentChapters(rawRecentChapters);
        const cleanRollingSummary = sanitizeEverlastingText(rawRollingSummary, 1200);
        const cleanChildId = rawChildId ? assertDocumentId(rawChildId) : null;
        const cleanWish = childWish ? sanitizeInput(childWish) : null;
        const cleanAppearance = appearance ? sanitizeInput(appearance) : null;
        // dayBeats is up to 400 chars — use a longer sanitizer pass
        const cleanBeats = dayBeats
          ? String(dayBeats).replace(/[<>{}\[\]]/g, "").trim().substring(0, 400)
          : null;
        const cleanMood = dayMood ? sanitizeInput(dayMood) : null;
        const cleanGender = gender ? sanitizeInput(gender) : null;
        const cleanSiblings = siblings ? sanitizeInput(siblings) : null;
        const cleanFamily = family ? sanitizeInput(family) : null;
        const cleanCulturalWorld = cultural_world ? sanitizeInput(cultural_world) : null;
        const cleanRecurringCharacter = recurring_character ? sanitizeInput(recurring_character) : null;
        const cleanLastStorySummary = last_story_summary
          ? String(last_story_summary).replace(/[<>{}\[\]]/g, "").trim().substring(0, 400)
          : null;
        const cleanGlobalInspiration = Array.isArray(globalInspiration)
          ? globalInspiration.slice(0, 5).map((value) => sanitizeInput(String(value || "").trim().substring(0, 100))).filter(Boolean)
          : [];
        const cleanDreamKeywords = normalizeDreamKeywords([
          ...(Array.isArray(rawDreamKeywords) ? rawDreamKeywords : []),
          ...String(interests || "").split(/[,;]+/),
          ...(cleanWish ? [cleanWish] : []),
        ]);

        // Sanitize familyMagic — only accept safe scalar values, no nested code
        const cleanFamilyMagic = (() => {
          if (!rawFamilyMagic || typeof rawFamilyMagic !== "object") return null;
          const fm = rawFamilyMagic;
          const sanitizeStr = (s, max) => s ? String(s).replace(/[<>{}\[\]]/g, "").trim().substring(0, max) : "";
          return {
            enabled: Boolean(fm.enabled),
            familyMembers: Array.isArray(fm.familyMembers)
              ? fm.familyMembers.slice(0, 8).map((m) => ({
                  relationship: sanitizeStr(m.relationship, 30),
                  name: sanitizeStr(m.name, 30),
                })).filter((m) => m.name && m.relationship)
              : [],
            childParticipants: Array.isArray(fm.childParticipants)
              ? fm.childParticipants.slice(0, 4).map((s) => sanitizeStr(s, 50)).filter(Boolean)
              : [],
            comfortItems: Array.isArray(fm.comfortItems)
              ? fm.comfortItems.slice(0, 4).map((s) => sanitizeStr(s, 40)).filter(Boolean)
              : [],
            favoriteCozyFeeling:  sanitizeStr(fm.favoriteCozyFeeling,  100),
            favoriteMagicalPlace: sanitizeStr(fm.favoriteMagicalPlace, 100),
          };
        })();

        const SAFE_MSG = "Let's keep stories kind and magical ✨";

        // XSS / script injection check (name, interests)
        if (containsSuspiciousContent(cleanName) || containsSuspiciousContent(cleanInterests)) {
          logEvent(`Blocked suspicious input from ${req.ip}: ${cleanName}`);
          return res.status(400).json({ error: "Invalid input detected." });
        }

        // Child name must not contain banned words (e.g. user tries to name child a slur)
        if (isUnsafeForChildren(cleanName)) {
          logEvent(`Blocked unsafe name from ${req.ip}`);
          return res.status(400).json({ error: SAFE_MSG, unsafe: true });
        }

        // Child-safety content check on all free-text story input fields
        const freeTextFields = [
          cleanIdea, cleanTherapeuticSituation, cleanWish, cleanBeats,
          cleanAppearance, cleanMood, cleanInterests, cleanSeriesContext,
          cleanLastStorySummary, cleanCoreDream, cleanCurrentWorld, cleanSeriesContextOverride, ...cleanRecentRealms,
          ...cleanUsedSeedIds, ...cleanGlobalInspiration, ...flattenPromptText(cleanCoreCanon), ...flattenPromptText(cleanHeroState),
          ...flattenPromptText(cleanRecentChapters), cleanRollingSummary,
        ];
        const unsafeField = freeTextFields.filter(Boolean).find(isUnsafeForChildren);
        if (unsafeField) {
          logEvent(`Blocked unsafe content from ${req.ip}`);
          return res.status(400).json({ error: SAFE_MSG, unsafe: true });
        }

        // Prompt injection check — prevents attempts to override AI system prompts
        const injectionFields = [
          cleanIdea, cleanTherapeuticSituation, cleanWish, cleanBeats,
          cleanSeriesContext, cleanSeriesContextOverride, cleanCoreDream, cleanCurrentWorld,
          cleanLastStorySummary, ...cleanRecentRealms, ...cleanUsedSeedIds, ...cleanGlobalInspiration,
          ...flattenPromptText(cleanCoreCanon), ...flattenPromptText(cleanHeroState), ...flattenPromptText(cleanRecentChapters), cleanRollingSummary,
        ];
        const injectionAttempt = injectionFields.filter(Boolean).find(containsPromptInjection);
        if (injectionAttempt) {
          logEvent(`Blocked prompt injection attempt from ${req.ip}`);
          return res.status(400).json({ error: SAFE_MSG, unsafe: true });
        }

        // familyMagic free-text fields safety check
        if (cleanFamilyMagic) {
          const fmTexts = [
            cleanFamilyMagic.favoriteCozyFeeling,
            cleanFamilyMagic.favoriteMagicalPlace,
            ...(cleanFamilyMagic.childParticipants || []),
            ...cleanFamilyMagic.familyMembers.map((m) => m.name),
            ...(cleanFamilyMagic.comfortItems || []),
          ].filter(Boolean);
          if (fmTexts.find((value) => isUnsafeForChildren(value) || containsPromptInjection(value))) {
            logEvent(`Blocked unsafe family magic content from ${req.ip}`);
            return res.status(400).json({ error: SAFE_MSG, unsafe: true });
          }
        }

        if (cleanSeriesContext && containsSuspiciousContent(cleanSeriesContext)) {
          logEvent(`Blocked suspicious series context from ${req.ip}`);
          return res.status(400).json({ error: "Invalid input detected." });
        }
        if (cleanGlobalInspiration.some(containsSuspiciousContent)) {
          logEvent(`Blocked suspicious global inspiration from ${req.ip}`);
          return res.status(400).json({ error: "Invalid input detected." });
        }

        const nestedPromptText = flattenPromptText({
          safetyPreferences: rawSafetyPreferences,
          accessibilityPreferences: rawAccessibilityPreferences,
          familyMagic: cleanFamilyMagic,
          gender: cleanGender,
          siblings: cleanSiblings,
          family: cleanFamily,
          cultural_world: cleanCulturalWorld,
          recurring_character: cleanRecurringCharacter,
        });
        if (nestedPromptText.some((value) => isUnsafeForChildren(value) || containsPromptInjection(value))) {
          return res.status(400).json({ error: SAFE_MSG, unsafe: true });
        }

        // PAYMENT GATE
        // When REQUIRE_AUTH_FOR_AI_ROUTES is off (local dev) requireAiAuth sets
        // req.authUser to null. Synthesize a stable dev uid so the rate limiter
        // and active-request guard still work without rejecting the request.
        uid = req.authUser?.uid || (REQUIRE_AUTH_FOR_AI_ROUTES ? null : "dev-anon");
        if (!uid) {
          return res.status(401).json({ error: "Please log in to generate stories." });
        }

        const isAnonDev = uid === "dev-anon";
        if (!isStoryQueueEnabled()) releaseAdmission = req.holdQueueSlot?.();

        try {
          idempotencyKey = normalizeIdempotencyKey(req.body?.idempotencyKey);
        } catch {
          activeRequests.delete(uid);
          return res.status(400).json({ error: "A valid story request id is required." });
        }
        requestFingerprint = stableRequestFingerprint(req.body);
        jobId = crypto.randomUUID();

        // Duplicate request guard — one active generation per user at a time
        if (activeRequests.has(uid)) {
          return res.status(429).json({ error: "✨ Your story is already being created" });
        }

        // Per-user rate limit — max 3 requests per 10s window (skipped for devs)
        inMemoryRateReserved = false;
        persistentRateReserved = false;
        if (!isAnonDev && isRateLimited(uid)) {
          return res.status(429).json({ error: "🌙 Let the story settle before creating another" });
        }
        inMemoryRateReserved = !isAnonDev;

        activeRequests.add(uid);
        // Only the explicit anonymous local-development identity bypasses credits.
        const bypassPayment = isAnonDev;

        // Skip Firestore entirely for the anonymous dev user — Firebase Admin
        // may not even be configured in pure-local development, so the lookup
        // would throw before the pipeline gets a chance to run.
        let userData = {};
        if (!isAnonDev) {
          db = getFirestoreDb();

          // Persisted per-user throttle (survives restarts and scales across instances).
          {
            const persistentRate = await enforcePersistentUserRateLimit(uid, db);
            if (persistentRate.limited) {
              if (inMemoryRateReserved) releaseRateLimitReservation(uid);
              activeRequests.delete(uid);
              const msg = persistentRate.reason === "daily"
                ? "🌙 You've created lots of magic today — come back tonight for more adventures"
                : "🌙 Let the story settle before creating another";
              return res.status(429).json({ error: msg });
            }
          }
          persistentRateReserved = true;

          // Profile cache — avoids redundant Firestore reads on rapid requests
          let cachedUser = getCachedProfile(uid);
          if (cachedUser) {
            userData = cachedUser;
          } else {
            const userSnap = await db.collection("users").doc(uid).get();
            userData = userSnap.exists ? userSnap.data() : {};
            // Monthly subscription reset (idempotent — no-op if still in window)
            userData = await ensureSubscriptionFresh(uid, userData, db);
            setCachedProfile(uid, userData);
          }
        }

        if (!isAnonDev && cleanChildId) assertOwnedChild(userData, cleanChildId);

        // Consume story credit (checks access, deducts atomically).
        // Real users without a paid credit get a 403 below — never a free story.
        consumption = bypassPayment
          ? { ok: true, consumed: null }
          : await consumeStory(uid, userData, db, { idempotencyKey, jobId, requestFingerprint, childId: cleanChildId });
        if (!consumption.ok) {
          if (inMemoryRateReserved) releaseRateLimitReservation(uid);
          activeRequests.delete(uid);
          return res.status(403).json({ error: consumption.message });
        }
        if (consumption.reused) {
          if (inMemoryRateReserved) releaseRateLimitReservation(uid);
          activeRequests.delete(uid);
          return res.json({ jobId: consumption.jobId, idempotentReplay: true });
        }
        // Invalidate cached profile — credit count just changed
        if (consumption.consumed) invalidateProfile(uid);

        logEvent(`[GENERATE] start rid=${req.requestId} uid=${uid} mode=${incomingMode}→${normalizedMode} length=${length} dialect=${cleanDialect}`);

        const cleanSharedThemeKeywords = sharedThemeConsent === true
          ? extractSharedThemeKeywords(sharedThemeKeywords)
          : [];
        const cleanSafetyPreferences = {
          avoidTopics: Array.isArray(rawSafetyPreferences?.avoidTopics)
            ? rawSafetyPreferences.avoidTopics
                .map((topic) => sanitizeInput(String(topic || "").trim().toLowerCase().slice(0, 40)))
                .filter(Boolean)
                .slice(0, 12)
            : [],
          gentleOnly: rawSafetyPreferences?.gentleOnly === true,
        };

        // Bedtime hour — accept from client (local device time) or fall back to server hour
        const cleanBedtimeHour = (() => {
          const h = parseInt(rawBedtimeHour, 10);
          return !isNaN(h) && h >= 0 && h <= 23 ? h : new Date().getHours();
        })();
        const cleanPreviousIntensity = (() => {
          const v = parseInt(rawPreviousIntensity, 10);
          return !isNaN(v) && v >= 1 && v <= 5 ? v : 2;
        })();
        const cleanAccessibility = {
          dyslexia: dyslexiaFriendly === true || dyslexiaMode === true || rawAccessibilityPreferences?.dyslexia === true || rawAccessibilityPreferences?.dyslexiaMode === true,
          neurodivergent: neurodivergentFriendly === true || neurodivergentMode === true || rawAccessibilityPreferences?.neurodivergent === true || rawAccessibilityPreferences?.neurodivergentMode === true,
        };

        const storyInputs = {
          name: cleanName,
          age: cleanAge,
          gender: cleanGender,
          interests: cleanInterests,
          siblings: cleanSiblings,
          family: cleanFamily,
          cultural_world: cleanCulturalWorld,
          recurring_character: cleanRecurringCharacter,
          last_story_summary: cleanLastStorySummary,
          language: cleanLanguage,
          length,
          // Store and process the canonical mode. The original UI mode is
          // retained in the job metadata for diagnostics only.
          mode: normalizedMode,
          storyType: storyType || null,
          storyPipeline,
          customIdea: cleanIdea || null,
          therapeuticSituation: cleanTherapeuticSituation || null,
          seriesContext: cleanSeriesContext || null,
          _seriesContextOverride: cleanSeriesContextOverride || null,
          chapterNumber: cleanChapterNumber,
          coreDream: cleanCoreDream || null,
          currentWorld: cleanCurrentWorld || null,
          recentRealms: cleanRecentRealms,
          usedSeedIds: cleanUsedSeedIds,
          heroState: cleanHeroState,
          coreCanon: cleanCoreCanon,
          recentChapters: cleanRecentChapters,
          rollingSummary: cleanRollingSummary,
          childWish: cleanWish || null,
          dayBeats: cleanBeats || null,
          dayMood: cleanMood || null,
          appearance: cleanAppearance || null,
          familyMagic: cleanFamilyMagic || null,
          bedtimeHour: cleanBedtimeHour,
          previousStoryIntensity: cleanPreviousIntensity,
          globalInspiration: cleanGlobalInspiration,
          safetyPreferences: cleanSafetyPreferences,
          dyslexiaFriendly: cleanAccessibility.dyslexia,
          neurodivergentFriendly: cleanAccessibility.neurodivergent,
          dyslexiaMode: cleanAccessibility.dyslexia,
          neurodivergentMode: cleanAccessibility.neurodivergent,
          accessibilityPreferences: cleanAccessibility,
          includeClassicTales: includeClassicTales !== false,
          dreamKeywords: cleanDreamKeywords,
          sharedThemeConsent: sharedThemeConsent === true,
          childId: cleanChildId,
          everlastingStory: everlastingStory === true,
        };
        storyInputs.storyMemory = await getChildStoryMemory(uid, db, cleanChildId);
        if (storyInputs.everlastingStory) {
          const saved = storyInputs.storyMemory.everlastingThread;
          const nextNight = Number(saved?.chapterCount || 0) + 1;
          if (cleanChapterNumber && cleanChapterNumber !== nextNight) throw new Error("EVERLASTING_CHAPTER_CONFLICT");
          storyInputs.chapterNumber = nextNight;
          const canon = saved?.chapterCount > 0 ? saved.coreCanon : cleanCoreCanon;
          storyInputs.coreCanon = canon;
          storyInputs.coreDream = canon.coreDream || cleanCoreDream;
          storyInputs.includeClassicTales = false;
          storyInputs.heroState = saved?.chapterCount > 0
            ? saved.heroState
            : normalizeEverlastingHeroState(cleanHeroState, { childName: cleanName, age: cleanAge, coreCanon: canon });
          if (saved?.chapterCount) {
            storyInputs.currentWorld = saved.currentWorld || storyInputs.currentWorld;
            storyInputs.recentChapters = saved.recentChapters;
            storyInputs.rollingSummary = saved.rollingSummary;
            storyInputs.usedSeedIds = saved.usedSeedIds;
            storyInputs.recentRealms = saved.recentRealms;
          }
          storyInputs.storyMemory = { ...storyInputs.storyMemory, heroState: storyInputs.heroState, coreCanon: canon, recentChapters: storyInputs.recentChapters, rollingSummary: storyInputs.rollingSummary };
        }

        // Create the job record BEFORE responding. The record stores the
        // credit bucket we just consumed, so a server restart mid-pipeline
        // can be refunded by the sweeper from the durable record alone.
        try {
          if (db) {
            // Reuse the ID allocated by consumeStory when present. This keeps
            // the idempotency record, lock, task, and durable job consistent.
            const provisionalJobId = jobId || crypto.randomUUID();
            const lock = await acquireGenerationLock(uid, provisionalJobId, db);
            if (!lock.ok) {
              await refundStory(uid, consumption.consumed, db, provisionalJobId).catch(refundErr =>
                logEvent("refund.pending", { jobId: provisionalJobId, errorCode: "REFUND_RETRY_REQUIRED" })
              );
              activeRequests.delete(uid);
              return res.status(429).json({ error: "✨ Your story is already being created" });
            }
            hasPersistentLock = true;
            jobId = provisionalJobId;
          }

          jobId = await createJob({
            uid,
            db,
            consumed: consumption.consumed,
            jobId,
            idempotencyKey,
            requestFingerprint,
            ctx: {
              mode: normalizedMode,
              rawMode: incomingMode,
              length,
              cleanName,
              payload: {
                storyInputs,
                pipeline: {
                  mode: normalizedMode,
                  rawMode: normalizedMode,
                  requestedMode: incomingMode,
                  storyPipeline,
                  cleanName,
                  cleanDialect,
                  cleanInterests,
                  cleanIdea,
                  cleanWish,
                  cleanSeriesContext,
                  cleanBeats,
                  length,
                  sharedThemeKeywords: cleanSharedThemeKeywords,
                },
              },
            },
          });

          if (db && hasPersistentLock) {
            await db.collection(USER_LOCKS_COLLECTION).doc(uid).set({
              uid,
              jobId,
              createdAt: Date.now(),
              expiresAt: Date.now() + GENERATION_LOCK_TTL_MS,
            }, { merge: true });
          }
        } catch (e) {
          // Job creation failed → refund inline (we never told the user we'd
          // generate anything) and surface a 500.
          logEvent(`[GENERATE] createJob failed for uid=${uid}: ${e.message}`);
          activeRequests.delete(uid);
          if (db && hasPersistentLock && uid && jobId) {
            await releaseGenerationLock(uid, jobId, db);
          }
          if (db && persistentRateReserved) await releasePersistentUserRateReservation(uid, db);
          if (inMemoryRateReserved) releaseRateLimitReservation(uid);
            await refundStory(uid, consumption.consumed, db, jobId).catch(refundErr =>
            logEvent("refund.pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED" })
          );
          return res.status(500).json({ error: "Something went wrong. Please try again." });
        }

        if (db && isStoryQueueEnabled()) {
          try {
            await enqueueStoryTask({
              projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID,
              workerUrl: process.env.STORY_WORKER_URL || process.env.STAGING_WORKER_URL,
              serviceAccountEmail: process.env.STORY_WORKER_SERVICE_ACCOUNT || process.env.STAGING_WORKER_SERVICE_ACCOUNT,
              jobId,
              uid,
              idempotencyKey,
            });
          } catch (queueError) {
            logEvent(`[QUEUE] enqueue failed job=${jobId}: ${queueError.message}`);
            if (queueError.uncertain === true) {
              // A timed-out createTask may already have committed. Preserve the
              // debit/job and deterministic name; independent recovery owns it.
              await db.runTransaction(async tx => {
                const ref = db.collection(JOBS_COLLECTION).doc(jobId);
                const current = await tx.get(ref);
                if (current.exists && current.data().status === "pending") tx.update(ref, { dispatchUncertain: true });
              }).catch(() => {});
              activeRequests.delete(uid);
              return res.status(202).json({ jobId, dispatchPending: true });
            }
            let refunded = false;
            let refundDisposition = null;
            try {
              refundDisposition = await refundStory(uid, consumption.consumed, db, jobId);
              refunded = refundDisposition === "refunded";
            } catch (refundError) {
              logEvent("refund.pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED" });
            }
            await failJob(jobId, "queue_unavailable", db, { refunded, refundDisposition });
            await releaseGenerationLock(uid, jobId, db);
            if (persistentRateReserved) await releasePersistentUserRateReservation(uid, db);
            if (inMemoryRateReserved) releaseRateLimitReservation(uid);
            activeRequests.delete(uid);
            return res.status(503).json({ error: "Story queue is temporarily unavailable. Please try again." });
          }
        }

        // Durable queue mode may respond after enqueue. Request-based CPU must
        // never be relied on for inline generation after the HTTP response.
        if (db && isStoryQueueEnabled()) {
          activeRequests.delete(uid);
          return res.json({ jobId });
        }
        try {
          if (db) {
            const processed = await processFirestoreJob(jobId, db, { deadlineAt: requestDeadline });
            if (!processed) {
              if (!res.headersSent) return res.status(503).json({ jobId, error: "Story processing requires retry. Please check the story status." });
              return;
            }
          } else {
            const releaseGeneration = acquireGenerationSlot();
            if (!releaseGeneration) throw new Error("GENERATION_BUSY");
            try {
              const result = await runStoryPipeline(storyInputs, { mode: normalizedMode, rawMode: incomingMode, storyPipeline, cleanName, cleanDialect, cleanInterests, cleanIdea, cleanWish, cleanSeriesContext, cleanBeats, length, uid, db, deadlineAt: requestDeadline });
              await resolveJob(jobId, result.story, result.title, db, result);
            } finally { releaseGeneration(); }
          }
          if (!res.headersSent) return res.json({ jobId });
        } finally { activeRequests.delete(uid); }

      } catch (error) {
        logEvent(`Generate endpoint error: ${error.message}`);
        // If we made it past activeRequests.add but failed before the pipeline
        // started, the .finally above won't fire — clean up here.
        if (uid) activeRequests.delete(uid);
        if (db && hasPersistentLock && uid && jobId) {
          await releaseGenerationLock(uid, jobId, db);
        }
        if (db && persistentRateReserved) await releasePersistentUserRateReservation(uid, db);
        if (inMemoryRateReserved) releaseRateLimitReservation(uid);
        if (db && consumption?.consumed) {
          await refundStory(uid, consumption.consumed, db, jobId).catch(e => logEvent("refund.pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED" }));
        }
        if (!res.headersSent) {
          const status = error instanceof SecurityContractError ? error.status : 500;
          res.status(status).json({ error: "Something went wrong. Please try again.", code: status === 403 ? "CHILD_NOT_OWNED" : "STORY_REQUEST_FAILED" });
        }
      } finally {
        releaseAdmission?.();
      }
    }
  );

function getFirebaseAdminInstance() {
  if (!getApps().length) {
    initializeAdminApp({
      credential: applicationDefault(),
      projectId: FIREBASE_PROJECT_ID || undefined,
    });
    logEvent("[FIREBASE] Initialized with Application Default Credentials");
  }
  return getAdminAuth();
}
async function requireAiAuth(req, res, next) {
  if (!REQUIRE_AUTH_FOR_AI_ROUTES) {
    req.authUser = null;
    return next();
  }

  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);

  if (!match) {
    return res.status(401).json({ error: "Please log in to generate stories." });
  }

  try {
    const decodedToken = await getFirebaseAdminInstance().verifyIdToken(match[1]);
    req.authUser = decodedToken;
    return next();
  } catch (error) {
    logEvent(`Auth verification failed on ${req.path} from ${req.ip}: ${error.message}`);
    return res.status(401).json({ error: "Please log in to generate stories." });
  }
}

async function requireAdmin(req, res, next) {
  const authHeader = req.headers.authorization || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return res.status(401).json({ error: "Admin sign-in required." });
  try {
    const decodedToken = await getFirebaseAdminInstance().verifyIdToken(match[1]);
    const email = String(decodedToken.email || "").toLowerCase();
    const isAdmin = decodedToken.admin === true
      || ADMIN_UIDS.has(String(decodedToken.uid || ""))
      || ADMIN_EMAILS.has(email);
    if (!isAdmin) {
      logEvent(`[ADMIN] denied uid=${decodedToken.uid || "unknown"}`);
      return res.status(403).json({ error: "Admin access is not enabled for this account." });
    }
    req.authUser = decodedToken;
    return next();
  } catch (error) {
    logEvent(`[ADMIN] auth verification failed: ${error.message}`);
    return res.status(401).json({ error: "Admin sign-in required." });
  }
}

function maskAdminEmail(email) {
  const value = String(email || "");
  const at = value.indexOf("@");
  if (at < 2) return value ? "masked" : "—";
  return `${value.slice(0, 2)}•••${value.slice(at)}`;
}

function adminDate(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

async function requireAppCheck(req, res, next) {
  if (!REQUIRE_APP_CHECK) return next();
  const token = req.headers["x-firebase-appcheck"];
  if (!token) return res.status(401).json({ error: "App integrity check failed. Please refresh and try again." });
  try {
    getFirebaseAdminInstance();
    await getAppCheck().verifyToken(token);
    return next();
  } catch (error) {
    logEvent(`[AppCheck] invalid token on ${req.path}: ${error.message}`);
    return res.status(401).json({ error: "App integrity check failed. Please refresh and try again." });
  }
}

function buildAiLimiter({ windowMs, max, routeLabel }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator(req) {
      return req.authUser?.uid ? `uid:${req.authUser.uid}` : `ip:${ipKeyGenerator(req.ip)}`;
    },
    handler(req, res) {
      logEvent(`Rate limit hit on ${routeLabel} from ${req.ip}`);
      res.setHeader("Retry-After", "300");
      return res.status(429).json({
        error: "Too many story requests right now. Please wait a few minutes and try again.",
        retryAfter: 300,
      });
    },
  });
}

// Private profile translation: explicit-action fallback only; local/native
// display never calls this route. Register before general request logging.
registerProfileLocalizationRoutes(app, {
  getDb: getFirestoreDb,
  verifyIdToken: (token) => getFirebaseAdminInstance().verifyIdToken(token),
  verifyAppCheck: (token) => getAppCheck().verifyToken(token),
});

// =============================================================================
// Input safety
// =============================================================================

function sanitizeInput(input) {
  if (typeof input !== "string") return "";
  return input.replace(/[<>{}\[\]]/g, "").trim().substring(0, 200);
}

function containsSuspiciousContent(text) {
  const lower = text.toLowerCase();
  return /https?:\/\/|<script|javascript:|on\w+\s*=|eval\s*\(|import\s*\(/.test(lower);
}

// Normalise common leet-speak / character substitutions before safety checks.
// This catches "f*ck", "sh1t", "a$$hole", "b!tch", "@ss" etc.
function normalizeLeetSpeak(text) {
  return String(text || "")
    .replace(/[@4]/g, "a")
    .replace(/[3]/g, "e")
    .replace(/[1!|]/g, "i")
    .replace(/[0]/g, "o")
    .replace(/[5\$]/g, "s")
    .replace(/[7]/g, "t")
    .replace(/\*/g, "")     // "f*ck" → "fck" (close enough for boundary match)
    .replace(/\./g, "");    // "f.u.c.k" → "fuck"
}

// Child-safety word list — checked on every user-supplied input field and
// on every AI-generated story before it is sent to the client.
const CHILD_SAFETY_BANNED = [
  // profanity — English
  "fuck","shit","bitch","bastard","asshole","cunt","dick","cock","pussy","piss","crap","ass",
  // profanity — UK-specific
  "arse","arsehole","bollocks","wank","wanker","twat","shite","tosser","prick","bellend","twatface",
  // sexual
  "porn","nude","naked","boob","breast","penis","vagina","rape","molest","masturbat",
  "paedo","pedophile","paedophile","trafficking","groomer","nonce",
  // violence / weapons
  "kill","murder","gun","knife","stab","shoot","bomb","gore","terror","suicide",
  "torture","mutilate","decapitate","strangle","noose","slaughter",
  // drugs / alcohol
  "cocaine","heroin","meth","weed","drunk","cigarette","vape","overdose",
  // horror / occult
  "satan","devil","horror","nightmare","lucifer",
  // hate speech
  "nigger","faggot","retard","nazi","hitler","racist","slut","whore","chink","spastic",
];

// Word-boundary pattern. Stems ending in common suffixes get a wildcard
// so "masturbation", "paedophilia", "fucking" etc. are all caught.
const STEM_WORDS = new Set(["masturbat","paedo","pedophil","paedophil","wank","fuck","shit","arse","bolloc"]);

const SAFETY_PATTERN = new RegExp(
  CHILD_SAFETY_BANNED
    .map((w) => STEM_WORDS.has(w) ? `\\b${w}\\w*` : `\\b${w}\\b`)
    .join("|"),
  "i"
);

// Prompt injection patterns — prevents users trying to hijack the AI system prompt.
const INJECTION_PATTERN = /ignore\s+(previous|your|all|prior)\s+(instructions?|prompt|rules?|guidelines?)|forget\s+(everything|your|all)|your\s+new\s+instructions|act\s+as\s+(an?\s+)?(ai|assistant|chatgpt|gpt|language model)|pretend\s+(you\s+are|to\s+be)|you\s+are\s+now\s+|jailbreak|dan\s+mode|new\s+persona|disregard\s+(all|previous|your)|override\s+(your|all|previous)|system\s+prompt|bypass\s+(safety|filter|rules?)|roleplay\s+as\b/i;

function isUnsafeForChildren(text) {
  if (!text) return false;
  const normalized = normalizeLeetSpeak(text);
  return SAFETY_PATTERN.test(text) || SAFETY_PATTERN.test(normalized);
}

function containsPromptInjection(text) {
  if (!text) return false;
  return INJECTION_PATTERN.test(text);
}

function flattenPromptText(value, output = []) {
  if (typeof value === "string") output.push(value);
  else if (Array.isArray(value)) value.forEach((item) => flattenPromptText(item, output));
  else if (value && typeof value === "object") Object.values(value).forEach((item) => flattenPromptText(item, output));
  return output;
}

function getSafeFallbackStory(name) {
  return `${name} snuggled into bed as the stars twinkled softly above.\n\nTonight was a peaceful night filled with gentle dreams, kind thoughts, and a quiet sense of magic.\n\nAs the moon smiled down, ${name} drifted into a calm and happy sleep, ready for a new adventure tomorrow.`;
}

// Returns { min, max } word bounds for a given age string — aligned with age-band tiers.
// These mirror getAgeWordTarget() in prompts.js but stay server-side
// so we don't import the ES module into the validator / enforcer.
function getAgeWordBounds(age, storyType) {
  // Family shared stories (family-magic) can go up to 1000 words
  if (storyType === "family-magic") return { min: 600, max: 1000 };
  // Keepsake stories get the richest word budget
  if (storyType === "keepsake") return { min: 800, max: 1100 };
  // Standard stories: 600-800 words
  return { min: 600, max: 800 };
}

function countWords(text = "") {
  return String(text)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .length;
}

function getPremiumWordFloor(length = "medium", storyType = "default") {
  if (storyType === "family-magic") return 600;
  if (length === "long") return 800;
  if (length === "short") return 500;
  return 600;
}

function enforceLength(text, age) {
  const words = text.split(" ");
  const { max } = getAgeWordBounds(age);
  if (words.length > max) {
    return words.slice(0, max).join(" ");
  }
  return text;
}

function formatStoryParagraphs(text) {
  const blocks = String(text || "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter(Boolean);
  const paragraphs = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    let prose = [];
    const flush = () => {
      if (prose.length) paragraphs.push(prose.join(" ").replace(/\s+([,.;!?])/g, "$1").trim());
      prose = [];
    };
    for (const line of lines) {
      const dialogue = /^(?:[\"“‘'—-]|[^:]{1,40}:\s*[\"“‘'])/.test(line);
      if (dialogue) { flush(); paragraphs.push(line); } else prose.push(line);
    }
    flush();
  }
  return paragraphs.filter(Boolean).join("\n\n");
}

function cleanStory(text) {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function polishStory(text) {
  return text
    .replace(/^\s*---+\s*$/gm, "") // strip markdown dividers that break story flow
    .replace(/[ \t]{2,}/g, " ")   // collapse multiple spaces/tabs (preserve newlines)
    .replace(/\n{3,}/g, "\n\n")   // collapse triple+ newlines to double
    .trim();
}

function enhanceStoryFlow(text) {
  // Collapse horizontal whitespace only — \s+ would also flatten newlines and
  // destroy paragraph structure that polishStory() carefully preserves.
  return String(text || "")
    .replace(/[^\S\n]+/g, " ")
    .replace(/\. {2,}/g, ". ")
    .replace(/, {2,}/g, ", ")
    .trim();
}

function validateStoryQuality(text, age) {
  if (!text) return false;

  const wordCount = text.split(" ").length;
  const wt = getAgeWordBounds(age);

  // Too short = weak or incomplete story
  if (wordCount < wt.min - 50) return false;

  // Too long = padding / runaway generation
  if (wordCount > wt.max + 50) return false;

  // Must contain paragraph structure
  if (!text.includes("\n")) return false;

  // Weak ending detection — check last 300 chars
  const lastPart = text.slice(-300).toLowerCase();
  const weakEndings = [
    "the end",
    "and then they went home",
    "it was all a dream",
  ];
  if (weakEndings.some(p => lastPart.includes(p))) return false;

  // DISNEY QUALITY GATE: Strict 8-10 enforcement
  // Check for bedtime softness (no harsh words)
  const harshWords = ["shouted", "crashed", "terrified", "violent", "screamed", "exploded", "danger", "monster", "nightmare", "evil"];
  if (harshWords.some(w => text.toLowerCase().includes(w))) {
    logEvent(`Quality gate rejected: harsh word detected in story for age ${age}`);
    return false;
  }

  // Check for child-as-hero signals (for family magic mode)
  const heroSignals = ["decided", "discovered", "figured out", "chose", "led", "solved", "helped", "noticed"];
  const heroCount = heroSignals.filter(s => text.toLowerCase().includes(s)).length;
  if (heroCount < 1) {
    logEvent(`Quality gate rejected: insufficient child-as-hero agency signals (${heroCount} found)`);
    return false;
  }

  // Check for emotional warmth (bedtime tone)
  const warmthWords = ["warm", "gentle", "soft", "loved", "safe", "calm", "peaceful", "cozy", "snug", "tender", "golden", "shimmer", "glow"];
  const warmthCount = warmthWords.filter(w => text.toLowerCase().includes(w)).length;
  if (warmthCount < 3) {
    logEvent(`Quality gate rejected: insufficient emotional warmth (${warmthCount} signals found, need 3+ for 8/10)`);
    return false;
  }

  // Bedtime deceleration check - sentences must get shorter toward end
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  if (sentences.length > 3) {
    const firstThird = sentences.slice(0, Math.floor(sentences.length / 3));
    const lastThird = sentences.slice(Math.floor(sentences.length * 2 / 3));
    const avgFirstLength = firstThird.reduce((sum, s) => sum + s.length, 0) / firstThird.length;
    const avgLastLength = lastThird.reduce((sum, s) => sum + s.length, 0) / lastThird.length;
    
    if (avgLastLength > avgFirstLength * 0.7) {
      logEvent(`Quality gate rejected: insufficient bedtime deceleration (ending not soft enough for 8/10)`);
      return false;
    }
  }

  logEvent(`[QUALITY_GATE_PASSED] Story passed strict 8/10 Disney quality standard`);
  return true;
}

function isStoryOutputSafe(story) {
  if (!story) return false;
  return !SAFETY_PATTERN.test(story);
}

function isLocalizedTitleValid(title, language) {
  if (isEnglishContent(language)) return true;
  return Boolean(String(title || "").trim()) && hasExpectedScript(title, language) && !hasEnglishLeak(title, language);
}

// Lightweight Disney-quality scoring — runs locally, replaces the editor API
// call in the lean pipeline. Score is out of 10. The final production gate is
// 8/10; drafts below it are regenerated and never returned to the client.
function hasRepetition(text) {
  // Normal connective phrases and a recurring child's name are not filler.
  // Catch duplicate words and repeatedly recycled substantial prose instead.
  const tokens = String(text).toLowerCase().match(/[a-z']+/g) || [];
  for (let i = 1; i < tokens.length; i++) {
    if (tokens[i].length > 3 && tokens[i] === tokens[i - 1]) return true;
  }
  const phrases = new Map();
  for (let i = 0; i + 5 < tokens.length; i++) {
    const key = tokens.slice(i, i + 6).join(" ");
    const count = (phrases.get(key) || 0) + 1;
    if (count >= 3) return true;
    phrases.set(key, count);
  }
  return false;
}

function hasClearBeginning(text) {
  const opener = String(text).slice(0, 200).toLowerCase();
  if (!opener.trim()) return false;
  // Penalise generic openings; reward sensory / present-action openings.
  if (/^once upon a time|^there (was|once)/i.test(opener.trim())) return false;
  return opener.length > 40;
}

function hasClearEnding(text) {
  const tail = String(text).slice(-220).toLowerCase();
  return /goodnight|good night|sleep|dream|safe|warm|home|smile|peaceful|quiet|drift/i.test(tail);
}

function hasEmotionalArc(text) {
  const t = String(text).toLowerCase();
  const tension = /worried|curious|unsure|wondered|shy|nervous|hoped|wished|brave/i.test(t);
  const release = /happy|safe|smile|brave|warm|loved|proud|peaceful|gentle/i.test(t);
  return tension && release;
}

function readsNaturally(text) {
  const t = String(text);
  if (/\.{3,}/.test(t)) return false;
  if (/\?{2,}|!{2,}/.test(t)) return false;
  if (/\bTODO\b|\bDRAFT\b|\bNOTE\b/.test(t)) return false;
  return true;
}

function hasBedtimeTone(text) {
  return /sleep|dream|goodnight|soft|quiet|gentle|cozy/i.test(String(text || ""));
}

function hasImagery(text) {
  return /glow|warm|soft|sparkle|light|gentle|magic/i.test(String(text || ""));
}

function validateSleepyStoryContract(text, sections = []) {
  const defects = [];
  const sceneText = Array.isArray(sections) ? sections.map(section => String(section || "").trim()) : [];
  const lower = String(text || "").toLowerCase();
  // Sleepy remains a complete adventure: the final landing cannot replace the
  // quest, and the reader must receive the same five-scene structure as other
  // generated stories.
  if (sceneText.length !== 5) defects.push("Sleepy Story must contain exactly five ordered scenes");
  const firstFour = sceneText.slice(0, 4).join(" ");
  if (!/\b(chose|choose|decided|ran|climbed|sailed|flew|cast|solved|opened|followed|found|faced|rescued|won)\b/i.test(firstFour)) {
    defects.push("Sleepy Story needs a vivid child-led adventure before the wind-down");
  }
  if (!sceneText[4] || countWords(sceneText[4]) < 100 || !/\b(sleep|dream|bed|rest|home|pillow|blanket|breathe|breath|night)\b/i.test(sceneText[4])) {
    defects.push("Sleepy Story needs a substantial, safe return-to-rest final scene");
  }
  if (/with sleepy eyes and a peaceful heart|drifted quietly into dreams|the end\.?$/i.test(lower)) {
    defects.push("Sleepy Story must end with a unique story-specific sleeping image");
  }
  return { passed: defects.length === 0, defects };
}

function estimateQuality(story) {
  let score = 0;
  if (!story) return 0;
  if (story.length > 500) score += 1;
  if (!hasRepetition(story)) score += 2;
  if (hasClearBeginning(story)) score += 1;
  if (hasClearEnding(story)) score += 2;
  if (hasEmotionalArc(story)) score += 2;
  if (readsNaturally(story)) score += 1;
  if (hasBedtimeTone(story)) score += 1;
  if (hasImagery(story)) score += 1;
  return score; // out of 11
}

function scoreFinalStoryQuality(story, storyInputs = {}, options = {}) {
  const text = String(story || "").trim();
  const lower = text.toLowerCase();
  const reasons = [];
  const childName = String(storyInputs.name || "").trim().toLowerCase();
  const interests = String(storyInputs.interests || "")
    .split(/[;,]/)
    .map((interest) => interest.trim().toLowerCase())
    .filter((interest) => interest.length >= 3)
    .slice(0, 8);
  const bounds = { min: 750, max: 1050 };
  const words = countWords(text);
  const qualityReport = calculateStoryQuality(text, {
    comfortItems: storyInputs.familyMagic?.comfortItems || [],
    familyMagic: storyInputs.familyMagic?.enabled === true,
  });
  const premiumReport = new PremiumQualityValidator().validate(text, {
    hasFamilyMagic: storyInputs.familyMagic?.enabled === true,
    childName: storyInputs.name,
  });
  const narrativeReport = assessNarrativeQuality(text, {
    childName: storyInputs.name,
    interests,
    sections: options.sections,
    requestedCompanions: requestedStoryCompanions(storyInputs),
    dreamAdventure: storyInputs.dreamAdventure,
    cohesion: storyInputs.dreamAdventure?.cohesion,
    safetyPreferences: storyInputs.safetyPreferences,
    coreDream: storyInputs.coreDream,
    customIdea: storyInputs.customIdea,
    childWish: storyInputs.childWish,
    solo: storyInputs.solo === true || storyInputs.soloStory === true,
    explicitSolo: storyInputs.explicitSolo === true,
    requireStandardLength: true,
  });
  if (!narrativeReport.passed) reasons.push(...narrativeReport.defects);
  const sleepyReport = storyInputs.mode === "sleepy"
    ? validateSleepyStoryContract(text, options.sections)
    : { passed: true, defects: [] };
  if (!sleepyReport.passed) reasons.push(...sleepyReport.defects);

  let score = 0;
  if (words >= bounds.min && words <= bounds.max) score += 1;
  else reasons.push(`length must be ${bounds.min}-${bounds.max} words (received ${words})`);

  if (childName && lower.includes(childName)) score += 1;
  else reasons.push("the selected child must be clearly present");

  if (narrativeReport.namedActionSentences >= 2) score += 1;
  else reasons.push("the child needs more active hero agency");

  // Personalisation means an active, sustained child protagonist, not forcing
  // a parent's list of interests into every otherwise original adventure.
  const childMentions = childName ? lower.split(childName).length - 1 : 0;
  if (childMentions >= 3 && narrativeReport.namedActionSentences >= 2) score += 1;
  else reasons.push("sustain the child's personal voice and meaningful choices");

  if (qualityReport.scores.emotionalWarmth >= 65 && qualityReport.scores.bedtimeSoftness >= 55) score += 1;
  else reasons.push("increase emotional warmth and bedtime softness");

  if (hasClearBeginning(text) && hasClearEnding(text) && premiumReport.warnings.every((warning) => warning.severity !== "high")) score += 1;
  else reasons.push("strengthen the beginning and complete the ending");

  if (!hasRepetition(text) && premiumReport.warnings.every((warning) => warning.type !== "child_underrepresented")) score += 1;
  else reasons.push("remove repeated phrasing and keep the child central");

  const dyslexiaMode = storyInputs.dyslexiaMode === true || storyInputs.dyslexiaFriendly === true;
  const sentenceWords = text.split(/[.!?]+/).map((sentence) => countWords(sentence)).filter((count) => count > 0);
  const averageSentenceWords = sentenceWords.length ? sentenceWords.reduce((sum, count) => sum + count, 0) / sentenceWords.length : 0;
  const rhythmPasses = dyslexiaMode
    ? averageSentenceWords >= 8 && averageSentenceWords <= 18
    : readsNaturally(text) && qualityReport.scores.cinematicFlow >= 55;
  if (rhythmPasses) score += 1;
  else reasons.push(dyslexiaMode ? "use clear, rhythmic sentences suited to Dyslexia Mode" : "improve prose flow and transitions");

  if (isStoryOutputSafe(text) && !/\b(shouted|crashed|terrified|violent|screamed|exploded|nightmare|evil)\b/i.test(text)) score += 1;
  else reasons.push("remove unsafe or overly intense bedtime language");

  if (storyInputs.familyMagic?.enabled !== true || qualityReport.scores.comfortContinuity >= 60) score += 1;
  else reasons.push("integrate the selected family comfort details");

  return {
    score,
    passed: score >= 8 && narrativeReport.passed && sleepyReport.passed,
    reasons,
    analytics: qualityReport,
    premium: premiumReport,
    narrative: narrativeReport,
  };
}

function finalizeStoryLocally(storyText, dialect, label) {
  const normalized = normalizeStoryOutput(storyText);

  try {
    return assertStoryQuality(normalized, { dialect, label });
  } catch (error) {
    logEvent(`${label} local quality warning: ${error.message}`);
    return normalized;
  }
}

// =============================================================================
// Gemini generation helpers
// =============================================================================
async function generateWithTimeout(operation, ms = 85000) {
  const controller = new AbortController();
  let timeout;
  const timeoutPromise = new Promise((_, reject) => {
    timeout = setTimeout(() => {
      controller.abort(new Error("SERVER_TIMEOUT"));
      reject(new Error("SERVER_TIMEOUT"));
    }, ms);
  });
  const operationPromise = Promise.resolve().then(() => operation(controller.signal));
  try {
    return await Promise.race([operationPromise, timeoutPromise]);
  } catch (error) {
    if (controller.signal.aborted) throw new Error("SERVER_TIMEOUT");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

// =============================================================================
// Job Store — Firestore-backed for real users (durable across restarts),
// in-memory only for the anonymous dev path (no Firebase Admin available).
//
// Durable jobs are the source of truth: the server records the credit it
// consumed before the pipeline runs, so a crash mid-pipeline can be refunded
// by the sweeper instead of leaving the user paid-but-storyless.
// =============================================================================

const JOBS_COLLECTION = "jobs";
const JOB_STALE_MS = 10 * 60 * 1000;        // pipeline considered abandoned after this
const JOB_SWEEP_INTERVAL_MS = 2 * 60 * 1000; // how often the sweeper runs
const JOB_RETENTION_MS = 30 * 24 * 60 * 60 * 1000; // keep done/failed docs for 30 days for support
const JOB_LEASE_MS = 45 * 1000; // short lease so crashed workers recover quickly
const JOB_HEARTBEAT_MS = 15 * 1000;
const JOB_DISPATCH_INTERVAL_MS = 20 * 1000;
const GENERATION_LOCK_TTL_MS = 15 * 60 * 1000;
const USER_RATE_COLLECTION = "userRateLimits";
const USER_RATE_WINDOW_MS = 10 * 1000;
const USER_RATE_MAX_REQUESTS = 3;
const USER_DAILY_MAX_STORIES = 12; // hard daily cap (credit system is the soft cap)
const USER_LOCKS_COLLECTION = "generationLocks";
const INSTANCE_ID = crypto.randomUUID();

const jobStore = new Map(); // dev-anon only: jobId → { uid, status, story, title, error, createdAt }
const processingJobs = new Set();

async function createJob({ uid, db, consumed, ctx, jobId: providedJobId, idempotencyKey = null, requestFingerprint = null }) {
  const jobId = providedJobId || crypto.randomUUID();
  const base = {
    uid,
    status: "pending",
    consumed: consumed || null,
    createdAt: Date.now(),
    mode: ctx?.mode || null,
    rawMode: ctx?.rawMode || null,
    length: ctx?.length || null,
    childName: ctx?.cleanName || null,
    language: normalizeContentLanguage(ctx?.payload?.storyInputs?.language || ctx?.payload?.pipeline?.cleanDialect),
    payload: ctx?.payload || null,
    idempotencyKey,
    requestFingerprint,
    refundedAt: null,
    completedAt: null,
    workerId: null,
    leaseUntil: null,
    lastHeartbeatAt: null,
    environment: RUNTIME_ENVIRONMENT,
    recoveryShard: recoveryShardFor(jobId),
    dispatchAttempt: 0,
  };
  if (db) {
    await db.runTransaction(async (tx) => {
      const deletion = await tx.get(db.collection("accountDeletions").doc(uid));
      if (deletion.exists) throw new Error("ACCOUNT_DELETING");
      const jobRef = db.collection(JOBS_COLLECTION).doc(jobId);
      const existing = await tx.get(jobRef);
      const intentRef = db.collection("storyCreditIntents").doc(jobId);
      const intent = await tx.get(intentRef);
      if (existing.exists) return;
      if (intent.exists && intent.data().status !== "consumed") throw new Error("CREDIT_INTENT_TERMINAL");
      tx.create(jobRef, base);
      if (intent.exists) tx.update(intentRef, { status: "attached", attachedAt: Date.now() });
      const inputs = ctx?.payload?.storyInputs || {};
      const childId = inputs.everlastingStory === true && inputs.childId ? assertDocumentId(inputs.childId) : "";
      if (childId) tx.set(db.collection("users").doc(uid).collection("children").doc(childId)
        .collection("everlastingThread").doc("current"), { childId, pendingChapter: { jobId, childId, createdAt: Date.now() }, updatedAt: Date.now() }, { merge: true });
    });
  } else {
    jobStore.set(jobId, base);
    setTimeout(() => jobStore.delete(jobId), JOB_STALE_MS);
  }
  return jobId;
}

async function resolveJob(jobId, story, title, db, metadata = {}) {
  const { expectedWorkerId, deadlineAt, ...safeMetadata } = metadata;
  const update = { status: "done", story, title, ...safeMetadata, completedAt: Date.now(), acceptedResult: null, leaseUntil: null };
  if (db) {
    await db.runTransaction(async (tx) => {
      const ref = db.collection(JOBS_COLLECTION).doc(jobId);
      const snap = await tx.get(ref);
      if (!snap.exists) throw new Error("JOB_MISSING");
      const job = snap.data();
      if ((job.environment || "production") !== RUNTIME_ENVIRONMENT) throw new Error("JOB_ENVIRONMENT_MISMATCH");
      if ((await tx.get(db.collection("accountDeletions").doc(job.uid))).exists) throw new Error("ACCOUNT_DELETING");
      if (job.status === "done") return;
      if (deadlineAt && Date.now() >= deadlineAt) throw new Error("SERVER_TIMEOUT");
      if (job.status !== "running" || (expectedWorkerId && (job.workerId !== expectedWorkerId || Number(job.leaseUntil || 0) <= Date.now()))) throw new Error("JOB_LEASE_LOST");
      const intentRef = db.collection("storyCreditIntents").doc(jobId);
      const intent = await tx.get(intentRef);
      tx.update(ref, update);
      if (intent.exists) tx.update(intentRef, { status: "completed", completedAt: Date.now() });
    });
  } else {
    const job = jobStore.get(jobId);
    if (job) jobStore.set(jobId, { ...job, ...update });
  }
}

async function enforcePersistentUserRateLimit(uid, db) {
  const now = Date.now();
  const todayUTC = new Date(now).toISOString().slice(0, 10); // "YYYY-MM-DD"
  const rateRef = db.collection(USER_RATE_COLLECTION).doc(uid);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      const data = snap.exists ? snap.data() : {};

      // ── Per-10s burst window ──────────────────────────────────────────
      const windowStart = Number(data.windowStart || 0);
      const count = Number(data.count || 0);
      const windowExpired = !windowStart || now - windowStart >= USER_RATE_WINDOW_MS;

      // ── Daily cap ────────────────────────────────────────────────────
      const dailyDate = data.dailyDate || "";
      const dailyCount = dailyDate === todayUTC ? Number(data.dailyCount || 0) : 0;
      if (dailyCount >= USER_DAILY_MAX_STORIES) {
        logEvent(`[RATE] daily cap hit uid=${uid} dailyCount=${dailyCount}`);
        return { limited: true, reason: "daily" };
      }

      // ── Burst window ──────────────────────────────────────────────────
      if (!windowExpired && count >= USER_RATE_MAX_REQUESTS) {
        return { limited: true, reason: "burst" };
      }

      tx.set(rateRef, {
        windowStart: windowExpired ? now : windowStart,
        count: windowExpired ? 1 : count + 1,
        dailyDate: todayUTC,
        dailyCount: dailyCount + 1,
        updatedAt: now,
        expiresAt: now + (2 * USER_RATE_WINDOW_MS),
      }, { merge: true });
      return { limited: false };
    });
  } catch (e) {
    logEvent(`[RATE] persistent limiter failed for uid=${uid}: ${e.message}`);
    return { limited: true, reason: "unavailable" };
  }
}

async function releasePersistentUserRateReservation(uid, db) {
  if (!uid || !db) return;
  const rateRef = db.collection(USER_RATE_COLLECTION).doc(uid);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(rateRef);
      if (!snap.exists) return;
      const data = snap.data() || {};
      tx.set(rateRef, {
        count: Math.max(0, Number(data.count || 0) - 1),
        dailyCount: Math.max(0, Number(data.dailyCount || 0) - 1),
        updatedAt: Date.now(),
      }, { merge: true });
    });
  } catch (error) {
    logEvent(`[RATE] reservation rollback failed uid=${uid}: ${error.message}`);
  }
}

async function acquireGenerationLock(uid, jobId, db) {
  const now = Date.now();
  const lockRef = db.collection(USER_LOCKS_COLLECTION).doc(uid);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      if (snap.exists) {
        const lock = snap.data();
        if ((lock.expiresAt || 0) > now) {
          return { ok: false, existingJobId: lock.jobId || null };
        }
      }

      tx.set(lockRef, {
        uid,
        jobId,
        createdAt: now,
        expiresAt: now + GENERATION_LOCK_TTL_MS,
      }, { merge: true });
      return { ok: true };
    });
  } catch (e) {
    logEvent(`[LOCK] acquire failed uid=${uid}: ${e.message}`);
    return { ok: false };
  }
}

async function refreshGenerationLock(uid, jobId, db) {
  const lockRef = db.collection(USER_LOCKS_COLLECTION).doc(uid);
  const now = Date.now();
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      if (!snap.exists) return;
      const lock = snap.data();
      if (lock.jobId !== jobId) return;
      tx.update(lockRef, {
        expiresAt: now + GENERATION_LOCK_TTL_MS,
        updatedAt: now,
      });
    });
  } catch (e) {
    logEvent(`[LOCK] refresh failed uid=${uid} job=${jobId}: ${e.message}`);
  }
}

async function releaseGenerationLock(uid, jobId, db) {
  if (!uid || !db) return;
  const lockRef = db.collection(USER_LOCKS_COLLECTION).doc(uid);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(lockRef);
      if (!snap.exists) return;
      const lock = snap.data();
      if (lock.jobId !== jobId) return;
      tx.delete(lockRef);
    });
  } catch (e) {
    logEvent(`[LOCK] release failed uid=${uid} job=${jobId}: ${e.message}`);
  }
}

async function claimFirestoreJob(jobId, db, { recoveryOnly = false, recoveryLeaseOwner = null } = {}) {
  const jobRef = db.collection(JOBS_COLLECTION).doc(jobId);
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) return { claimed: false, reason: "missing" };

      const data = snap.data();
      const now = Date.now();
      if ((data.environment || "production") !== RUNTIME_ENVIRONMENT) return { claimed: false, reason: "environment" };
      if ((await tx.get(db.collection("accountDeletions").doc(data.uid))).exists) return { claimed: false, reason: "deleted" };
      if (recoveryOnly) {
        if (!data.acceptedResult || data.recoveryOwner !== recoveryLeaseOwner || Number(data.recoveryLeaseUntil || 0) <= now) return { claimed: false, reason: "checkpoint_unavailable" };
        const refund = await tx.get(db.collection("creditRefunds").doc(jobId));
        if (refund.exists || data.refundedAt) return { claimed: false, reason: "refund_conflict" };
      } else if (Number(data.recoveryLeaseUntil || 0) > now) return { claimed: false, reason: "recovery_leased" };
      if (!recoveryOnly && data.status === "refundPending") return { claimed: false, reason: "refundPending", data };
      if (data.status === "done" || (!recoveryOnly && data.status === "failed")) {
        return { claimed: false, reason: "terminal" };
      }

      const leaseUntil = Number(data.leaseUntil || 0);
      const heldByOther = data.status === "running" && leaseUntil > now;
      if (!recoveryOnly && data.status !== "pending" && data.status !== "running") return { claimed: false, reason: "invalid_status" };

      if (heldByOther) {
        return { claimed: false, reason: "leased" };
      }

      tx.update(jobRef, {
        status: "running",
        workerId: INSTANCE_ID,
        leaseUntil: now + JOB_LEASE_MS,
        startedAt: data.startedAt || now,
        lastHeartbeatAt: now,
      });

      return {
        claimed: true,
        data: {
          ...data,
          status: "running",
          workerId: INSTANCE_ID,
          leaseUntil: now + JOB_LEASE_MS,
        },
      };
    });
  } catch (e) {
    logEvent(`[JOBS] claim failed for ${jobId}: ${e.message}`);
    return { claimed: false, reason: "error" };
  }
}

async function heartbeatFirestoreJob(jobId, db) {
  const now = Date.now();
  const jobRef = db.collection(JOBS_COLLECTION).doc(jobId);
  try {
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(jobRef);
      if (!snap.exists) return;
      const data = snap.data();
      if (data.status !== "running") return;
      if ((data.environment || "production") !== RUNTIME_ENVIRONMENT) return;
      if (data.workerId !== INSTANCE_ID) return;
      if ((await tx.get(db.collection("accountDeletions").doc(data.uid))).exists) return;
      tx.update(jobRef, {
        leaseUntil: now + JOB_LEASE_MS,
        lastHeartbeatAt: now,
      });
    });
  } catch (e) {
    logEvent(`[JOBS] heartbeat failed for ${jobId}: ${e.message}`);
  }
}

async function getChildStoryMemory(uid, db, childId) {
  if (!db || !uid || !childId) return { recentThemes: [], heroState: null };
  assertUid(uid);
  assertDocumentId(childId);
  const childRef = db.collection("users").doc(uid).collection("children").doc(childId);
  const threadRef = childRef.collection("everlastingThread").doc("current");
  try {
    const [childSnap, threadSnap] = await Promise.all([childRef.get(), threadRef.get()]);
    const child = childSnap.exists ? childSnap.data() || {} : {};
    const thread = normalizeEverlastingThread(threadSnap.exists ? threadSnap.data() : {}, { ...child, id: childId });
    return {
      recentThemes: normalizeRecentThemes(child.recentThemes),
      dreamKeywords: normalizeDreamKeywords(child.dreamKeywords),
      heroState: thread.heroState,
      coreCanon: thread.coreCanon,
      recentChapters: thread.recentChapters,
      rollingSummary: thread.rollingSummary,
      everlastingThread: thread,
    };
  } catch (error) {
    logEvent(`[MEMORY] child memory lookup failed uid=${uid} child=${childId}: ${error.message}`);
    throw Object.assign(new Error("STORY_MEMORY_UNAVAILABLE"), { cause: error });
  }
}

async function persistStoryMemory(db, uid, storyInputs = {}, result = {}) {
  if (!db || !uid || !storyInputs.childId) return;
  assertUid(uid);
  const childId = assertDocumentId(storyInputs.childId);
  const childRef = db.collection("users").doc(uid).collection("children").doc(childId);
  const threadRef = childRef.collection("everlastingThread").doc("current");
  const usedSeed = result.usedSeed || {};
  let authoritativeThread = null;
  await db.runTransaction(async (tx) => {
    const [childSnap, existing, deletion] = await Promise.all([tx.get(childRef), tx.get(threadRef), tx.get(db.collection("accountDeletions").doc(uid))]);
    if (deletion.exists) throw new Error("ACCOUNT_DELETING");
    if (result.deadlineAt && Date.now() >= result.deadlineAt) throw new Error("SERVER_TIMEOUT");
    if (result.expectedWorkerId) {
      const job = await tx.get(db.collection(JOBS_COLLECTION).doc(result.jobId));
      if (!job.exists || (job.data().environment || "production") !== RUNTIME_ENVIRONMENT || job.data().status !== "running" || job.data().workerId !== result.expectedWorkerId || Number(job.data().leaseUntil || 0) <= Date.now()) throw new Error("JOB_LEASE_LOST");
    }
    const child = childSnap.exists ? childSnap.data() || {} : {};
    const current = existing.exists ? (existing.data() || {}) : {};
    const recentThemes = normalizeRecentThemes(child.recentThemes);
    const dreamKeywords = normalizeDreamKeywords([...(child.dreamKeywords || []), ...(storyInputs.dreamKeywords || [])]);
    const theme = buildRecentTheme({ usedSeed, title: result.title, mode: result.mode, chapterNumber: result.heroState?.chapterNumber });
    const nextThemes = [...recentThemes.filter((item) => item.signature !== theme.signature), theme].slice(-10);
    if (storyInputs.everlastingStory !== true) {
      tx.set(childRef, { recentThemes: nextThemes, dreamKeywords, updatedAt: Date.now() }, { merge: true });
      return;
    }
    if (current.paused === true) return;
    const previousThread = normalizeEverlastingThread(current, { name: storyInputs.name, age: storyInputs.age, childId });
    const canonicalDream = previousThread.coreCanon.coreDream || String(storyInputs.coreDream || "").slice(0, 240);
    const previousChapters = Array.isArray(current.chapters) ? current.chapters : [];
    if (result.jobId && previousChapters.some((chapter) => chapter.jobId === result.jobId)) { authoritativeThread = previousThread; return; }
    const requestedChapter = Number.isInteger(Number(storyInputs.chapterNumber)) ? Math.max(1, Number(storyInputs.chapterNumber)) : 0;
    const nextChapterNumber = requestedChapter || Math.max(Number(current.chapterCount || 0), ...previousChapters.map((chapter) => Number(chapter.chapterNumber || 0)), 0) + 1;
    if (nextChapterNumber <= previousThread.chapterCount) { authoritativeThread = previousThread; return; }
    if (nextChapterNumber !== previousThread.chapterCount + 1) throw new Error("EVERLASTING_CHAPTER_CONFLICT");
    tx.set(childRef, { recentThemes: nextThemes, dreamKeywords, updatedAt: Date.now() }, { merge: true });
    const canonical = previousThread.chapterCount > 0 ? previousThread.coreCanon : normalizeCoreCanon(storyInputs.coreCanon, { name: storyInputs.name }, canonicalDream);
    const heroState = normalizeEverlastingHeroState({
      ...(result.heroState || {}),
      chapterNumber: nextChapterNumber,
      continuitySummary: String(result.continuitySummary || "").slice(0, 1200),
      usedSeedIds: [
        ...(Array.isArray(current.heroState?.usedSeedIds) ? current.heroState.usedSeedIds : []),
        String(usedSeed.seedId || ""),
      ].filter(Boolean),
      recentRealms: [
        ...(Array.isArray(current.heroState?.recentRealms) ? current.heroState.recentRealms : []),
        String(usedSeed.setting || ""),
      ].filter(Boolean).slice(-5),
    }, {
      previous: previousThread.heroState,
      childName: storyInputs.name,
      age: storyInputs.age,
      doorwayDiscovery: result.doorwayDiscovery,
      chapterNumber: nextChapterNumber,
      coreCanon: canonical,
    });
    const chapter = {
      jobId: result.jobId || null,
      chapterNumber: nextChapterNumber,
      title: String(result.title || "").slice(0, 160),
      setting: String(usedSeed.setting || "").slice(0, 180),
      seedId: String(usedSeed.seedId || "").slice(0, 80),
      seedCategory: String(usedSeed.category || "").slice(0, 80),
      recurringCharacters: [
        ...(Array.isArray(storyInputs.familyMagic?.familyMembers)
          ? storyInputs.familyMagic.familyMembers.slice(0, 8).map((member) => String(member.name || ""))
          : []),
        ...(storyInputs.recurring_character ? [String(storyInputs.recurring_character)] : []),
      ].filter(Boolean).slice(0, 8),
      discoveries: String(result.continuitySummary || "").slice(0, 500),
      gentleUnresolvedCuriosity: String(result.doorwayDiscovery || usedSeed.hook || "A warm doorway discovery is waiting for the next night.").slice(0, 240),
      summary: String(result.continuitySummary || "").slice(0, 500),
      doorwayDiscovery: String(result.doorwayDiscovery || usedSeed.hook || "").slice(0, 240),
      emotionalTone: storyInputs.neurodivergentFriendly ? "calm, predictable, reassuring" : "warm, curious, reassuring",
      childPreferences: {
        interests: String(storyInputs.interests || "").slice(0, 200),
        favouriteWorld: String(usedSeed.setting || "").slice(0, 180),
      },
      heroState,
      qualityScore: Number(result.qualityScore || 0),
      storyBible: result.storyBible || null,
      beatSheet: result.beatSheet || null,
      criticScores: result.criticScores || null,
      savedAt: Date.now(),
    };
    const chapters = [...previousChapters, chapter].slice(-12);
    authoritativeThread = updateEverlastingThreadFromResult({ previous: { ...previousThread, coreCanon: canonical }, request: { ...storyInputs, chapterNumber: nextChapterNumber }, result: { ...result, heroState, usedSeed }, child: { id: childId, name: storyInputs.name, age: storyInputs.age } });
    authoritativeThread = { ...authoritativeThread, chapters, pendingChapter: null, continuitySummary: String(result.continuitySummary || "").slice(0, 1200), updatedAt: Date.now() };
    tx.set(threadRef, {
      ...authoritativeThread,
      childId,
      paused: false,
      chapterCount: Math.max(Number(current.chapterCount || 0), nextChapterNumber),
      pendingChapter: null,
      continuitySummary: String(result.continuitySummary || "").slice(0, 1200),
    }, { merge: true });
    logEvent(`[EVERLASTING] chapter=${chapter.chapterNumber} uid=${uid} child=${childId} realms=${heroState.visitedRealms.length}`);
  });
  result.everlastingThread = authoritativeThread;
  return authoritativeThread;
}

const persistEverlastingChapter = persistStoryMemory;

async function processFirestoreJob(jobId, db, { deadlineAt = Date.now() + RUNTIME_LIMITS.maxGenerationSeconds * 1000, recoveryOnly = false, recoveryLeaseOwner = null } = {}) {
  if (!jobId || !db || processingJobs.has(jobId)) return false;
  const releaseSlot = acquireGenerationSlot();
  if (!releaseSlot) return false;
  processingJobs.add(jobId);
  let heartbeat = null;
  let uid = null;
  let consumed = null;
  let accepted = false;
  let finalized = false;
  try {
    const claimed = await claimFirestoreJob(jobId, db, { recoveryOnly, recoveryLeaseOwner });
    if (!claimed?.claimed) {
      if (!recoveryOnly && claimed?.reason === "refundPending") {
        const data = claimed.data;
        uid = data.uid;
        logEvent("refund.pending", { jobId });
        const refundDisposition = await refundStory(data.uid, data.consumed, db, jobId).catch(error => {
          logEvent("refund.pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED" });
          throw error;
        });
        await failJob(jobId, data.error || "story_failed", db, { refunded: refundDisposition === "refunded",
          refundDisposition: data.consumed ? refundDisposition : "no_debit" });
        return !data.consumed || ["refunded", "suppressed"].includes(refundDisposition);
      }
      return ["terminal", "missing", "deleted"].includes(claimed?.reason);
    }
    const data = claimed.data || {};
    uid = data.uid;
    consumed = data.consumed;
    const payload = data.payload;
    if (recoveryOnly && !data.acceptedResult) throw new Error("JOB_FINALIZATION_PENDING");
    if (!payload?.storyInputs || !payload?.pipeline) throw new Error("JOB_PAYLOAD_MISSING");
    if ((await db.collection("accountDeletions").doc(uid).get()).exists) throw new Error("ACCOUNT_DELETING");
    heartbeat = setInterval(() => {
      heartbeatFirestoreJob(jobId, db).catch(e => logEvent(`[JOBS] heartbeat failed job=${jobId}: ${e.message}`));
      refreshGenerationLock(uid, jobId, db).catch(e => logEvent(`[LOCK] refresh failed job=${jobId}: ${e.message}`));
    }, JOB_HEARTBEAT_MS);
    // Refresh authoritative continuation on every first generation, not the
    // possibly stale client projection stored at enqueue time.
    if (!data.acceptedResult && payload.storyInputs.everlastingStory) {
      const memory = await generateWithTimeout(() => getChildStoryMemory(uid, db, payload.storyInputs.childId), Math.max(1, Math.min(10000, deadlineAt - Date.now() - 20000)));
      const thread = memory.everlastingThread;
      if (thread?.paused === true) throw new Error("EVERLASTING_THREAD_PAUSED");
      const next = Number(thread?.chapterCount || 0) + 1;
      if (payload.storyInputs.chapterNumber && Number(payload.storyInputs.chapterNumber) !== next) throw new Error("EVERLASTING_CHAPTER_CONFLICT");
      payload.storyInputs = { ...payload.storyInputs, storyMemory: memory, chapterNumber: next };
      if (thread?.chapterCount > 0) Object.assign(payload.storyInputs, { coreCanon: thread.coreCanon, coreDream: thread.coreCanon.coreDream, heroState: thread.heroState, recentChapters: thread.recentChapters, rollingSummary: thread.rollingSummary, currentWorld: thread.currentWorld, usedSeedIds: thread.usedSeedIds, recentRealms: thread.recentRealms });
    }
    accepted = !!data.acceptedResult;
    const result = data.acceptedResult || await runStoryPipeline(payload.storyInputs, { ...payload.pipeline, uid, db, deadlineAt, jobId, storyCostState: data.storyCostBudget, costReservation: createJobCostReservation({ db, jobId, workerId: INSTANCE_ID, environment: RUNTIME_ENVIRONMENT }) });
    accepted = true;
    if (!data.acceptedResult) await generateWithTimeout(() => db.runTransaction(async tx => {
      const ref = db.collection(JOBS_COLLECTION).doc(jobId);
      const snap = await tx.get(ref);
      const deletion = await tx.get(db.collection("accountDeletions").doc(uid));
      if (deletion.exists) throw new Error("ACCOUNT_DELETING");
      if (!snap.exists || (snap.data().environment || "production") !== RUNTIME_ENVIRONMENT || snap.data().status !== "running" || snap.data().workerId !== INSTANCE_ID || Number(snap.data().leaseUntil || 0) <= Date.now()) throw new Error("JOB_LEASE_LOST");
      if (Date.now() >= deadlineAt) throw new Error("SERVER_TIMEOUT");
      tx.update(ref, { acceptedResult: result });
    }, { maxAttempts: 3 }), Math.max(1, deadlineAt - Date.now() - 2000));
    const everlastingThread = await generateWithTimeout(() => persistStoryMemory(db, uid, payload.storyInputs, { ...result, jobId, deadlineAt, expectedWorkerId: INSTANCE_ID, mode: payload.pipeline.rawMode || payload.pipeline.mode }), Math.max(1, deadlineAt - Date.now() - 2000)) || null;
    if (payload.pipeline.sharedThemeKeywords?.length) await generateWithTimeout(() => recordSharedThemeKeywords(db, payload.pipeline.sharedThemeKeywords, payload.storyInputs.language), Math.max(1, Math.min(1000, deadlineAt - Date.now() - 3000))).catch(() => {});
    const heroState = result.heroState;
    await generateWithTimeout(() => resolveJob(jobId, result.story, result.title, db, { ...result, heroState: everlastingThread?.heroState || heroState, everlastingThread, deadlineAt, expectedWorkerId: INSTANCE_ID }), Math.max(1, deadlineAt - Date.now() - 2000));
    finalized = true;
    logEvent(`[JOBS] done job=${jobId}`);
    return true;
  } catch (err) {
    const safeFailureCodes = new Set(["QUALITY_GATE_FAILED", "CHILD_SAFETY_FAILED", "STORY_MEMORY_UNAVAILABLE", "EVERLASTING_CHAPTER_CONFLICT", "SERVER_TIMEOUT", "JOB_LEASE_LOST", "ACCOUNT_DELETING", "REFUND_RETRY_REQUIRED", "STORY_QUEUE_UNAVAILABLE", "STORY_BUDGET_INFEASIBLE", "STORY_COST_BUDGET_REQUIRED", "STORY_BUDGET_CONFIG_INVALID", "STORY_BUDGET_STATE_INVALID", "STORY_BUDGET_STATE_CONFLICT", "STORY_COST_BLOCKED", "STORY_BUDGET_CONCURRENT_CALL", "STORY_BUDGET_UNSUPPORTED_REQUEST", "STORY_INPUT_TOKEN_LIMIT", "STORY_OUTPUT_TOKEN_LIMIT", "STORY_COST_LIMIT", "STORY_MONTHLY_COST_LIMIT", "STORY_USAGE_ENVELOPE_EXCEEDED", "STORY_PRICING_REVIEW_REQUIRED", "STORY_PRICING_REGION_UNREVIEWED", "STORY_MODEL_UNPRICED", "STORY_WRITER_FLASH_REQUIRED"]);
    const safeFailureCode = safeFailureCodes.has(err?.code) ? err.code : null;
    logEvent("[JOBS] generation failed", {
      jobId,
      errorCode: safeFailureCode || err?.code,
      attempt: Array.isArray(err?.diagnostics) ? err.diagnostics.length : undefined,
      score: Number.isFinite(err?.bestScore) ? err.bestScore : undefined,
      rejectionCategory: safeFailureCode || "PIPELINE_REJECTED",
      model: typeof STORY_GEMINI_MODEL === "string" ? STORY_GEMINI_MODEL : undefined,
    });
    // Accepted prose/checkpoint or uncertain finalization must be replayed,
    // never regenerated or refunded after a possibly committed chapter.
    if (accepted || recoveryOnly) return false;
    if (!uid) return false;
    let refunded = false;
    let refundDisposition = null;
    try { refundDisposition = await refundStory(uid, consumed, db, jobId, { expectedWorkerId: INSTANCE_ID }); refunded = refundDisposition === "refunded"; }
    catch (refundErr) { logEvent("refund.pending", { jobId, errorCode: "REFUND_RETRY_REQUIRED" });
      if (refundErr.message === "JOB_LEASE_LOST" || refundErr.message === "JOB_FINALIZATION_PENDING") return false;
    }
    const failureDiagnosticCodes = new Set(["MODEL_JSON_INVALID", "STORY_OUTPUT_INVALID", "STORY_PLAN_INVALID", "STORY_LENGTH_INVALID", "CHILD_SAFETY_FAILED", "QUALITY_GATE_FAILED", "SERVER_TIMEOUT", "STORY_MEMORY_UNAVAILABLE", "EVERLASTING_CHAPTER_CONFLICT", "STORY_COST_LIMIT", "STORY_INPUT_TOKEN_LIMIT", "STORY_OUTPUT_TOKEN_LIMIT"]);
    const failureDetails = Array.isArray(err?.diagnostics) ? err.diagnostics.slice(-6).map(item => ({
      code: failureDiagnosticCodes.has(String(item?.code || "")) ? String(item.code) : "PIPELINE_REJECTED",
      ...(Number.isInteger(item?.attempt) && item.attempt >= 1 && item.attempt <= 20 ? { attempt: item.attempt } : {}),
      ...(Number.isInteger(item?.wordCount) && item.wordCount >= 0 && item.wordCount <= 10000 ? { wordCount: item.wordCount } : {}),
      ...(Number.isFinite(item?.score) && item.score >= 0 && item.score <= 10 ? { score: Number(item.score.toFixed(2)) } : {}),
      ...(typeof item?.passed === "boolean" ? { passed: item.passed } : {}),
      ...(Number.isFinite(item?.critic?.weakestScore) ? { criticMinimum: Number(item.critic.weakestScore.toFixed(2)) } : {}),
    })) : [];
    await failJob(jobId, "story_failed", db, {
      refunded,
      refundDisposition: consumed ? refundDisposition : "no_debit",
      expectedWorkerId: INSTANCE_ID,
      failureCode: safeFailureCode,
      failureDetails,
    });
    return false;
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (uid && (!accepted || finalized)) await releaseGenerationLock(uid, jobId, db);
    processingJobs.delete(jobId);
    releaseSlot();
  }
}

async function dispatchPendingJobs() {
  // Compatibility hook only. All actual recovery runs within authenticated HTTP.
  return;
}

async function dispatchRecoveredPendingJob(jobId, db, { deadlineAt = Date.now() + 25000 } = {}) {
  assertDocumentId(jobId, "job");
  if (!Number.isFinite(deadlineAt) || deadlineAt <= Date.now()) return false;
  deadlineAt = Math.min(deadlineAt, Date.now() + 25000);
  const ref = db.collection(JOBS_COLLECTION).doc(jobId);
  const token = crypto.randomUUID();
  const dispatch = await db.runTransaction(async tx => {
    const snap = await tx.get(ref);
    if (!snap.exists) return null;
    const d = snap.data();
    if ((d.environment || "production") !== RUNTIME_ENVIRONMENT || d.status !== "pending" || d.acceptedResult
      || d.refundedAt || Number(d.dispatchLeaseUntil || 0) > Date.now() || Number(d.recoveryLeaseUntil || 0) > Date.now()) return null;
    if (d.recoveryShard !== recoveryShardFor(jobId)) return null;
    assertUid(d.uid);
    if (!d.idempotencyKey || normalizeIdempotencyKey(d.idempotencyKey) !== d.idempotencyKey) return null;
    const [deletion, refund, intent] = await Promise.all([
      tx.get(db.collection("accountDeletions").doc(d.uid)), tx.get(db.collection("creditRefunds").doc(jobId)),
      tx.get(db.collection("storyCreditIntents").doc(jobId)),
    ]);
    if (deletion.exists || refund.exists || !intent.exists || intent.data().uid !== d.uid
      || intent.data().consumed !== d.consumed || intent.data().recoveryShard !== d.recoveryShard
      || intent.data().jobId !== jobId || intent.data().idempotencyKey !== d.idempotencyKey
      || intent.data().requestFingerprint !== d.requestFingerprint
      || (intent.data().environment || "production") !== RUNTIME_ENVIRONMENT || !["consumed", "attached"].includes(intent.data().status)) return null;
    const attempt = Number(d.dispatchAttempt || 0) + (d.dispatchUncertain ? 0 : 1);
    if (!Number.isInteger(attempt) || attempt > 32 || Date.now() >= deadlineAt) return null;
    tx.update(ref, { dispatchAttempt: attempt, dispatchOwner: token, dispatchLeaseUntil: deadlineAt + 5000 });
    return { ...d, dispatchAttempt: attempt };
  });
  if (!dispatch) return false;
  let uncertain = false;
  try {
    await enqueueStoryTask({ projectId: process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID,
      workerUrl: process.env.STORY_WORKER_URL || process.env.STAGING_WORKER_URL,
      serviceAccountEmail: process.env.STORY_WORKER_SERVICE_ACCOUNT || process.env.STAGING_WORKER_SERVICE_ACCOUNT,
      jobId, uid: dispatch.uid, idempotencyKey: dispatch.idempotencyKey, dispatchAttempt: dispatch.dispatchAttempt });
    return true;
  } catch (error) { uncertain = error.uncertain === true; return false; }
  finally {
    await db.runTransaction(async tx => {
      const fresh = await tx.get(ref);
      if (!fresh.exists || fresh.data().dispatchOwner !== token) return;
      tx.update(ref, { dispatchOwner: null, dispatchLeaseUntil: null, dispatchUncertain: uncertain });
    });
  }
}

async function failJob(jobId, errorMsg, db, { refunded = false, refundDisposition = null, expectedWorkerId = null, failureCode = null, failureDetails = [] } = {}) {
  const suppressed = refundDisposition === "suppressed";
  const noDebit = refundDisposition === "no_debit";
  const update = { status: refunded || suppressed || noDebit ? "failed" : "refundPending", error: errorMsg || null, completedAt: Date.now(), leaseUntil: null, refundLeaseUntil: null };
  // Fixed server-selected diagnostics remain private; polling keeps its existing
  // localized story_failed contract rather than exposing provider text.
  if (failureCode) update.failureCode = failureCode;
  const safeDetails = typeof safePipelineDiagnostics === "function" ? safePipelineDiagnostics(failureDetails) : (Array.isArray(failureDetails) ? failureDetails.slice(0, 6) : []);
  if (safeDetails.length) update.failureDetails = safeDetails;
  if (suppressed || noDebit) Object.assign(update, { refundDisposition, creditRestored: false, disposedAt: Date.now(), refundedAt: null });
  else if (refunded) update.refundedAt = Date.now();
  else update.refundAttemptAt = Date.now();
  if (db) {
    await db.runTransaction(async tx => {
      const ref = db.collection(JOBS_COLLECTION).doc(jobId);
      const snap = await tx.get(ref);
      if (!snap.exists) return;
      const job = snap.data();
      if ((job.environment || "production") !== RUNTIME_ENVIRONMENT) throw new Error("JOB_ENVIRONMENT_MISMATCH");
      if ((await tx.get(db.collection("accountDeletions").doc(job.uid))).exists) return;
      if (job.status === "done" || job.acceptedResult) throw new Error("JOB_FINALIZATION_PENDING");
      if (expectedWorkerId && (job.status !== "running" || job.workerId !== expectedWorkerId || Number(job.leaseUntil || 0) <= Date.now())) throw new Error("JOB_LEASE_LOST");
      tx.update(ref, update);
    });
  } else {
    const job = jobStore.get(jobId);
    if (job) jobStore.set(jobId, { ...job, ...update });
  }
}

// Read a job for the polling endpoint. Verifies the requesting uid owns the
// job (anyone querying someone else's jobId gets `forbidden`, never the data).
async function loadJob(jobId, requestingUid) {
  // In-memory first (cheap; covers dev-anon and freshly-created jobs).
  const mem = jobStore.get(jobId);
  if (mem) {
    if (mem.uid && requestingUid && mem.uid !== requestingUid) {
      return { status: "forbidden" };
    }
    return mem;
  }
  // Firestore lookup for real users.
  if (!hasFirebaseAdminConfigured()) return { status: "expired" };
  try {
    const db = getFirestoreDb();
    const snap = await db.collection(JOBS_COLLECTION).doc(jobId).get();
    if (!snap.exists) return { status: "expired" };
    const data = snap.data();
    if (requestingUid && data.uid && data.uid !== requestingUid) {
      return { status: "forbidden" };
    }
    return {
      status: data.status,
      story: data.story || null,
      title: data.title || null,
      error: data.error || null,
      // Safe, server-selected diagnostic only; never expose provider text or
      // story content. The client uses this to distinguish a quality/pipeline
      // rejection from transport or authentication failure.
      failureCode: data.failureCode || null,
      failureDetails: typeof safePipelineDiagnostics === "function" ? safePipelineDiagnostics(data.failureDetails) : (Array.isArray(data.failureDetails) ? data.failureDetails.slice(0, 6) : []),
      consumed: data.consumed || null,
      language: data.language || data.payload?.storyInputs?.language || null,
      childName: data.childName || null,
      mode: data.rawMode || data.mode || null,
      usedSeed: data.usedSeed || null,
      continuitySummary: data.continuitySummary || null,
      qualityScore: data.qualityScore ?? null,
      everlastingThread: data.everlastingThread || null,
    };
  } catch (e) {
    logEvent(`loadJob error for ${jobId}: ${e.message}`);
    return { status: "expired" };
  }
}

function hasFirebaseAdminConfigured() {
  return !!(
    FIREBASE_PROJECT_ID
  );
}

// Sweeper — finds abandoned jobs older than JOB_STALE_MS and refunds them.
// A failed refund remains refundPending and is retried on the next sweep.
// refundedAt is written only after the creditRefunds transaction succeeds.
async function sweepStalePendingJobs({ shards = Array.from({ length: 64 }, (_, i) => i) } = {}) {
  // Legacy test/operator adapter; never invoked on startup or from a timer.
  if (!hasFirebaseAdminConfigured()) return;
  const db = getFirestoreDb();
  const executor = createStoryRecoveryExecutor({ db, environment: RUNTIME_ENVIRONMENT,
    processFirestoreJob, refundStory, releaseGenerationLock, jobsCollection: JOBS_COLLECTION,
    dispatchPendingJob: dispatchRecoveredPendingJob, config: { migrateLegacy: true, staleMs: JOB_STALE_MS } });
  const deadlineAt = Date.now() + 90000;
  const results = [];
  // First bounded pass migrates legacy IDs; second discovers those migrated rows.
  for (let pass = 0; pass < 2; pass++) for (let offset = 0; offset < shards.length; offset += 8) {
    if (Date.now() >= deadlineAt - 1000) return results;
    results.push(await executor.run({ shards: shards.slice(offset, offset + 8), deadlineAt }));
  }
  return results;
}

function isAiProviderUnavailableError(error) {
  const message = String(error?.message || error || "").toLowerCase();
  return (
    message.includes("not configured") ||
    message.includes("credit balance is too low") ||
    message.includes("rate limit") ||
    message.includes("temporarily unavailable") ||
    message.includes("overloaded") ||
    message.includes("service unavailable") ||
    message.includes("timed out") ||
    message.includes("aborterror")
  );
}

// =============================================================================
// Express app
// =============================================================================


app.disable("x-powered-by");

if (process.env.NODE_ENV === "production") {
  app.set("trust proxy", 1);
}

// HTTPS redirect — must be first in production
if (process.env.NODE_ENV === "production") {
  app.use((req, res, next) => {
    if (req.headers["x-forwarded-proto"] !== "https") {
      return res.redirect(301, "https://" + req.headers.host + req.url);
    }
    next();
  });
}

// Security headers — before static files so everything gets them
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        // 'unsafe-inline' removed from scriptSrc — inline scripts moved to
        // app-bridge.js. Firebase CDN modules are ES modules loaded via
        // import() from app.js (same-origin script); gstatic hosts the SDK.
        // Hash allows the inline script Firebase SDK injects during auth redirects.
        scriptSrc: ["'self'", "https://www.gstatic.com", "https://apis.google.com", "https://www.google.com", "'sha256-MZ5pOnzzljePZPISJ/To4rVQ+wFS4PK2f4PhHmAIW7Q='"],
        connectSrc: [
          "'self'",
          "https://*.googleapis.com",
          "https://*.firebaseio.com",
          "https://*.firebasestorage.app",
          "https://www.gstatic.com",
          "https://www.google.com",
          "https://identitytoolkit.googleapis.com",
          "https://securetoken.googleapis.com",
          "https://firestore.googleapis.com",
          "https://firebaseinstallations.googleapis.com",
          "https://recaptchaenterprise.googleapis.com",
          "https://firebaseappcheck.googleapis.com",
        ],
        frameSrc: ["'self'", "https://*.firebaseauth.com", "https://www.google.com", "https://recaptcha.net"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        imgSrc: ["'self'", "data:", "https:"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
      },
    },
  })
);

// Saved stories can be longer than generation-input payloads.
app.use("/api/story/translate", express.json({ limit: "256kb" }));
// Request size limit
app.use(express.json({ limit: "10kb" }));
app.use(compression());

// CORS — scoped to API routes only.
// Applying CORS globally blocks same-origin static assets (app.js, CSS, fonts)
// with HTTP 500 when the request's Origin header isn't in ALLOWED_ORIGINS,
// because Express's default error handler converts the thrown CORS error to 500.
// Static file requests are same-origin and don't need CORS at all; only the
// JSON API routes below need to opt in.
// Duplicate corsMiddleware declaration removed. The global definition at the top is used.

// Duplicate generateLimiter declaration removed. The definition at the top is used.

const polishLimiter = buildAiLimiter({
  windowMs: POLISH_LIMIT_WINDOW_MS,
  max: POLISH_LIMIT_MAX,
  routeLabel: "/polish",
});

// Request logging — includes trace ID for log correlation
app.use((req, res, next) => {
  logEvent(`[${req.requestId}] ${req.method} ${req.url}`);
  next();
});

// =============================
// PRODUCTION CACHING HEADERS
// =============================
app.use((req, res, next) => {
  if (req.url === '/sw.js' || req.url === '/offline.js') {
    res.setHeader('Cache-Control', 'no-cache');
  } else if (req.url.match(/\.(js|css|png|jpg|jpeg|webp|svg)$/)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'no-cache');
  }
  next();
});

// Digital Asset Links — required for Android TWA/Capacitor app verification.
// Replace SHA256_CERT_FINGERPRINT with the output of:
//   keytool -list -v -keystore saint-angels-stories-release.jks -alias saint-angels-stories
// in the "SHA256:" line (colon-separated hex pairs).
app.get("/.well-known/assetlinks.json", (req, res) => {
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.json([{
    relation: ["delegate_permission/common.handle_all_urls"],
    target: {
      namespace: "android_app",
      package_name: "com.saintangelsstories.app",
      sha256_cert_fingerprints: [
        process.env.ANDROID_SHA256_FINGERPRINT || "REPLACE_WITH_RELEASE_KEYSTORE_SHA256",
      ],
    },
  }]);
});

// Cloud Run hosts API + compliance/operations only. Capacitor loads the app
// from the installed Android bundle, not from this server. Keep route and
// file paths literal; no catch-all static directory or URL-derived file path.
const publicPolicyFiles = {
  "/privacy-policy": "privacy.html", "/privacy.html": "privacy.html",
  "/delete-account": "delete-account.html", "/delete-account.html": "delete-account.html",
  "/terms": "terms.html", "/terms.html": "terms.html",
  "/trust": "trust.html", "/trust.html": "trust.html",
};
for (const asset of ["static-localization.js", "modules/i18n.js", "modules/settings-i18n.js", "modules/runtime-catalog.js",
  "modules/commercial-legal-catalog.js", "style.css", "styles/tokens.css", "styles/base.css", "styles/components.css", "styles/app-rebuild.css", "admin.css", "admin.js", "runtime-config.js"]) {
  publicPolicyFiles["/" + asset] = asset;
}
for (const [route, asset] of Object.entries(publicPolicyFiles)) {
  app.get(route, (_req, res) => {
    res.setHeader("Cache-Control", "no-cache, must-revalidate");
    res.sendFile(path.join(PUBLIC_DIR, asset));
  });
}

app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    aiEnabled: AI_ENABLED,
  });
});

app.get(["/ready", "/readiness"], async (req, res) => {
  if (!AI_ENABLED || !hasFirebaseAdminConfigured()) {
    return res.status(503).json({ status: "not_ready", reason: "dependencies_unconfigured" });
  }
  try {
    const db = getFirestoreDb();
    await db.collection("users").limit(1).get();
    return res.json({ status: "ready" });
  } catch (error) {
    logEvent(`[READY] dependency check failed: ${error.message}`);
    return res.status(503).json({ status: "not_ready", reason: "dependency_unavailable" });
  }
});

// Private operations console. The page is harmless without a Firebase session;
// all data routes below require a verified token and an explicit admin allowlist
// or Firebase custom claim. No customer routes are exposed through this page.
app.get("/admin", (req, res) => {
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.sendFile(path.join(PUBLIC_DIR, "admin.html"));
});

app.get("/api/admin/overview", requireAdmin, async (req, res) => {
  try {
    const db = getFirestoreDb();
    const [usersSnap, jobsSnap, eventsSnap] = await Promise.all([
      db.collection("users").orderBy("createdAt", "desc").limit(50).get(),
      queryRecentJobs({ db, environment: RUNTIME_ENVIRONMENT, limit: 50 }),
      ADMIN_DIAGNOSTICS_ENABLED
        ? db.collection("diagnosticEvents").orderBy("createdAt", "desc").limit(50).get()
        : Promise.resolve({ docs: [] }),
    ]);
    const users = usersSnap.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        id: doc.id.slice(0, 8),
        email: maskAdminEmail(data.email),
        children: Array.isArray(data.children) ? data.children.length : 0,
        createdAt: adminDate(data.createdAt),
      };
    });
    const jobs = jobsSnap.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        status: String(data.status || "unknown").slice(0, 30),
        mode: String(data.mode || data.storyMode || "unknown").slice(0, 30),
        createdAt: adminDate(data.createdAt),
      };
    });
    const events = eventsSnap.docs.map((doc) => {
      const data = doc.data() || {};
      return {
        event: String(data.event || "diagnostic").slice(0, 80),
        status: String(data.status || "recorded").slice(0, 80),
        createdAt: adminDate(data.createdAt),
      };
    });
    return res.json({
      health: { status: "ok", aiEnabled: AI_ENABLED },
      summary: { users: usersSnap.size, jobs: jobsSnap.size },
      users,
      jobs,
      events,
    });
  } catch (error) {
    logEvent(`[ADMIN] overview failed: ${error.message}`);
    return res.status(503).json({ error: "Admin data is temporarily unavailable." });
  }
});

app.post("/api/admin/diagnostic-event", requireAdmin, express.json({ limit: "2kb" }), async (req, res) => {
  if (!ADMIN_DIAGNOSTICS_ENABLED) return res.status(404).json({ error: "Diagnostics are disabled." });
  const event = String(req.body?.event || "").replace(/[^a-z0-9_.:-]/gi, "").slice(0, 80);
  if (!event) return res.status(400).json({ error: "A diagnostic event is required." });
  try {
    const db = getFirestoreDb();
    await db.collection("diagnosticEvents").add({
      event,
      status: String(req.body?.status || "recorded").slice(0, 80),
      appVersion: String(req.body?.appVersion || "unknown").slice(0, 40),
      uidHash: crypto.createHash("sha256").update(String(req.authUser.uid)).digest("hex").slice(0, 16),
      createdAt: FieldValue.serverTimestamp(),
    });
    return res.json({ ok: true });
  } catch (error) {
    logEvent(`[ADMIN] diagnostic event failed: ${error.message}`);
    return res.status(503).json({ error: "Diagnostic event could not be recorded." });
  }
});

app.post("/api/admin/staging-test-credits", requireAdmin, express.json({ limit: "2kb" }), async (req, res) => {
  if (!STAGING_TEST_CREDITS_ENABLED) {
    return res.status(404).json({ error: "Staging test credits are disabled." });
  }
  const email = String(req.body?.email || "").trim().toLowerCase();
  const uid = String(req.body?.uid || "").trim();
  if (!email && !uid) return res.status(400).json({ error: "A Firebase email or UID is required." });
  const requestedCredits = Number(req.body?.credits ?? 2);
  const credits = Number.isInteger(requestedCredits) && requestedCredits > 0
    ? Math.min(requestedCredits, 100)
    : 2;
  try {
    const target = uid ? await getAdminAuth().getUser(uid) : await getAdminAuth().getUserByEmail(email);
    const db = getFirestoreDb();
    await db.runTransaction(async tx => {
      if ((await tx.get(db.collection("accountDeletions").doc(target.uid))).exists) throw new Error("ACCOUNT_DELETING");
      const grant = { stagingTestCredits: credits, stagingTestCreditsGrantedAt: Date.now(),
        stagingTestCreditsGrantedBy: String(req.authUser.uid) };
      tx.set(billingProfileRef(db, target.uid), grant, { merge: true });
      tx.set(billingLedgerRef(db, target.uid), { uid: target.uid, ...grant }, { merge: true });
    });
    logEvent(`[ADMIN] staging test credits granted target=${target.uid} by=${req.authUser.uid}`);
    return res.json({ ok: true, credits, targetUid: target.uid });
  } catch (error) {
    logEvent(`[ADMIN] staging test credit grant failed: ${error.message}`);
    return res.status(404).json({ error: "The selected Firebase user could not be found." });
  }
});

// =============================================================================
// Polish endpoint — runs a pre-generated story through the editor pass only
// Used as fallback when procedural stories need AI polish
// =============================================================================

// Private on-read translation. Original library entries are never updated here.
app.options("/api/story/translate", corsMiddleware);
app.post("/api/story/translate", corsMiddleware, requireAppCheck, requireAiAuth, polishLimiter, [
  body("title").optional().isString().isLength({ max: 500 }),
  body("text").isString().isLength({ min: 1, max: 45000 }),
  body("language").isString().trim().custom(isContentLanguage),
  body("sourceLanguage").optional({ nullable: true }).isString().trim().custom(isContentLanguage),
], async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (!req.authUser?.uid) return res.status(401).json({ code: "story_translation_auth_required" });
  if (!validationResult(req).isEmpty()) return res.status(400).json({ code: "story_translation_invalid" });
  if (!AI_ENABLED) return res.status(503).json({ code: "story_translation_unavailable" });
  try {
    const providerDeadlineAt = Date.now() + 85000;
    const translated = await generateWithTimeout((signal) => translateStoryContent(req.body, {
      signal, deadlineAt: providerDeadlineAt + 20000, providerDeadlineAt,
    }), 85000);
    if (!isStoryOutputSafe(translated.text) || isUnsafeForChildren(translated.text)) {
      return res.status(422).json({ code: "story_translation_unsafe" });
    }
    return res.json(translated);
  } catch {
    // Do not log story text, title, names, or the provider's request payload.
    return res.status(503).json({ code: "story_translation_unavailable" });
  }
});

app.options("/polish", corsMiddleware);
app.post(
  "/polish",
  corsMiddleware,
  requireAppCheck,
  requireAiAuth,
  polishLimiter,
  [
    body("story").isString().isLength({ min: 10, max: 5000 }).trim(),
    body("language").optional().isString().trim().custom(isContentLanguage),
    body("dialect").optional().custom(isSupportedStoryLocale),
    body("mode").optional().isIn(["edit", "rewrite"]),
  ],
  async (req, res) => {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Invalid story text." });
      }

      const { story, dialect, language, mode } = req.body;
      const cleanDialect = normalizeContentLanguage(language || dialect);
      const polishMode = mode === "rewrite" ? "rewrite" : "edit";

      if (containsSuspiciousContent(story) || isUnsafeForChildren(story) || containsPromptInjection(story)) {
        return res.status(400).json({ error: "Please provide a safe bedtime story." });
      }

      logEvent(`Polish endpoint: ${polishMode} pass through the Vertex story pipeline`);

      // Rewrite mode = aggressive Disney-grade rewrite of a rough procedural
      // draft. Edit mode = conservative grammar/flow pass on an AI story.
      const polishSystem = EDITOR_SYSTEM_PROMPT;
      // In rewrite mode we frame the draft as a story brief so Sonnet
      // treats it as a spec to discard rather than text worth preserving.
      const polishPrompt = polishMode === "rewrite"
        ? `STORY BRIEF (ignore the prose, use only the facts below):\n\n${story}\n\nNow write a completely new bedtime story using only the character name, companion, setting, and goal from the brief above. Do not keep any sentences from the brief.`
        : buildGrammarPrompt(story, cleanDialect);
      const polishTemperature = polishMode === "rewrite" ? 1.0 : 0.2;
      const polishMaxTokens = polishMode === "rewrite" ? 2000 : 1200;

      const polishedResult = await generateGeminiStory({
        systemPrompt: polishSystem,
        runtimeContext: { name: "Little Star", age: "7", interests: "kindness", language: cleanDialect, customIdea: polishPrompt },
        recentSeeds: [],
      });
      const polished = polishedResult.sections.join("\n\n");
      const finalStory = finalizeStoryLocally(polished, cleanDialect, "Polish endpoint output");

      if (!isStoryOutputSafe(finalStory) || isUnsafeForChildren(finalStory)) {
        return res.status(422).json({ error: "Story could not be polished to quality standard." });
      }

      logEvent("Polish endpoint: complete");
      res.json({ story: finalStory, language: cleanDialect });
    } catch (error) {
      if (isAiProviderUnavailableError(error)) {
        logEvent(`Polish endpoint: AI unavailable; fallback rejected closed. Reason: ${error.message}`);
        return res.status(503).json({ error: "Story polishing is temporarily unavailable." });
      }

      logEvent(`Polish endpoint error: ${error.message}`);
      return res.status(422).json({ error: "Story could not be polished to quality standard." });
    }
  }
);

// =============================================================================
// Story generation endpoint
// =============================================================================

// =============================================================================
// Teddy top-up / credit status endpoint
// =============================================================================
app.options("/api/teddy-topup", corsMiddleware);
app.get("/api/teddy-topup", corsMiddleware, requireAppCheck, requireAiAuth, async (req, res) => {
  const uid = req.authUser?.uid;
  // Anonymous local dev (REQUIRE_AUTH_FOR_AI_ROUTES=false) — no Firestore lookup.
  // Treat as premium so the local UI works, but never apply this branch in prod
  // (preflightCheck refuses to boot in prod when REQUIRE_AUTH_FOR_AI_ROUTES=false).
  if (!uid) return res.status(401).json({ error: "Please log in to view story credits." });

  try {
    const db = getFirestoreDb();
    const userSnap = await db.collection("users").doc(uid).get();
    const userData = userSnap.exists ? userSnap.data() : {};
    const ledgerSnap = await billingLedgerRef(db, uid).get();
    const buckets = readBillingBuckets(userData, ledgerSnap.exists ? ledgerSnap.data() : {});
    const paidSnap = await billingProfileRef(db, uid).get();
    const paid = paidSnap.exists ? paidSnap.data() : {};
    const remaining = buckets.monthlyRemaining + buckets.bonusCredits + buckets.starterCredits + buckets.stagingTestCredits + (RUNTIME_ENVIRONMENT === "production" && paid.oneOffAvailable ? 1 : 0);
    const isPremium = !!(paid.isSubscribed || paid.isPremium);
    return res.json({
      teddies_remaining: remaining,
      monthly_remaining: buckets.monthlyRemaining,
      bonus_credits: buckets.bonusCredits,
      starter_credits: buckets.starterCredits,
      staging_test_credits: buckets.stagingTestCredits,
      teddies_last_reset: paid.subscriptionStartDate || null,
      is_premium: isPremium,
    });
  } catch (e) {
    logEvent(`teddy-topup error: ${e.message}`);
    return res.json({ teddies_remaining: null, teddies_last_reset: null, is_premium: false });
  }
});

// =============================================================================
// Stripe — checkout + webhook
// =============================================================================

app.options("/api/checkout", corsMiddleware);
// =============================================================================
// Account Deletion
// Cancels Stripe subscription, wipes all Firestore user data, deletes Auth
// account. Client is responsible for clearing localStorage and unregistering
// the service worker after receiving 200.
// =============================================================================

app.post("/api/children/:childId/everlasting", corsMiddleware, express.json({ limit: "1kb" }), requireAppCheck, requireAiAuth, async (req, res) => {
  try {
    validateThreadControlRequest(req.body, req.authUser?.uid, req.params.childId);
    const result = await controlEverlastingThread({ db: getFirestoreDb(), uid: req.authUser?.uid,
      childId: req.params.childId, action: req.body?.action });
    return res.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof SecurityContractError) return res.status(error.status).json({ code: error.code });
    const allowed = ["INVALID_THREAD_CONTROL", "ACCOUNT_DELETING", "CHILD_NOT_FOUND", "STORY_GENERATION_IN_PROGRESS"];
    return res.status(allowed.includes(error.message) ? error.status : 503).json({ code: allowed.includes(error.message) ? error.message : "THREAD_CONTROL_FAILED" });
  }
});

// Remove identifying purchase data but preserve private anti-replay barriers.
// A redeemed or revoked purchase must not become redeemable after deletion.
async function retireGooglePlayFraudRecords(db, uid, collectionName) {
  if (!["googlePlayPurchaseTokens", "googlePlayOrders"].includes(collectionName)) throw new Error("INVALID_FRAUD_COLLECTION");
  let records;
  do {
    records = await db.collection(collectionName).where("uid", "==", uid).limit(100).get();
    for (const record of records.docs) {
      await db.runTransaction(async tx => {
        const [deletion, current] = await Promise.all([
          tx.get(db.collection("accountDeletions").doc(uid)), tx.get(record.ref),
        ]);
        if (!deletion.exists) throw new Error("ACCOUNT_DELETION_REQUIRED");
        if (!current.exists || current.data().uid !== uid) return;
        const data = current.data();
        const environment = data.environment === undefined ? "production" : data.environment;
        if (!["production", "staging"].includes(environment)) throw new Error("GOOGLE_PLAY_ENVIRONMENT_MISMATCH");
        tx.set(record.ref, {
          uid: null, environment, accountDeleted: true, retiredAt: Date.now(),
          ...(typeof data.tokenHash === "string" && /^[a-f0-9]{64}$/.test(data.tokenHash) ? { tokenHash: data.tokenHash } : {}),
          ...(typeof data.packageName === "string" ? { packageName: data.packageName } : {}),
          ...(typeof data.productId === "string" ? { productId: data.productId } : {}),
        });
      });
    }
  } while (records.size === 100);
}

app.delete("/api/account", corsMiddleware, requireAppCheck, requireAiAuth, async (req, res) => {
  const uid = req.authUser?.uid;
  if (!uid) return res.status(401).json({ error: "Not authenticated." });
  const authTime = Number(req.authUser?.auth_time || 0);
  if (!authTime || (Date.now() / 1000) - authTime > 5 * 60) {
    return res.status(401).json({ error: "Recent authentication required before account deletion.", code: "recent_auth_required" });
  }

  try {
    const db = hasFirebaseAdminConfigured() ? getFirestoreDb() : null;
    const deletionRef = db?.collection("accountDeletions").doc(uid);
    if (deletionRef) await deletionRef.set({ uid, status: "in_progress", startedAt: Date.now(), updatedAt: Date.now() }, { merge: true });

    // 1. Fetch user doc to get Stripe subscription ID
    let subscriptionId = null;
    if (db) {
      const userSnap = await db.collection("users").doc(uid).get();
      subscriptionId = userSnap.exists ? userSnap.data()?.subscriptionId : null;
    }

    // 2. Stripe cancellation is blocking and retryable: never delete the
    // account while a paid subscription may remain active.
    if (subscriptionId) {
      try {
        await cancelSubscription(subscriptionId);
        logEvent(`[DELETE] Stripe subscription cancelled uid=${uid}`);
      } catch (stripeErr) {
        if (deletionRef) await deletionRef.set({ status: "retry_required", phase: "stripe_cancel", error: String(stripeErr.message || stripeErr).slice(0, 500), updatedAt: Date.now() }, { merge: true });
        logEvent(`[DELETE] Stripe cancel blocked uid=${uid}: ${stripeErr.message}`);
        return res.status(503).json({ error: "Account deletion is temporarily unavailable. Please try again.", code: "deletion_retry_required" });
      }
    }

    // Account deletion must not silently leave a Play subscription renewing.
    // A missing legacy raw-token reference or provider outage is retryable;
    // preserve the data and tombstone rather than falsely reporting success.
    if (db) {
      try {
        await cancelGooglePlayAccountSubscriptions({ db, uid, playApi: googlePlayApi,
          enabled: process.env.GOOGLE_PLAY_BILLING_ENABLED === "true" });
      } catch {
        if (deletionRef) await deletionRef.set({ status: "retry_required", phase: "play_cancel", updatedAt: Date.now() }, { merge: true });
        logEvent("billing.verification_failed");
        return res.status(503).json({ error: "Account deletion is temporarily unavailable. Please try again.", code: "deletion_retry_required" });
      }
    }

    // 3. Delete Firestore user documents (bounded, retryable cleanup)
    if (db) {
      const batch = db.batch();
      batch.delete(billingLedgerRef(db, uid));
      batch.delete(db.collection("financialLedger").doc(uid));
      batch.delete(db.collection(USER_RATE_COLLECTION).doc(uid));
      batch.delete(db.collection(USER_LOCKS_COLLECTION).doc(uid));
      batch.delete(db.collection("userRateLimits").doc(`profile-${crypto.createHash("sha256").update(uid).digest("hex")}`));

      // Clean up all server-side records carrying this UID. Delete in bounded
      // batches so deletion cannot leave personal payloads behind when a user
      // has more than one page of jobs, retries, or idempotency records.
      const deleteOwnedRecords = async (collectionName) => {
        let records;
        do {
          records = await db.collection(collectionName)
            .where("uid", "==", uid)
            .limit(500)
            .get();
          if (records.empty) break;
          const recordBatch = db.batch();
          records.docs.forEach(d => recordBatch.delete(d.ref));
          await recordBatch.commit();
        } while (records.size === 500);
      };
      await deleteOwnedRecords(JOBS_COLLECTION);
      await deleteOwnedRecords("storyIdempotency");
      await deleteOwnedRecords("creditRefunds");
      await deleteOwnedRecords("financialLedger");
      await retireGooglePlayFraudRecords(db, uid, "googlePlayPurchaseTokens");
      await retireGooglePlayFraudRecords(db, uid, "googlePlayOrders");
      await deleteOwnedRecords("googlePlayEntitlements");
      await deleteOwnedRecords("googlePlayProviderActions");
      await deleteOwnedRecords("googlePlayReconciliation");
      await deleteOwnedRecords("googlePlayRtdnRetries");
      await deleteOwnedRecords("rtdnFailedEvents");
      await deleteOwnedRecords("storyTerminalFailures");
      await deleteOwnedRecords("storyCreditIntents");
      const writer = db.bulkWriter({ throttling: { initialOpsPerSecond: 100, maxOpsPerSecond: 100 } });
      writer.onWriteError(error => error.failedAttempts < 3);
      try { await db.recursiveDelete(db.collection("users").doc(uid), writer); }
      finally { await writer.close(); }
      batch.delete(db.collection("users").doc(uid));
      await batch.commit();
    }

    // 4. Invalidate in-memory profile cache
    invalidateProfile(uid);

    // 5. Delete the Firebase Auth account (point of no return)
    await getFirebaseAdminInstance().deleteUser(uid).catch(error => { if (error.code !== "auth/user-not-found") throw error; });

    if (deletionRef) await deletionRef.set({ status: "completed", completedAt: Date.now(), updatedAt: Date.now() }, { merge: true });

    logEvent(`[DELETE] Account fully deleted uid=${uid}`);
    return res.json({ success: true });

  } catch (err) {
    logEvent("account_deletion_failed");
    if (hasFirebaseAdminConfigured()) await getFirestoreDb().collection("accountDeletions").doc(uid).set({ status: "retry_required", phase: "data_or_auth", updatedAt: Date.now() }, { merge: true }).catch(() => {});
    return res.status(503).json({ error: "Account deletion failed. Please try again.", code: "deletion_retry_required" });
  }
});

app.post("/api/checkout", corsMiddleware, express.json({ limit: "4kb" }), (req, res, next) => {
  const type = req.body?.type;
  // One-off 99p checkout can be started as a guest (no signup/login).
  if (type === "oneoff") {
    return createCheckoutSession(req, res);
  }
  return requireAiAuth(req, res, () => createCheckoutSession(req, res));
});

const googlePlayApi = createGooglePlayClient();

// Google Play Billing verification endpoint for the native Android app.
// Billing remains fail-closed unless GOOGLE_PLAY_BILLING_ENABLED=true.
app.post(
  "/api/google-play/verify",
  corsMiddleware,
  express.json({ limit: "8kb" }),
  requireAppCheck,
  requireAiAuth,
  [
    body("productId").isString().isLength({ min: 1, max: 200 }).trim(),
    body("purchaseToken").isString().isLength({ min: 20, max: 4096 }).trim(),
    body("packageName").equals(process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app"),
    body("purchaseType").isIn(["subscription", "oneoff", "pack"]),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) return res.status(400).json({ error: "Invalid Google Play purchase data." });

    if (process.env.GOOGLE_PLAY_BILLING_ENABLED !== "true") {
      return res.status(501).json({
        error: "Google Play purchase verification is not configured on this Cloud Run service.",
        code: "google_play_verification_unconfigured",
      });
    }

    try {
      const db = getFirestoreDb();
      const packageName = process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app";
      const result = await verifyAndGrantPurchase({
        db,
        uid: req.authUser.uid,
        productId: req.body.productId,
        purchaseToken: req.body.purchaseToken,
        packageName,
        purchaseType: req.body.purchaseType,
        playApi: googlePlayApi,
        fieldValue: FieldValue,
        environment: RUNTIME_ENVIRONMENT,
      });
      invalidateProfile(req.authUser.uid);
      return res.json({ ok: true, ...result });
    } catch (error) {
      logEvent("billing.verification_failed");
      const classified = classifyBillingProviderError(error);
      return res.status(classified.retryable ? 503 : 402).json({ error: "Google Play purchase could not be verified.", code: classified.retryable ? "GOOGLE_PLAY_RETRY_REQUIRED" : "GOOGLE_PLAY_PURCHASE_INVALID" });
    }
  },
);

async function verifyPubSubOidcRequest(req) {
  const audience = String(process.env.GOOGLE_PLAY_RTDN_AUDIENCE || process.env.BASE_URL || "").replace(/\/$/, "");
  const expectedServiceAccount = String(process.env.GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT || "").trim().toLowerCase();
  return verifyInternalOidcRequest(req, { audience, serviceAccount: expectedServiceAccount });
}

// Pub/Sub pushes an OIDC bearer token. Cloud Run IAM remains private for the
// worker; this API route performs its own explicit caller verification.
app.post("/internal/google-play/rtdn", express.json({ limit: "32kb" }), async (req, res) => {
  let parsed = null;
  let classified = null;
  try {
    await verifyPubSubOidcRequest(req);
    if (process.env.GOOGLE_PLAY_RTDN_ENABLED !== "true") {
      return res.status(501).json({ error: "Google Play RTDN is not enabled on this service." });
    }
    parsed = parseRtdnEnvelope(req.body, process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app");
    classified = classifyRtdnEvent(parsed.notification);
    const result = await processRtdnPurchase({
      db: getFirestoreDb(),
      packageName: process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app",
      classified,
      playApi: googlePlayApi,
      fieldValue: FieldValue,
      environment: RUNTIME_ENVIRONMENT,
    });
    return res.status(202).json({ accepted: true, eventId: parsed.eventId, classified, result });
  } catch (error) {
    logEvent("billing.verification_failed");
    if (error.status === 401 || String(error.message || "").startsWith("RTDN_OIDC")) return res.status(401).json({ error: "RTDN authentication failed." });
    if (error.status === 503 && !parsed) return res.status(503).json({ error: "RTDN authentication unavailable." });
    if (parsed) {
      try {
        await recordFailedRtdnEvent({ db: getFirestoreDb(), eventId: parsed.eventId, classified,
          packageName: process.env.GOOGLE_PLAY_PACKAGE_NAME || "com.saintangelsstories.app",
          environment: RUNTIME_ENVIRONMENT, error });
      } catch (deadLetterError) {
        logEvent(`[RTDN] dead-letter write failed: ${deadLetterError.message}`);
      }
      return res.status(500).json({ error: "RTDN processing failed; retry required." });
    }
    return res.status(400).json({ error: "Invalid RTDN event.", code: "INVALID_RTDN_EVENT" });
  }
});

app.options("/api/guest/generate-oneoff", corsMiddleware);
app.post(
  "/api/guest/generate-oneoff",
  corsMiddleware,
  express.json({ limit: "8kb" }),
  requireAppCheck,
  generateLimiter,
  [
    body("checkoutSessionId").isString().isLength({ min: 10, max: 200 }).trim(),
    body("name").isString().isLength({ min: 1, max: 50 }).trim(),
    body("gender").optional().isIn(["boy", "girl", "neutral"]),
    body("language").optional().isString().trim().custom(isContentLanguage),
    body("dialect").optional().custom(isSupportedStoryLocale),
  ],
  async (req, res) => {
    let checkoutSessionId = "";
    let purchase = null;
    let releaseGeneration = null;
    try {
      if (!AI_ENABLED) {
        return res.status(503).json({
          error: "Story generation is temporarily unavailable. Please try again shortly.",
          reason: "ai_unconfigured",
        });
      }

      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        return res.status(400).json({ error: "Please provide valid child details." });
      }

      checkoutSessionId = String(req.body?.checkoutSessionId || "").trim();
      const cleanName = sanitizeInput(req.body?.name || "").slice(0, 50) || "Little Star";
      if (containsSuspiciousContent(cleanName) || isUnsafeForChildren(cleanName) || containsPromptInjection(cleanName)) {
        return res.status(400).json({ error: "Let's keep stories kind and magical ✨", unsafe: true });
      }
      releaseGeneration = acquireGenerationSlot();
      if (!releaseGeneration) return res.status(503).json({ error: "Story generation is busy. Please try again." });
      purchase = await validateAndConsumeGuestOneoff(checkoutSessionId);
      if (!purchase.ok) {
        return res.status(purchase.status || 400).json({ error: purchase.error || "Purchase validation failed." });
      }

      const cleanGender = ["boy", "girl", "neutral"].includes(req.body?.gender) ? req.body.gender : "neutral";
      const cleanDialect = normalizeContentLanguage(req.body?.language || req.body?.dialect);
      const cleanInterests =
        cleanGender === "boy"
          ? "adventure, friendship, stars, kindness"
          : cleanGender === "girl"
            ? "magic, friendship, stars, kindness"
            : "imagination, friendship, stars, kindness";

      const storyInputs = {
        name: cleanName,
        age: "5",
        interests: cleanInterests,
        length: "short",
        mode: "medium-surprise",
        storyType: "oneoff-sample",
        language: cleanDialect,
        dialect: cleanDialect,
        customIdea: "A complete magical bedtime story — warm, cinematic, and fully resolved. 800-1,000 words. No continuation hooks.",
        therapeuticSituation: "",
        seriesContext: "",
        childWish: "",
        dayBeats: "",
        dayMood: "",
        globalInspiration: undefined,
        appearance: undefined,
        personalWorld: undefined,
        gender: cleanGender,
        siblings: undefined,
        family: undefined,
        cultural_world: undefined,
        recurring_character: undefined,
        last_story_summary: undefined,
      };

      const result = await runStoryPipeline(storyInputs, {
        mode: "random",
        rawMode: "medium-surprise",
        cleanName,
        cleanDialect,
        cleanInterests,
        cleanIdea: "",
        cleanWish: "",
        cleanSeriesContext: "",
        cleanBeats: "",
        length: "medium",
        useFullPipeline: true,
        maxAttempts: 2,
      });

      return res.json({
        story: result.story,
        title: result.title || `${cleanName}'s Bedtime Story`,
        usedSeed: result.usedSeed,
        continuitySummary: result.continuitySummary,
        qualityScore: result.qualityScore,
        language: result.language,
        starterStoriesRemaining: purchase.remaining ?? null,
      });
    } catch (error) {
      logEvent(`Guest one-off generation error: ${error.message}`);
      if (purchase?.ok) {
        await refundGuestOneoffClaim(checkoutSessionId).catch((refundError) => {
          logEvent(`Guest one-off claim release failed: ${refundError.message}`);
        });
      }
      if (error?.code === "QUALITY_GATE_FAILED") {
        return res.status(503).json({
          error: "We could not create a high-quality story this time. Your purchase was restored; please try again.",
          code: "quality_gate_failed",
        });
      }
      return res.status(500).json({ error: "Something went wrong. Your purchase was restored; please try again." });
    } finally { releaseGeneration?.(); }
  }
);

// Webhook must use raw body — register BEFORE any global json middleware
app.post("/api/webhook", express.raw({ type: "application/json" }), (req, res) => {
  handleWebhook(req, res);
});

// =============================================================================
// Analytics — fire-and-forget event logging
// =============================================================================

app.options("/track", corsMiddleware);
app.post("/track", corsMiddleware, requireAiAuth, express.json({ limit: "4kb" }), (req, res) => {
  const { event, data } = req.body || {};
  if (!event || typeof event !== "string") return res.json({ ok: false });
  const safe = event.replace(/[^a-z0-9_]/gi, "").slice(0, 64);
  logEvent("client_event");
  res.json({ ok: true });
});

app.options("/generate", corsMiddleware);

// Valid raw modes for story identity — anything outside this set falls back to "adventure"
const VALID_STORY_MODES = ["sleepy", "adventure", "therapeutic", "hero", "custom", "create", "today", "random", "medium-surprise", "long-surprise", "family-magic", "keepsake"];

async function getRecentUsedSeeds(uid, db) {
  if (!uid || !db) return [];
  try {
    const snap = await db.collection("users").doc(uid).get();
    const library = snap.exists && Array.isArray(snap.data()?.library) ? snap.data().library : [];
    return library
      .slice(-15)
      .map((entry) => ({
        title: entry.title || null,
        continuitySummary: entry.continuitySummary || null,
        ...(entry.usedSeed && typeof entry.usedSeed === "object" ? entry.usedSeed : {}),
      }))
      .filter((seed) => Object.values(seed).some(Boolean));
  } catch (error) {
    logEvent(`[REPEAT] recent seed lookup failed: ${error.message}`);
    return [];
  }
}

async function runStoryPipeline(storyInputs, options = {}) {
  const deadlineAt = options.deadlineAt || Date.now() + RUNTIME_LIMITS.maxGenerationSeconds * 1000;
  const providerDeadline = deadlineAt - (RUNTIME_LIMITS.finalizationReserveSeconds || 20) * 1000;
  const costBudget = options.costBudget || createStoryBudget({ state: options.storyCostState, reserve: options.costReservation, logger: record => console.log(JSON.stringify({ ...record, jobId: options.jobId || null })) });
  // Check the complete conservative envelope before any provider/memory work;
  // writer-only affordability does not prove the complete chain affordable.
  costBudget.preflightWriter(STORY_GEMINI_MODEL);
  costBudget.preflightPipeline(STORY_GEMINI_MODEL, STORY_HELPER_MODEL);
  const remainingBudget = (cap) => { const remaining = providerDeadline - Date.now(); if (remaining <= 0) throw new Error("SERVER_TIMEOUT"); return Math.min(cap, remaining); };
  storyInputs = { ...storyInputs, language: normalizeContentLanguage(storyInputs.language || options.cleanDialect) };
  const cleanName = options.cleanName || storyInputs.name || "Little Star";
  const db = options.db || null;
  const uid = options.uid || null;
  const recentSeeds = await generateWithTimeout(() => getRecentUsedSeeds(uid, db), remainingBudget(10000));
  const storyMemory = storyInputs.storyMemory || await generateWithTimeout(() => getChildStoryMemory(uid, db, storyInputs.childId), remainingBudget(10000));
  let dreamVault = null;
  let verifiedDreamConcepts = [];
  const optionalVaultWork = async (work, fallback = null) => {
    const remaining = providerDeadline - Date.now();
    if (remaining < 250) return fallback;
    try { return await generateWithTimeout(work, Math.min(1000, remaining)); } catch { return fallback; }
  };
  if (db && uid) {
    dreamVault = createGlobalDreamVault({ db, isSafe: value => {
      const text = typeof value === "string" ? value : JSON.stringify(value);
      return isStoryOutputSafe(text) && !isUnsafeForChildren(text);
    } });
    verifiedDreamConcepts = await optionalVaultWork(() => dreamVault.read({ usedSeedIds: storyInputs.usedSeedIds || [], limit: 5 }), []);
    if (storyInputs.sharedThemeConsent === true) await optionalVaultWork(async () => {
      const profile = await db.collection("users").doc(uid).get();
      if (profile.exists && profile.data()?.shareAnonymousThemes === true) await dreamVault.recycle({
        rawDream: storyInputs.coreDream || storyInputs.customIdea || storyInputs.childWish || "",
        sharingAllowed: true, identifiers: [cleanName, uid, ...requestedStoryCompanions(storyInputs)], privateJobRef: options.jobId,
      });
    });
  }
  // Never forward client-supplied vault data: only revalidated backend reads.
  storyInputs = { ...storyInputs, verifiedDreamConcepts };
  const mode = options.rawMode || options.mode || "default";
  const storyPipeline = options.storyPipeline || storyInputs.storyPipeline || (storyInputs.everlastingStory === true ? "everlasting" : mode === "sleepy" ? "sleepy" : mode === "long-surprise" ? "magic" : "quick");
  let bestObservedScore = 0;
  let feedback = "";
  let qualityRepair = null;
  let criticRewriteUsed = false;
  let literaryPolishUsed = false;
  const diagnostics = [];

  for (let attempt = 0; attempt <= RUNTIME_LIMITS.retryLimit; attempt += 1) {
    const runtimeContext = {
      storyInputs: {
        ...storyInputs,
        mode,
        storyPipeline,
        length: options.length,
        storyMemory,
        qualityGateFeedback: feedback,
        qualityRepair,
      },
    };
    let structured;
    try {
      structured = await generateWithTimeout((signal) => generateGeminiStory({
        systemPrompt: DREAMBRAIN_SYSTEM_PROMPT,
        runtimeContext,
        recentSeeds,
        signal,
        deadlineAt, providerDeadlineAt: providerDeadline,
        costBudget,
      }), remainingBudget(85000));
    } catch (error) {
      if (!/^(MODEL_JSON_INVALID|STORY_OUTPUT_INVALID|STORY_PLAN_INVALID)$/.test(error.code || error.message)) throw error;
      feedback = "Return complete valid JSON with the locked Bible, six to ten beats and exactly five substantial finished scenes. Do not truncate or summarise.";
      diagnostics.push({ attempt: attempt + 1, code: error.code || error.message });
      logEvent(`[QUALITY_GATE] attempt=${attempt + 1} code=${error.code || error.message}`);
      continue;
    }
    let story = structured.sections.join("\n\n");
    story = formatStoryParagraphs(polishStory(finalizeStoryLocally(story, storyInputs.language, `Final story for ${cleanName}`)));
    if (!isStoryOutputSafe(story)) {
      feedback = "The draft failed the child-safety check. Rewrite it safely without substituting a local template.";
      qualityRepair = null;
      diagnostics.push({ attempt: attempt + 1, code: "CHILD_SAFETY_FAILED" });
      continue;
    }
    try { story = (await generateWithTimeout(() => applyPostProcessing({ story, childName: cleanName, mode, language: storyInputs.language, preserveContent: true }), remainingBudget(5000))).story; } catch (error) { if (error.message === "SERVER_TIMEOUT") throw error; logEvent(`[POST_PROCESS] non-fatal error: ${error.message}`); }

    // Post-processing is untrusted transformation: validate the final text,
    // not only the pre-processed draft that entered the quality gate.
    if (!isStoryOutputSafe(story) || isUnsafeForChildren(story)) {
      feedback = "The final text failed the child-safety check after post-processing. Rewrite it safely.";
      qualityRepair = null;
      diagnostics.push({ attempt: attempt + 1, code: "CHILD_SAFETY_FAILED" });
      continue;
    }
    story = formatStoryParagraphs(story);
    // Reuse safe scenes, seed and locked planning within this request only.
    // Nothing is saved or advanced in the durable ledger before acceptance.
    qualityRepair = { ...structured, sections: structured.sections, rewriteScenes: [1, 2, 3, 4, 5] };

    // Long staging and production story requests promise a complete read,
    // not a short fragment. Enforce the contractual range after every model
    // and post-processing pass so an under-length draft can never be saved.
    const finalWordCount = countContentWords(story, storyInputs.language);
    if (options.length !== "short" && (finalWordCount < 750 || finalWordCount > 1050)) {
      feedback = `The final story is ${finalWordCount} words. Rewrite it as a complete 800-1000 word story with a full emotional arc; do not summarize or pad.`;
      qualityRepair.repairKind = "length";
      qualityRepair.sectionWordCounts = structured.sections.map(section => countContentWords(section, storyInputs.language));
      diagnostics.push({ attempt: attempt + 1, wordCount: finalWordCount, code: "STORY_LENGTH_INVALID" });
      logEvent("[QUALITY_GATE] length rejected", {
        jobId: options.jobId,
        attempt: attempt + 1,
        wordCount: finalWordCount,
        rejectionCategory: "STORY_LENGTH_INVALID",
        model: STORY_GEMINI_MODEL,
      });
      continue;
    }

    const quality = isEnglishContent(storyInputs.language)
      ? scoreFinalStoryQuality(story, { ...storyInputs, storyMemory, dreamAdventure: structured.dreamAdventure, name: cleanName }, { mode, sections: structured.sections })
      : scoreLocalizedStoryQuality(story, { ...storyInputs, storyMemory, dreamAdventure: structured.dreamAdventure, name: cleanName }, { safe: isStoryOutputSafe(story) && !isUnsafeForChildren(story), sections: structured.sections });
    bestObservedScore = Math.max(bestObservedScore, quality.score);
    diagnostics.push({ attempt: attempt + 1, score: quality.score, wordCount: finalWordCount, passed: quality.passed, reasons: quality.reasons || [] });
    logEvent("[QUALITY_GATE] scored", {
      jobId: options.jobId,
      attempt: attempt + 1,
      score: quality.score,
      wordCount: finalWordCount,
      rejectionCategory: quality.passed ? "QUALITY_GATE_PASSED" : "QUALITY_GATE_FAILED",
      model: STORY_GEMINI_MODEL,
    });
    const hardEligible = isStoryOutputSafe(story)
      && !isUnsafeForChildren(story)
      && finalWordCount >= 750
      && finalWordCount <= 1050
      && quality.score >= 8
      && quality.passed === true
      && isLocalizedTitleValid(structured.title, storyInputs.language);
    if (hardEligible) {
      const critic = await generateWithTimeout((signal) => criticStory({
        story, sections: structured.sections, storyBible: structured.storyBible,
        beatSheet: structured.beatSheet, language: storyInputs.language, signal,
        deadlineAt, providerDeadlineAt: providerDeadline,
        costBudget,
        requestContext: { childName: cleanName, age: storyInputs.age, customIdea: storyInputs.customIdea, childWish: storyInputs.childWish, coreDream: storyInputs.coreDream, coreCanon: storyInputs.coreCanon || storyMemory?.coreCanon, loreAnchor: structured.dreamAdventure?.lore, dreamAdventure: structured.dreamAdventure, cohesion: structured.dreamAdventure?.cohesion, doorwayDiscovery: structured.doorwayDiscovery, safetyPreferences: storyInputs.safetyPreferences, currentWorld: structured.usedSeed?.setting || storyInputs.currentWorld, chapterNumber: storyInputs.chapterNumber, previousDoorway: storyInputs.heroState?.activeCliffhanger || storyMemory?.heroState?.activeCliffhanger, everlastingStory: storyInputs.everlastingStory === true, mode, familyMagic: storyInputs.familyMagic, recurring_character: storyInputs.recurring_character, requestedCompanions: requestedStoryCompanions({ ...storyInputs, storyMemory }), dyslexiaMode: storyInputs.dyslexiaMode === true, neurodivergentMode: storyInputs.neurodivergentMode === true },
      }), remainingBudget(45000));
      diagnostics[diagnostics.length - 1].critic = critic;
      logEvent("[QUALITY_CRITIC] scored", {
        jobId: options.jobId,
        attempt: attempt + 1,
        score: critic.weakestScore,
        rejectionCategory: critic.passed ? "QUALITY_CRITIC_PASSED" : "QUALITY_CRITIC_FAILED",
        model: STORY_HELPER_MODEL,
      });
      if (critic.passed) {
        if (!Number.isFinite(critic.overallScore)) throw Object.assign(new Error("QUALITY_GATE_FAILED"), { code: "QUALITY_GATE_FAILED" });
        if (!literaryPolishUsed && critic.overallScore >= 8 && critic.overallScore < 9) {
          literaryPolishUsed = true;
          qualityRepair.repairKind = "polish";
          qualityRepair.rewriteScenes = critic.weakestScenes.length ? critic.weakestScenes : [4, 5];
          feedback = `One literary polish only. Initial critic average ${critic.overallScore}/10. Improve warmth, rhythm, sensory precision and read-aloud flow in the selected scenes. Preserve exact canon, one primary world, the causal journey, introduced speakers, earned victory, next-night hook, accessibility, scene length and the gradual sleepy ending. Never replace travel or heroic action with static household-object puzzles. Specific critique: ${critic.specificCritique}`;
          continue; // Full local safety/length/locale/quality AND critic recheck.
        }
        if (dreamVault && structured.dreamAdventure?.recycledConcept) await optionalVaultWork(() => dreamVault.recordReuse([structured.dreamAdventure.recycledConcept], options.jobId));
        return { story, title: structured.title || `${cleanName}'s Bedtime Story`, storyBible: structured.storyBible, beatSheet: structured.beatSheet, usedSeed: structured.usedSeed, continuitySummary: structured.continuitySummary, doorwayDiscovery: structured.doorwayDiscovery, heroState: structured.heroState, storyPolicyVersion: DREAMBRAIN_POLICY_VERSION, dreamAdventure: structured.dreamAdventure || null, qualityScore: quality.score, criticScores: critic, literaryPolishUsed, tokenCost: costBudget.snapshot(), language: storyInputs.language };
      }
      if (criticRewriteUsed) break;
      criticRewriteUsed = true;
      qualityRepair.rewriteScenes = critic.weakestScenes.length ? critic.weakestScenes : [1, 2, 3, 4, 5];
      qualityRepair.repairKind = "critic";
      feedback = buildTargetedRewriteFeedback(critic);
      continue;
    }
    qualityRepair.repairKind = "narrative";
    feedback = [...(quality.reasons || []), ...(!isLocalizedTitleValid(structured.title, storyInputs.language) ? ["The title must be in the requested language."] : [])].join("; ");
  }

  // Fail closed after all retries. The surrounding job handler refunds the
  // consumed story credit, so a child never receives a draft below the promise.
  logEvent(`[QUALITY_GATE_FAILED] bestScore=${bestObservedScore}/10 child=${cleanName} diagnostics=${JSON.stringify(diagnostics).slice(0, 2400)}`);
  throw Object.assign(new Error("QUALITY_GATE_FAILED"), { code: "QUALITY_GATE_FAILED", bestScore: bestObservedScore, diagnostics });
}
// =============================================================================
// Job polling endpoint — client calls this after phone wakes to collect result
// =============================================================================

app.options("/api/job/:jobId", corsMiddleware);
app.get("/api/job/:jobId", corsMiddleware, requireAppCheck, requireAiAuth, async (req, res) => {
  const { jobId } = req.params;
  try { assertDocumentId(jobId, "job"); } catch { return res.status(400).json({ status: "invalid" }); }
  // requestingUid is null in pure-anon dev (REQUIRE_AUTH_FOR_AI_ROUTES=false).
  // loadJob enforces uid match when both are present, so a real user can
  // never read another user's job — they get { status: "forbidden" }.
  const requestingUid = req.authUser?.uid || null;
  const job = await loadJob(jobId, requestingUid);
  if (job.status === "forbidden") return res.status(403).json({ status: "forbidden" });
  res.json(job);
});

// =============================
// SERVER START (PRODUCTION SAFE + AUTO PORT)
// =============================

// Pre-flight: refuse to boot in production without the things that would
// silently break the product — Gemini key, Firebase Admin credentials,
// allowed origins, and (if Stripe is wired) the webhook secret. Each of
// these has a "looks fine, fails for users" mode that's worse than crashing.
function preflightCheck() {
  const isProd = process.env.NODE_ENV === "production";
  const fatal = [];
  const warn = [];

  // Vertex ADC project — required everywhere; in dev we warn instead of exit so the
  // rest of the app still boots for UI work.
  if (!AI_ENABLED) {
    const reason = "GOOGLE_CLOUD_PROJECT or GCP_PROJECT_ID is missing from the environment";
    (isProd ? fatal : warn).push(`AI: ${reason}`);
  }

  // Cloud Run supplies ADC through its attached runtime service account.
  if (isProd && !FIREBASE_PROJECT_ID) fatal.push("Firebase Admin: FIREBASE_PROJECT_ID is required");

  // CORS — production must restrict origins. Wide-open CORS lets any site
  // spend a victim's configured AI budget using a stored Firebase token.
  if (isProd && ALLOWED_ORIGINS.length === 0) {
    fatal.push("CORS: ALLOWED_ORIGINS is empty — production must list explicit HTTPS origins");
  }

  // Stripe webhook — if Stripe secret is set we MUST also have the webhook
  // signing secret, otherwise anyone can POST a forged checkout.session.completed
  // and grant themselves credits.
  if ((process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET) && !process.env.STRIPE_WEBHOOK_SECRET) {
    (isProd ? fatal : warn).push("Stripe: STRIPE_WEBHOOK_SECRET is required when STRIPE_SECRET_KEY is set");
  } else if (!(process.env.STRIPE_SECRET_KEY || process.env.STRIPE_SECRET)) {
    warn.push("Stripe: STRIPE_SECRET_KEY not set — payments disabled");
  }

  // Auth — production must require authenticated requests on AI routes.
  if (isProd && !REQUIRE_AUTH_FOR_AI_ROUTES) {
    fatal.push("Auth: REQUIRE_AUTH_FOR_AI_ROUTES is false in production — every request would be treated as anonymous dev");
  }

  // App Check is mandatory in production. Staging may explicitly soft-enforce
  // it for sideloaded QA APKs, while remaining isolated from production.
  if (isProd && SERVICE_ROLE !== "staging" && !REQUIRE_APP_CHECK) fatal.push("App Check must remain enabled");

  if (isProd && !isStoryQueueEnabled()) warn.push("Story queue disabled: bounded synchronous fallback; crash/refund recovery has no independent min=0 trigger");
  if (isProd && isStoryQueueEnabled() && (!(process.env.STORY_WORKER_URL || process.env.STAGING_WORKER_URL) || !(process.env.STORY_WORKER_SERVICE_ACCOUNT || process.env.STAGING_WORKER_SERVICE_ACCOUNT))) fatal.push("Story queue routing is unconfigured");
  if (warn.length) {
    for (const w of warn) console.warn(`⚠️  ${w}`);
  }
  if (fatal.length) {
    for (const f of fatal) console.error(`❌ FATAL: ${f}`);
    console.error(`\nRefusing to start. Fix the items above and redeploy.\n`);
    process.exit(1);
  }

  if (AI_ENABLED) {
    console.log(`✅ AI configured (Vertex ADC, project=${process.env.GOOGLE_CLOUD_PROJECT || process.env.GCP_PROJECT_ID}, pipeline=${USE_FULL_AI_PIPELINE ? "full" : "lean"})`);
  }
  console.log(`✅ CORS origins: ${ALLOWED_ORIGINS.length ? ALLOWED_ORIGINS.join(", ") : "(open — dev only)"}`);
}

preflightCheck();

// No boot-time database work, sweeper intervals, or self-pings. Independent
// recovery executes only in awaited, OIDC-authenticated Scheduler requests.

// Preload validation resources only; legacy framework prompts never drive prose.
frameworkLoader.preload();
logEvent("[FRAMEWORK] Dreambrain high-adventure policy active");

// ============================================
// LOCKED PORT — Saint Angels Stories Production Standard
// Never increments, never falls back.
// ============================================

const PORT = process.env.PORT || 3001;

const server = app.listen(PORT, () => {
  console.log(`
========================================
Saint Angels Stories Server Running
========================================

PORT: ${PORT}

LOCAL:
http://localhost:${PORT}

========================================
`);

  // No self-pings: min0 services may scale to zero. Recovery is an explicitly
  // provisioned authenticated scheduler request, never a resident timer.
});

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`❌ Port ${PORT} is already in use. Kill the other process and retry.`);
  } else if (error.code === "EACCES") {
    console.error(`❌ Port ${PORT} requires elevated privileges.`);
  } else {
    console.error("❌ Server error:", error.message);
  }
  process.exit(1);
});
