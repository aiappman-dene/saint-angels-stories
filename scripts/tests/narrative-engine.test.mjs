import assert from "node:assert/strict";
import test from "node:test";
import {
  createContinuationState,
  createNarrativeBlueprint,
  formatNarrativeBlueprint,
  validateNarrativeBlueprint,
} from "../../services/narrative-engine.js";

test("creates a five-beat child-led narrative blueprint", () => {
  const blueprint = createNarrativeBlueprint({
    childName: "Dimitrie",
    interests: ["pirates", "maps"],
    seed: { setting: "a harbour", mechanic: "maps reveal safe paths", problem: "a message is missing", resolution: "careful observation" },
    everlastingStory: true,
  });
  assert.equal(blueprint.beats.length, 5);
  assert.equal(blueprint.beats[2].id, "midpoint-turn");
  assert.match(blueprint.interestInstruction, /pirates/);
  assert.match(formatNarrativeBlueprint(blueprint), /doorway discovery/);
});

test("rejects a narrative graph that compresses scenes or removes the child", () => {
  const report = validateNarrativeBlueprint(["A short scene."], { childName: "Dimitrie", requireStandardLength: true });
  assert.equal(report.passed, false);
  assert.ok(report.defects.some((defect) => defect.includes("exactly 5")));
});

test("accepts five developed beats with the selected child as protagonist", () => {
  const sections = Array.from({ length: 5 }, (_, index) =>
    `Dimitrie noticed the map clue and chose a careful route through the harbour in beat ${index + 1}. `
    + "He tested the idea, learned from the result, and changed the next decision with patient attention. "
    + "The consequence gave him a clearer purpose before the following scene began."
  );
  const report = validateNarrativeBlueprint(sections, { childName: "Dimitrie", requireStandardLength: true });
  assert.equal(report.passed, true, report.defects.join("; "));
});

test("builds bounded continuation state without inventing companions", () => {
  const state = createContinuationState({
    previousState: { chapter: 2, recurringCharacters: [], recentFingerprints: ["old"] },
    story: {
      usedSeed: { setting: "a cloud railway", problem: "a missing timetable", plotFingerprint: "new" },
      doorwayDiscovery: "A gold button waited beneath the next map.",
      continuitySummary: "The child repaired the timetable by comparing cloud shadows.",
    },
    inputs: { interests: ["trains"] },
  });
  assert.equal(state.chapter, 3);
  assert.deepEqual(state.recurringCharacters, []);
  assert.equal(state.recentFingerprints.at(-1), "new");
  assert.match(state.gentleCuriosity, /gold button/);
  assert.ok(state.discoveries.length <= 12);
});
