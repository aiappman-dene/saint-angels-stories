import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { scoreLocalizedStoryQuality } from "../../services/localized-story-quality.js";

const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");

const localizedStory = Array.from({ length: 5 }, (_, i) => `Sofia notó una luz suave en la noche y eligió ayudar con calma. El sueño llegó tranquilo mientras todo quedaba seguro. ${"palabra ".repeat(45)}Sección ${i + 1}.`).join("\n\n");

test("localized standard stories use the current 750-1050 word contract", () => {
  const result = scoreLocalizedStoryQuality(localizedStory, { language: "es", length: "medium", name: "Sofia" });
  assert.equal(result.passed, false);
  assert.ok(result.reasons.some(reason => /750-1050 word story, targeting 850-950 locale-aware words/.test(reason)));
});

test("generation idempotency is queue-independent and request-bound", () => {
  assert.match(server, /normalizeIdempotencyKey\(req\.body\?\.idempotencyKey\)/);
  assert.doesNotMatch(server, /if \(isStoryQueueEnabled\(\)\) \{[\s\S]{0,300}normalizeIdempotencyKey\(req\.body\?\.idempotencyKey\)/);
  assert.match(server, /IDEMPOTENCY_KEY_REQUEST_MISMATCH/);
  assert.match(server, /requestFingerprint/);
});

test("Everlasting persistence is transactional, monotonic, and keeps pending child identity", () => {
  assert.match(server, /pendingChapter: \{ jobId, childId/);
  assert.match(server, /return db\.runTransaction\(async \(tx\) =>/);
  assert.match(server, /chapter\.jobId === result\.jobId/);
  assert.match(server, /chapterCount: Math\.max/);
  assert.match(server, /pendingChapter: null/);
});

test("global inspiration is included in safety and prompt-injection checks", () => {
  assert.match(server, /cleanLastStorySummary,[\s\S]{0,180}\.\.\.cleanGlobalInspiration/);
  assert.match(server, /cleanGlobalInspiration\.some\(containsSuspiciousContent\)/);
});

test("quality and safety hardening is fail-closed across fallback and nested prompt inputs", () => {
  assert.match(server, /function flattenPromptText/);
  assert.match(server, /nestedPromptText\.some/);
  assert.match(server, /fallback rejected closed/);
  assert.doesNotMatch(server, /return res\.json\(\{ story: req\.body\?\.story/);
  const aiService = fs.readFileSync(new URL("../../services/ai-service.js", import.meta.url), "utf8");
  assert.doesNotMatch(aiService, /local\s+story\s+fallback|safe local fallback|family stories may use 600[–-]1,000 words/);
  assert.match(aiService, /total target 850[–-]950; accepted range 750[–-]1050 using the same locale-aware word count/);
  assert.match(aiService, /170[–-]190 \$\{storyLengthUnit\(inputs.language\)\}/);
  assert.doesNotMatch(aiService, /850[–-]950 space-delimited words/);
  assert.match(server, /const bounds = \{ min: 750, max: 1050 \}/);
});

test("generation timeout uses abortable operation rather than uncancelled Promise.race", () => {
  assert.match(server, /new AbortController\(\)/);
  assert.match(server, /controller\.abort/);
  assert.doesNotMatch(server, /Promise\.race\(\[promise, timeoutPromise\]\)/);
  assert.match(server, /generateWithTimeout\(\(signal\).*signal/s);
});
