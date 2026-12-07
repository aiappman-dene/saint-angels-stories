import assert from "node:assert/strict";
import { STORY_CATALYSTS, STORY_SEED_DIMENSIONS, createLocalFallback, createStorySeed, normalizeStoryResult } from "../../services/ai-service.js";

assert.ok(STORY_CATALYSTS.length >= 25, "The catalyst pool must contain at least 25 entries");
const seed = createStorySeed([]);
for (const dimension of ["setting", "mechanic", "sensoryDetail", "problem", "sidekick", "resolution", "plotFingerprint"]) {
  assert.equal(typeof seed[dimension], "string", `${dimension} must be present in generated seeds`);
}
const excluded = createStorySeed([seed], () => 0.01);
assert.notEqual(excluded.plotFingerprint, seed.plotFingerprint, "recent fingerprints must be excluded");
assert.ok(Object.values(STORY_SEED_DIMENSIONS).every((values) => values.length >= 8), "seed dimensions need meaningful variety");
const fallback = createLocalFallback({ name: "Mia", age: "6", catalyst: STORY_CATALYSTS[0] });
assert.equal(fallback.sections.length, 5);
assert.equal(typeof fallback.title, "string");
assert.equal(typeof fallback.continuitySummary, "string");
assert.ok(fallback.usedSeed.plotFingerprint, "fallback should retain its originality fingerprint");
const normalized = normalizeStoryResult(fallback, { name: "Mia", catalyst: STORY_CATALYSTS[0] });
assert.equal(normalized.sections.length, 5);
assert.ok(normalized.usedSeed.mechanic, "normalized story should retain multidimensional seed metadata");
console.log("[Test] Gemini structured fallback tests passed.");
