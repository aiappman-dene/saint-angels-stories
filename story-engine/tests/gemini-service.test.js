import assert from "node:assert/strict";
import { STORY_CATALYSTS, STORY_SEED_DIMENSIONS, createStorySeed, normalizeStoryResult } from "../../services/ai-service.js";

assert.ok(STORY_CATALYSTS.length >= 25, "The catalyst pool must contain at least 25 entries");
const seed = createStorySeed([]);
for (const dimension of ["setting", "mechanic", "sensoryDetail", "problem", "sidekick", "resolution", "plotFingerprint"]) {
  assert.equal(typeof seed[dimension], "string", `${dimension} must be present in generated seeds`);
}
const excluded = createStorySeed([seed], () => 0.01);
assert.notEqual(excluded.plotFingerprint, seed.plotFingerprint, "recent fingerprints must be excluded");
assert.ok(Object.values(STORY_SEED_DIMENSIONS).every((values) => values.length >= 8), "seed dimensions need meaningful variety");
assert.throws(() => normalizeStoryResult({ sections: ["too short"] }, { name: "Mia", language: "en-US" }), /STORY_OUTPUT_INVALID/);
console.log("[Test] Gemini fail-closed structured output tests passed.");
