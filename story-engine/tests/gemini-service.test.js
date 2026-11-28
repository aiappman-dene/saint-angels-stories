import assert from "node:assert/strict";
import { STORY_CATALYSTS, createLocalFallback, normalizeStoryResult } from "../../services/ai-service.js";

assert.ok(STORY_CATALYSTS.length >= 25, "The catalyst pool must contain at least 25 entries");
const fallback = createLocalFallback({ name: "Mia", age: "6", catalyst: STORY_CATALYSTS[0] });
assert.equal(fallback.sections.length, 5);
assert.equal(typeof fallback.title, "string");
assert.equal(typeof fallback.continuitySummary, "string");
assert.deepEqual(Object.keys(fallback.usedSeed).sort(), ["hook", "setting", "sidekick"]);
const normalized = normalizeStoryResult(fallback, { name: "Mia", catalyst: STORY_CATALYSTS[0] });
assert.equal(normalized.sections.length, 5);
console.log("[Test] Gemini structured fallback tests passed.");
