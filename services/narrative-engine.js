/**
 * Production narrative engine for Saint Angels Stories.
 *
 * This is deliberately dependency-free. It applies the useful parts of Ink/Twine
 * (explicit beats, state, continuity, and testable transitions) while Gemini remains
 * the prose renderer and Valhalla remains the quality contract.
 */

export const NARRATIVE_BEATS = Object.freeze([
  Object.freeze({ id: "arrival", purpose: "Start inside a specific child action and establish a concrete desire and problem." }),
  Object.freeze({ id: "investigation", purpose: "Let the child investigate and make a choice that creates a partial result or complication." }),
  Object.freeze({ id: "midpoint-turn", purpose: "Make the first approach insufficient; the child notices a clue or changes strategy." }),
  Object.freeze({ id: "decisive-choice", purpose: "The child makes the decisive choice and solves the central problem through their own skill, care, or courage." }),
  Object.freeze({ id: "earned-return", purpose: "Show consequence, emotional payoff, return to safety, and a sleepy ending; Everlasting chapters add one gentle doorway discovery." }),
]);

const MAX_TEXT = 360;
const MAX_LIST = 12;

function text(value, max = MAX_TEXT) {
  return String(value ?? "").replace(/[<>\[\]{}]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}

function list(value) {
  return (Array.isArray(value) ? value : value ? [value] : [])
    .map((item) => text(item, 120))
    .filter(Boolean)
    .slice(0, MAX_LIST);
}

/** Build an explicit, inspectable story plan before prose generation. */
export function createNarrativeBlueprint({ childName = "the child", interests = [], seed = {}, everlastingStory = false } = {}) {
  const name = text(childName, 80) || "the child";
  const usableInterests = list(interests).slice(0, 4);
  const interestInstruction = usableInterests.length
    ? `Optional inspiration for ${name}: ${usableInterests.join(", ")}. Use an interest only when it fits naturally; otherwise let the child solve a fresh, age-appropriate problem through observation, choice, kindness, or skill.`
    : `Give ${name} one concrete observation or skill that becomes useful to the solution.`;
  return {
    version: 1,
    protagonist: name,
    interestInstruction,
    seed: {
      setting: text(seed.setting, 180),
      mechanic: text(seed.mechanic, 180),
      problem: text(seed.problem, 180),
      resolution: text(seed.resolution, 180),
    },
    beats: NARRATIVE_BEATS.map((beat, index) => ({
      index: index + 1,
      id: beat.id,
      purpose: beat.purpose,
      agency: index === 0 ? `${name} acts first.` : `${name} makes the next meaningful choice.`,
      transition: index === 4 && everlastingStory
        ? "Resolve the present problem, then leave one warm, non-threatening doorway discovery for the next chapter."
        : index === 4 ? "Decelerate naturally into bedtime; introduce no new problem."
          : "End with a consequence that changes what happens next.",
    })),
  };
}

/** Validate the story as a five-node narrative graph, independent of prose language. */
export function validateNarrativeBlueprint(sections, { childName = "", requireStandardLength = false } = {}) {
  const values = Array.isArray(sections) ? sections.map((section) => text(section, 8000)).filter(Boolean) : [];
  const defects = [];
  if (values.length !== NARRATIVE_BEATS.length) defects.push(`narrative graph requires exactly ${NARRATIVE_BEATS.length} sections`);
  values.forEach((section, index) => {
    if (section.split(/\s+/).filter(Boolean).length < (requireStandardLength ? 35 : 12)) {
      defects.push(`beat ${index + 1} is too short to be a developed scene`);
    }
  });
  const name = text(childName, 80).toLowerCase();
  if (name) {
    const agencySections = values.filter((section) => section.toLowerCase().includes(name)).length;
    if (agencySections < 3) defects.push("the selected child is not present as the active protagonist across enough beats");
  }
  return { passed: defects.length === 0, defects, sectionCount: values.length };
}

/**
 * Convert a completed chapter into bounded continuation state. This is safe to
 * persist in Firestore and prevents unbounded prompt growth across chapters.
 */
export function createContinuationState({ previousState = {}, story = {}, inputs = {} } = {}) {
  const previousChapter = Number(previousState.chapter || 0);
  const seed = story.usedSeed || {};
  const chapter = previousChapter + 1;
  const discoveries = list([
    ...(previousState.discoveries || []),
    seed.setting && `Setting: ${seed.setting}`,
    seed.problem && `Problem resolved: ${seed.problem}`,
    story.doorwayDiscovery && `Doorway: ${story.doorwayDiscovery}`,
  ]);
  return {
    version: 1,
    chapter,
    setting: text(seed.setting || previousState.setting),
    recurringCharacters: list(previousState.recurringCharacters || inputs.requestedCompanions),
    discoveries,
    gentleCuriosity: text(story.doorwayDiscovery || previousState.gentleCuriosity),
    emotionalTone: text(inputs.dayMood || previousState.emotionalTone || "wonder settling into reassurance", 120),
    childPreferences: list(inputs.interests || previousState.childPreferences),
    recentFingerprints: list([...(previousState.recentFingerprints || []), seed.plotFingerprint]).slice(-8),
    continuitySummary: text(story.continuitySummary || previousState.continuitySummary, 700),
  };
}

/** Render the plan as compact prompt material for Gemini. */
export function formatNarrativeBlueprint(blueprint) {
  return JSON.stringify({
    version: blueprint.version,
    protagonist: blueprint.protagonist,
    interestInstruction: blueprint.interestInstruction,
    seed: blueprint.seed,
    beats: blueprint.beats.map(({ index, id, purpose, agency, transition }) => ({ index, id, purpose, agency, transition })),
  });
}
