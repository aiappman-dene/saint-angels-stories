import assert from "node:assert/strict";
import test from "node:test";
import { assessNarrativeQuality, measureChildAgency } from "../../services/story-narrative-quality.js";

const problemDefect = "the story lacks a clear problem and satisfying resolution";
const hasDefect = (report, fragment) => report.defects.some((defect) => defect.includes(fragment));

// Unique, deliberately plain test prose: this is a deterministic fixture, not
// an AI-generated draft. Five actual scenes can each contain short mobile
// paragraphs and dialogue without those paragraphs becoming scene metadata.
function developedStory({ wordCount = 850, dialogue = "'The latch is blocked,' Dimitrie said.", extra = "" } = {}) {
  const sections = [
    `Dimitrie measured the brass wheel beside the harbour door. ${dialogue} He compared two marks on the bridge plan. The wooden latch was blocked beneath a bent strip of copper. A rope lay across the garden path, but the map showed another route.`,
    "Dimitrie adjusted the strip instead of pushing harder. He tested the latch with a small key. The bridge remained blocked until the lower wheel could turn. Because the rope reached the door, Dimitrie chose to pull it towards the window. The measured distance suggested a safer angle.",
    "Dimitrie examined the folded map near the garden gate. He traced the route around the tower and found a second wheel. The damaged strip needed support before it could move. He carried a wooden brace across the bridge. That allowed the metal to rest without bending further.",
    "Dimitrie loosened the wheel with the fitted brace. He mended the cracked strip and tested the door once more. The cleared latch clicked into place, so the bridge opened safely. He returned the key to its hook after checking the rope. The repaired wheel now turned without catching.",
    `Dimitrie marked the route on the map before going home. He compared the final marks with the first measurements. The garden window reflected the harbour light. His choices had restored the bridge for morning. At bedtime he remembered the small brace that changed the whole adventure. ${extra}`,
  ];
  const current = sections.join(" ").trim().split(/\s+/).length;
  assert.ok(wordCount >= current, "fixture target must fit its plot");
  const remaining = wordCount - current;
  for (let index = 0; index < remaining; index += 1) {
    sections[index % 5] += ` detail${index}`;
  }
  return { sections, text: sections.join("\n\n") };
}

function standardReport(fixture, options = {}) {
  return assessNarrativeQuality(fixture.text, {
    childName: "Dimitrie",
    interests: ["pirates"],
    requireStandardLength: true,
    sections: fixture.sections,
    ...options,
  });
}

test("reusable agency helper returns the exact sentence-count contract used by assess", () => {
  const prose = "Dimitrie measured the bridge. He adjusted the wheel and tested the latch. He repaired the key.";
  assert.deepEqual(measureChildAgency(prose, "Dimitrie"), { count: 3, namedActionSentences: 3 });
  assert.equal(assessNarrativeQuality(prose, { childName: "Dimitrie" }).namedActionSentences, 3);
  assert.deepEqual(measureChildAgency(prose, ""), { count: 0, namedActionSentences: 0 });
  assert.deepEqual(measureChildAgency(null, "Dimitrie"), { count: 0, namedActionSentences: 0 });
});

test("recognises named and unambiguous He/She concrete actions, including modifiers", () => {
  assert.deepEqual(measureChildAgency(
    "Dimitrie carefully measured the wheel. He compared the marks. He then adjusted the hinge. He tested the latch. He repaired the strip. He loosened the bolt. He mended the brace.",
    "Dimitrie",
  ), { count: 7, namedActionSentences: 7 });
  assert.equal(measureChildAgency("Mara examined the map. She measured the bridge. She repaired the wheel.", "Mara").count, 3);
  assert.equal(measureChildAgency("Dimitrie noticed the latch and he measured the gap. He tested it.", "Dimitrie").count, 2);
  assert.equal(measureChildAgency("Élodie measured the key. She tested the door.", "Élodie").count, 2);
  assert.equal(measureChildAgency("Ann-Marie measured the key. She tested the door.", "Ann-Marie").count, 2);
});

test("does not credit verbs belonging to another character or a possessive/object child mention", () => {
  const examples = [
    "Dimitrie watched while Nia opened the door.",
    "Nia repaired the bridge while Dimitrie watched.",
    "Dimitrie's sister opened the door. Dimitrie’s friend repaired the wheel.",
    "Nia gave Dimitrie the key and opened the door.",
    "Dimitrie smiled as the gardener repaired the bridge.",
    "Dimitrie watched Nia, who compared the map and measured the bridge.",
    "Dimitrie could not help while Nia repaired the bridge.",
    "Dimitrie did not open the door; Nia repaired it.",
    "Dimitrie was carried by Nia. He was helped by the gardener.",
  ];
  for (const prose of examples) assert.equal(measureChildAgency(prose, "Dimitrie").count, 0, prose);
  assert.equal(measureChildAgency("Annabelle measured the key. Marianne tested the wheel.", "Ann").count, 0);
});

test("pronouns require a child antecedent and lose credit when another actor makes them ambiguous", () => {
  const examples = [
    ["He measured the wheel. She repaired the latch.", 0],
    ["Dimitrie measured the wheel. Nia opened the door. He repaired the latch.", 1],
    ["Dimitrie measured the wheel. The gardener opened the door. He repaired the latch.", 1],
    ["Dimitrie measured the wheel beside Nia. He repaired the latch.", 1],
    ["Dimitrie measured the wheel beside the gardener. He repaired the latch.", 1],
    ["Dimitrie measured the wheel and Nia watched. She repaired the latch.", 1],
    ["Dimitrie measured the wheel. He tested it. She repaired the latch.", 2],
    ["Dimitrie measured the wheel. He smiled. She repaired the latch.", 1],
    ["Dimitrie measured the wheel. Nia opened the door. Dimitrie repaired the latch. He tested it.", 3],
    ["Dimitrie watched while Nia opened the door. He repaired the latch.", 0],
  ];
  for (const [prose, expected] of examples) assert.equal(measureChildAgency(prose, "Dimitrie").count, expected, prose);
});

test("quoted proposed actions do not count as actions actually performed by the child", () => {
  for (const dialogue of ["'Dimitrie repaired the door.'", "‘Dimitrie repaired the door.’", '"Dimitrie repaired the door."', "“Dimitrie repaired the door.”"]) {
    assert.equal(measureChildAgency(`${dialogue} Nia said. Dimitrie watched.`, "Dimitrie").count, 0);
  }
  assert.equal(measureChildAgency("'I can try,' Dimitrie said. Dimitrie measured the hinge. He tested it.", "Dimitrie").count, 2);
});

test("paired British straight/curly single and double quoted speech satisfy dialogue", () => {
  const dialogue = [
    "'The latch is blocked,' Dimitrie said.",
    "‘The latch is blocked,’ Dimitrie said.",
    '"The latch is blocked," Dimitrie said.',
    "“The latch is blocked,” Dimitrie said.",
    "«The latch is blocked,» Dimitrie said.",
    "'I can't move the latch yet,' Dimitrie said.",
    "‘I can’t move the latch yet,’ Dimitrie said.",
    "Dimitrie: The latch is blocked.",
  ];
  for (const speech of dialogue) {
    const report = standardReport(developedStory({ dialogue: speech }));
    assert.equal(hasDefect(report, "spoken character dialogue"), false, speech);
    assert.equal(report.passed, true, report.defects.join("; "));
  }
});

test("contractions, possessives, and unmatched quotation marks are not dialogue", () => {
  const nonDialogue = [
    "Dimitrie couldn't move the gardener's latch, and he didn't rush.",
    "Dimitrie couldn’t move the gardener’s latch, and he didn’t rush.",
    "The pirates' map lay beside Dimitrie's key.",
    "The pirates’ map lay beside Dimitrie’s key.",
    "'The latch is blocked, Dimitrie said.",
    "‘The latch is blocked, Dimitrie said.",
    "“The latch is blocked, Dimitrie said.",
  ];
  for (const prose of nonDialogue) {
    const report = standardReport(developedStory({ dialogue: prose }));
    assert.equal(hasDefect(report, "spoken character dialogue"), true, prose);
    assert.equal(report.passed, false);
  }
});

test("mobile short dialogue paragraphs are not mistaken for actual story sections", () => {
  const fixture = developedStory();
  fixture.text = fixture.text.replace(/\. /g, ".\n\n");
  assert.ok(fixture.text.split(/\n\s*\n/).some((paragraph) => paragraph.split(/\s+/).length < 35));
  const supplied = standardReport(fixture);
  const withoutMetadata = standardReport(fixture, { sections: undefined });
  for (const report of [supplied, withoutMetadata]) {
    assert.equal(hasDefect(report, "section"), false);
    assert.equal(report.passed, true, report.defects.join("; "));
  }
  const singleParagraph = standardReport({ ...fixture, text: fixture.sections.join(" ") }, { sections: undefined });
  assert.equal(singleParagraph.passed, true, singleParagraph.defects.join("; "));
});

test("provided scene metadata requires exactly five string sections of at least 35 words", () => {
  const fixture = developedStory();
  const invalid = [null, {}, "not an array", [], fixture.sections.slice(0, 4), [...fixture.sections, fixture.sections[0]],
    ["short", ...fixture.sections.slice(1)], [35, ...fixture.sections.slice(1)], ["", ...fixture.sections.slice(1)], new Array(5)];
  for (const sections of invalid) {
    const report = standardReport(fixture, { sections });
    assert.equal(hasDefect(report, "five substantial sections"), true);
    assert.equal(report.passed, false);
  }
  const words = (count) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");
  assert.equal(hasDefect(standardReport(fixture, { sections: [words(34), ...fixture.sections.slice(1)] }), "five substantial sections"), true);
  assert.equal(hasDefect(standardReport(fixture, { sections: [words(35), ...fixture.sections.slice(1)] }), "five substantial sections"), false);
});

test("requestedCompanions alone permits explicit canonical companions; interests do not", () => {
  for (const companion of ["parrot", "sleepy otter", "robin", "tortoise", "badger", "fox cub", "patient heron", "mouse librarian", "moth-sized robot", "friendly seal", "squirrel"]) {
    const fixture = developedStory({ extra: `The ${companion} watched from the harbour.` });
    const denied = standardReport(fixture, { interests: [companion], requestedCompanions: [] });
    assert.equal(hasDefect(denied, "unrequested companion"), true, companion);
    assert.equal(denied.passed, false, companion);
    const allowed = standardReport(fixture, { requestedCompanions: [companion], interests: [] });
    assert.equal(hasDefect(allowed, "unrequested companion"), false, companion);
    assert.equal(allowed.passed, true, allowed.defects.join("; "));
  }
  const fixture = developedStory({ extra: "The patient heron waited near the window." });
  assert.equal(hasDefect(standardReport(fixture, { requestedCompanions: ["a patient heron"] }), "unrequested companion"), false);
  assert.equal(hasDefect(standardReport(fixture, { requestedCompanions: ["heron"] }), "unrequested companion"), false);
  assert.equal(hasDefect(standardReport(developedStory({ extra: "A parrot watched." }), { requestedCompanions: ["carrot"] }), "unrequested companion"), true);
});

test("companion detection uses whole-word boundaries rather than substrings", () => {
  const report = standardReport(developedStory({ extra: "The carved robinsong pattern decorated the margin beside a badgerlike mark." }));
  assert.equal(hasDefect(report, "unrequested companion"), false);
});

test("plot signal boundaries accept blocked/broken/refused and cleared/loosened/mended", () => {
  for (const [problem, resolution] of [["blocked", "cleared"], ["broken", "mended"], ["refused", "loosened"], ["jammed", "repaired"], ["stuck", "freed"], ["locked", "unlocked"]]) {
    const report = assessNarrativeQuality(`The latch was ${problem}. Dimitrie ${resolution} the mechanism.`, { childName: "Dimitrie" });
    assert.equal(hasDefect(report, problemDefect), false, `${problem}/${resolution}`);
  }
  assert.equal(hasDefect(assessNarrativeQuality("Dimitrie couldn’t move the wheel. He loosened it."), problemDefect), false);
});

test("plot still requires both an actual problem and an affirmative resolution", () => {
  const noPlot = [
    "The latch was blocked. Dimitrie studied it.",
    "Dimitrie cleared the latch. The bridge looked fine.",
    "Dimitrie explored together with a friend. The door was blocked.",
    "The door was broken. Dimitrie had not yet mended it.",
    "The door was broken. Dimitrie never repaired it.",
    "The door was not broken. Dimitrie opened it.",
    "The wheel was unblocked and the map showed a newfound route.",
    "A beloved garden surrounded the unbroken door and its unopened window.",
    "An unresolved puzzle waited while the doorway remained unopened.",
  ];
  for (const prose of noPlot) assert.equal(hasDefect(assessNarrativeQuality(prose), problemDefect), true, prose);
});

test("child agency threshold remains at least two distinct action sentences", () => {
  const one = assessNarrativeQuality("Dimitrie measured the wheel and adjusted and tested the latch.", { childName: "Dimitrie" });
  const two = assessNarrativeQuality("Dimitrie measured the wheel. He adjusted the latch.", { childName: "Dimitrie" });
  assert.equal(one.namedActionSentences, 1);
  assert.equal(hasDefect(one, "meaningful choices or actions"), true);
  assert.equal(two.namedActionSentences, 2);
  assert.equal(hasDefect(two, "meaningful choices or actions"), false);
});

test("standard length remains inclusive at 750 and 1050 words", () => {
  for (const wordCount of [749, 750, 1050, 1051]) {
    const report = standardReport(developedStory({ wordCount }));
    assert.equal(report.wordCount, wordCount);
    assert.equal(hasDefect(report, "at least 750"), wordCount < 750);
    assert.equal(hasDefect(report, "within 1050"), wordCount > 1050);
    assert.equal(report.passed, wordCount >= 750 && wordCount <= 1050, report.defects.join("; "));
  }
});

test("four repeated comfort adjectives and existing sentence/filler repetition remain defects", () => {
  const four = standardReport(developedStory({ extra: "A gentle breeze reached the path. The gentle air touched the rope. A gentle draft crossed the window. The gentle night surrounded the harbour." }));
  assert.equal(hasDefect(four, "repetitive comfort wording"), true);
  const three = standardReport(developedStory({ extra: "A gentle breeze reached the path. The gentle air touched the rope. A gentle draft crossed the window." }));
  assert.equal(hasDefect(three, "repetitive comfort wording"), false);
  const duplicate = "Dimitrie measured the brass wheel beside the harbour door.";
  const repeated = standardReport(developedStory({ extra: duplicate }));
  assert.ok(repeated.repeatedSentences >= 1);
  assert.equal(hasDefect(repeated, "repeated sentences or filler"), true);
  assert.equal(repeated.passed, false);
  assert.equal(hasDefect(assessNarrativeQuality("The peaceful sea was simply pleased."), "known filler phrase"), true);
});
test("performed magician and physical actions establish and retain the child's antecedent", () => {
  assert.equal(measureChildAgency("Dimitrie cast a spell to lift the latch. He guided the key into the slot. He held the bridge steady.", "Dimitrie").count, 3);
  assert.equal(measureChildAgency("Dimitrie knelt beside the wheel. He tapped the latch. He nudged the key into place. He steadied the wheel.", "Dimitrie").count, 4);
  assert.equal(measureChildAgency("Nia cast the spell while Dimitrie watched. She guided the key into the slot.", "Dimitrie").count, 0);
  assert.equal(measureChildAgency("Dimitrie's sister cast a spell. Dimitrie was guided by Nia.", "Dimitrie").count, 0);
});
test("conditional narration and quoted plans do not substitute for performed choices", () => {
  assert.equal(measureChildAgency("If Dimitrie repaired the wheel, it might open. If Dimitrie measured the key, it might fit.", "Dimitrie").count, 0);
  assert.equal(measureChildAgency("Dimitrie watched the wheel. If he cast a spell, the latch might lift.", "Dimitrie").count, 0);
  assert.equal(measureChildAgency("'Dimitrie cast a spell,' Nia suggested. Dimitrie watched.", "Dimitrie").count, 0);
  assert.equal(measureChildAgency("Dimitrie measured the gap to see if the key would fit. He tested it.", "Dimitrie").count, 2);
});
test("ordinary child predicates preserve pronouns but vague setting out is not a concrete choice", () => {
  assert.equal(measureChildAgency("Dimitrie took a breath. He decided to test the latch. Nearby, water trickled through a groove. He adjusted the hinge.", "Dimitrie").count, 2);
  assert.equal(measureChildAgency("Dimitrie set out across the shore.", "Dimitrie").count, 0);
  assert.equal(measureChildAgency("Dimitrie set the key on the wheel. He guided it into the slot.", "Dimitrie").count, 2);
});
