import assert from "node:assert/strict";
import test from "node:test";
import { assessNarrativeQuality } from "../../services/story-narrative-quality.js";

test("rejects repetitive, generic prose like the reported story", () => {
  const weak = `Once upon a time, an excited little boy named Dimitrie was in a quiet island cove. The bay was calm and quiet, with soft moonlight on the water. Everything felt warm and safe. Dimitrie's sister Sophia was nearby. A calm gleam showed a calm pirate mission. A small sea turtle waited on the quiet path. Dimitrie set out to return a lost shell. He crossed the quiet shore with calm courage. A soft compass appeared beside the quiet water. Dimitrie smiled softly. They returned the shell and went home. The quiet room stayed calm and sleep came softly.`;
  const report = assessNarrativeQuality(weak, { childName: "Dimitrie", interests: ["pirates"] });
  assert.equal(report.passed, false);
  assert.ok(report.defects.some((defect) => defect.includes("repetitive")));
  assert.ok(report.defects.some((defect) => defect.includes("compressed") || defect.includes("generic")));
});

test("accepts a developed child-led plot with a concrete resolution", () => {
  const strong = [
    `Dimitrie noticed that the pirate ship's brass compass pointed toward the wrong star. Sophia asked what had changed, and he compared the needle with the tide marks. Beneath the deck, they found a map with one corner folded into a tiny boat.`,
    `The map showed that the turtle's lost shell had been carried toward the floating lighthouse. Dimitrie chose the safest route through the lantern garden instead of taking the fastest tunnel. At the lighthouse, he discovered three bells with different tones and tested each one carefully.`,
    `The middle bell answered with the same rhythm as the compass. He and Sophia followed that rhythm to a nest beside the water. The turtle recognised its shell, but the shell was holding the lighthouse key. Dimitrie returned it gently.`,
    `Dimitrie used the key to open the keeper's door. Inside, he found a note asking future visitors to leave the harbour kinder than they found it. He chose to repair the broken railing before going home. Sophia tied a bright ribbon to the new post so sailors could see it.`,
    `The turtle carried the compass back to the pirate ship, where its needle settled on the right star. Dimitrie kept one small map corner as a reminder of his choice. At home, he told the adventure slowly, and sleep arrived with the lighthouse still shining in his dream.`,
  ].join("\n\n");
  const report = assessNarrativeQuality(strong, { childName: "Dimitrie", interests: ["pirates"] });
  assert.equal(report.passed, true, report.defects.join("; "));
  assert.ok(report.namedActionSentences >= 2);
});

test("does not force a listed interest into every story", () => {
  const freshSubject = [
    "Dimitrie measured the rainwater collecting beside the greenhouse door and noticed that it was flowing backwards. A lost label had slipped into the drain, and the gardener needed it before morning. Dimitrie marked the water level and examined the stones carefully.",
    "He chose to follow the tiny stream beneath the stepping stones, where a folded bridge plan had become stuck. The first route produced a muddy clue but no answer. Dimitrie asked which leaves had moved, then followed their direction instead of guessing.",
    "The path led to a locked gate, but Dimitrie examined the hinges and changed his strategy. He discovered that the missing label had caught on a wheel. Because the water rose quickly, he moved the plan onto a dry bench and tried again.",
    "Dimitrie used the loose watering-can handle to lift the latch without damaging the gate. He returned the label to the gardener, then solved the backwards stream by clearing one small stone. The water flowed forward, and the greenhouse path opened safely again.",
    "The gardener thanked Dimitrie for noticing the first detail instead of rushing. He washed his hands, told the story at bedtime, and remembered how each careful choice changed the next step. The rain softened against the window, and sleep arrived with the greenhouse safe.",
  ].join("\n\n");
  const report = assessNarrativeQuality(freshSubject, { childName: "Dimitrie", interests: ["dinosaurs"] });
  assert.equal(report.passed, true, report.defects.join("; "));
  assert.equal(report.interestUsed, false);
});

test("rejects short or repeated standard-story drafts", () => {
  const repeated = Array.from({ length: 24 }, (_, index) => `Dimitrie chose a new careful step beside the moonlit harbour and checked clue ${index + 1}.`).join(" ");
  const report = assessNarrativeQuality(repeated, {
    childName: "Dimitrie",
    interests: ["pirates"],
    requireStandardLength: true,
  });
  assert.equal(report.passed, false);
  assert.ok(report.defects.some((defect) => defect.includes("at least 1200 words")));
  assert.ok(report.defects.some((defect) => defect.includes("repeated") || defect.includes("problem")));
});

test("rejects a long atmospheric draft with no real plot turns or consequences", () => {
  const shallow = Array.from({ length: 18 }, () =>
    "Dimitrie walked beside the moonlit shore while the quiet water shimmered softly and the gentle night felt warm and peaceful."
  ).join("\n\n");
  const report = assessNarrativeQuality(shallow, {
    childName: "Dimitrie",
    interests: ["pirates"],
    requireStandardLength: true,
  });
  assert.equal(report.passed, false);
  assert.ok(report.defects.some((defect) => defect.includes("repetition") || defect.includes("turns") || defect.includes("consequences")));
});

test("rejects the former automatic parrot sidekick unless explicitly requested", () => {
  const report = assessNarrativeQuality(
    "Dimitrie chose a route across the harbour and solved the missing-map problem. The parrot watched from the pier while Dimitrie checked the compass, changed direction, and returned the map. The choice helped the harbour settle, and Dimitrie went home feeling proud.",
    { childName: "Dimitrie", interests: ["pirates"], requestedCompanions: [] }
  );
  assert.equal(report.passed, false);
  assert.ok(report.defects.some((defect) => defect.includes("unrequested companion")));
});
