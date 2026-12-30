import assert from "node:assert/strict";
import { STORY_CATALYSTS, STORY_SEED_DIMENSIONS, createStorySeed, normalizeStoryResult } from "../../services/ai-service.js";

assert.equal(STORY_CATALYSTS.length, 0, "legacy catalyst pool must remain empty");
const seed = createStorySeed([]);
for (const dimension of ["setting", "mechanic", "sensoryDetail", "problem", "sidekick", "resolution", "plotFingerprint"]) {
  assert.equal(typeof seed[dimension], "string", `${dimension} must be present in generated seeds`);
}
const excluded = createStorySeed([seed], () => 0.01);
assert.notEqual(excluded.plotFingerprint, seed.plotFingerprint, "recent fingerprints must be excluded");
assert.deepEqual(STORY_SEED_DIMENSIONS, { settings: [], mechanics: [], sensoryDetails: [], problems: [], sidekicks: [], resolutions: [] });
assert.throws(() => normalizeStoryResult({ sections: ["too short"] }, { name: "Mia", language: "en-US" }), /STORY_OUTPUT_INVALID/);
console.log("[Test] Gemini fail-closed structured output tests passed.");
