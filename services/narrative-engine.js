/**
 * Production narrative engine for Saint Angels Stories.
 *
 * This is deliberately dependency-free. It applies the useful parts of Ink/Twine
 * (explicit beats, state, continuity, and testable transitions) while Gemini remains
 * the prose renderer and Valhalla remains the quality contract.
 */

import { countContentWords, normalizeContentLanguage } from "../public/modules/story-locale.js";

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
export function createNarrativeBlueprint({ childName = "the child", interests = [], coreDream = "", seed = {}, everlastingStory = false, language = "en-GB" } = {}) {
  const name = text(childName, 80) || "the child";
  const usableInterests = list(interests).slice(0, 4);
  const requestedDream = text(coreDream, 240);
  const interestInstruction = requestedDream
    ? `Mandatory adventure for ${name}: ${requestedDream}. The role, central challenge and earned payoff drive every beat; random seed details must serve this request, never replace it with an unrelated repair puzzle.`
    : usableInterests.length
    ? `Optional inspiration for ${name}: ${usableInterests.join(", ")}. Use an interest only when it fits naturally; otherwise let the child solve a fresh, age-appropriate problem through observation, choice, kindness, or skill.`
    : `Give ${name} an imaginative quest with a concrete goal, a surprising setback and a skill that earns a memorable victory.`;
  return {
    version: 1,
    protagonist: name,
    language: normalizeContentLanguage(language),
    interestInstruction,
    seed: {
      setting: text(seed.setting, 180),
      mechanic: requestedDream ? "Use a power or skill that fits the requested adventure, with a clear limitation." : text(seed.mechanic, 180),
      problem: requestedDream || text(seed.problem, 180),
      resolution: requestedDream ? "The child personally overcomes the requested challenge and earns its promised payoff." : text(seed.resolution, 180),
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
export function validateNarrativeBlueprint(sections, { childName = "", requireStandardLength = false, language = "en-GB" } = {}) {
  const values = Array.isArray(sections) ? sections.map((section) => text(section, 8000)).filter(Boolean) : [];
  const defects = [];
  if (values.length !== NARRATIVE_BEATS.length) defects.push(`narrative graph requires exactly ${NARRATIVE_BEATS.length} sections`);
  const sectionWordCounts = values.map((section) => countContentWords(section, language));
  values.forEach((section, index) => {
    if (sectionWordCounts[index] < (requireStandardLength ? 35 : 12)) {
      defects.push(`beat ${index + 1} is too short to be a developed scene`);
    }
  });
  const name = text(childName, 80).toLowerCase();
  if (name) {
    const agencySections = values.filter((section) => section.toLowerCase().includes(name)).length;
    if (agencySections < 3) defects.push("the selected child is not present as the active protagonist across enough beats");
  }
  return { passed: defects.length === 0, defects, sectionCount: values.length, sectionWordCounts, wordCount: countContentWords(values.join("\n\n"), language), language: normalizeContentLanguage(language) };
}

/** Existing 750–1050 contract: CJK uses native segmented words (the shared
 * older-WebView estimate when unavailable); other locales use spaced words.
 */
export function storyLengthUnit(language) {
  return ["ja", "zh-CN"].includes(normalizeContentLanguage(language)) ? "native segmented words" : "space-delimited words";
}

export function createStorySectionBudgets(sections, { language = "en-GB", rewriteScenes = [], repairKind } = {}) {
  return (Array.isArray(sections) ? sections : []).map((section, index) => {
    const words = countContentWords(section, language);
    return { scene: index + 1, rewrite: rewriteScenes.includes(index + 1), language: normalizeContentLanguage(language), lengthUnit: storyLengthUnit(language), measuredWords: words, targetWords: repairKind === "length" ? 180 : Math.max(150, Math.min(190, words)), additionalWordsNeeded: repairKind === "length" ? Math.max(0, 180 - words) : 0 };
  });
}

/** A compact chapter digest, NOT the immutable canon or cumulative rolling
 * ledger. Prefer up to three complete sentences within 60 locale-aware words
 * and the existing 360-character bound. If the first sentence alone exceeds
 * the budget, retain a whole-word prefix rather than split a native word.
 */
export function normalizeChapterSummary(value, language = "en-GB") {
  const locale = normalizeContentLanguage(language);
  const source = String(value || "").trim().replace(/\s+/gu, " ");
  if (!source) return "";
  const nativeSentences = typeof Intl.Segmenter === "function"
    ? [...new Intl.Segmenter(locale, { granularity: "sentence" }).segment(source)].map(({ segment }) => segment.trim()).filter(Boolean)
    : (source.match(/[^.!?。！？।۔]+[.!?。！？।۔]*|[.!?。！？।۔]+/gu) || [source]).map((sentence) => sentence.trim()).filter(Boolean);
  const sentences = nativeSentences.flatMap((sentence) => sentence.split(/(?<=[.!?。！？।۔])\s+/u)).filter(Boolean);
  const withinBudget = (candidate) => candidate.length <= 360 && countContentWords(candidate, locale) <= 60;
  let summary = "";
  for (const sentence of sentences.slice(0, 3)) {
    const next = [summary, sentence].filter(Boolean).join(" ");
    if (!withinBudget(next)) break;
    summary = next;
  }
  if (summary) return summary;
  const first = sentences[0] || source;
  const ends = ["ja", "zh-CN"].includes(locale) && typeof Intl.Segmenter === "function"
    ? [...new Intl.Segmenter(locale, { granularity: "word" }).segment(first)].filter(({ isWordLike }) => isWordLike).map(({ index, segment }) => index + segment.length)
    : ["ja", "zh-CN"].includes(locale)
      ? [...first.matchAll(/[\s\S]/gu)].map(({ index, 0: character }) => index + character.length)
      : [...first.matchAll(/\S+/gu)].map(({ index, 0: word }) => index + word.length);
  for (const end of ends) {
    const next = first.slice(0, end).trim();
    if (!withinBudget(next)) break;
    summary = next;
  }
  return summary;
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
    language: blueprint.language,
    interestInstruction: blueprint.interestInstruction,
    seed: blueprint.seed,
    beats: blueprint.beats.map(({ index, id, purpose, agency, transition }) => ({ index, id, purpose, agency, transition })),
  });
}
