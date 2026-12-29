/**
 * Saint Angels Stories story generation through Google's unified GenAI SDK.
 * Returns a validated structured story contract; failures are always fail-closed.
 */
import { normalizeContentLanguage, isEnglishContent, hasEnglishLeak, hasExpectedScript } from "../public/modules/story-locale.js";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";
import { STORY_CALL_LIMITS, storyModelConfig } from "../config/story-budget.js";
import { createVertexClient, isVertexConfigured } from "./genai-client.js";
import { createNarrativeBlueprint, formatNarrativeBlueprint, validateNarrativeBlueprint, createStorySectionBudgets, normalizeChapterSummary, storyLengthUnit } from "./narrative-engine.js";
import { STORY_BIBLE_SCHEMA, BEAT_SHEET_SCHEMA, normalizeStoryBible, normalizeBeatSheet, STORY_GEMINI_MODEL, STORY_HELPER_MODEL } from "./story-quality-passes.js";
import { requestedStoryCompanions } from "./localized-story-quality.js";
import { buildStoryMemoryContext, normalizeCoreCanon, normalizeHeroState } from "./story-memory.js";
import { DREAM_SEED_BANK } from "./dream-seed-bank.js";
import { generateContentWithRetry, providerDeadline } from "./provider-retry.js";

export const GEMINI_MODEL = STORY_GEMINI_MODEL;
// Current Pro/3+ models use supported thinking levels and a hard combined
// output cap. Do not send deprecated thinkingBudget or sampling overrides.

// Independent dimensions create thousands of premises without cycling through
// a short list of reusable story templates.
export const STORY_SEED_DIMENSIONS = Object.freeze({
  settings: [
    "a floating archive where every book remembers one ordinary kindness",
    "a seaside tram that travels between puddles after bedtime",
    "a rooftop allotment where vegetables grow tiny weather systems",
    "a museum of unfinished inventions beneath the kitchen floor",
    "a village built along the inside of a giant seashell",
    "a railway platform that appears inside a different room each night",
    "a valley where shadows collect lost sounds and return them kindly",
    "a bakery that makes warm maps for people who feel unsure",
    "a theatre where the curtains are woven from yesterday's breezes",
    "a garden whose paths rearrange themselves to help visitors notice things",
    "an observatory tucked inside a hollow tree with a revolving ceiling",
    "a harbour for paper boats that carry messages between dreams",
    "a mountain post office where parcels are packed in folded songs",
    "a clockmaker's attic where small moments wait to be repaired",
    "a greenhouse on the back of a slow-moving cloud",
    "a library cart that visits quiet streets before sunrise",
    "a train station beneath a pond where fish keep timetables",
    "a cottage whose cupboards open into different seasons",
    "a moonlit allotment tended by very patient snails",
    "a lighthouse built from old window panes and seashells",
  ],
  mechanics: [
    "footsteps make helpful diagrams in dust",
    "questions become small paper birds until someone listens to them",
    "forgotten sounds can be folded into useful shapes",
    "the world changes direction when someone shares a true observation",
    "objects reveal their purpose only when handled with care",
    "kind choices add a new colour to the sky",
    "a promise can be carried from place to place by a breeze",
    "names spoken gently make hidden doors easier to find",
    "a tune can mend a pattern but never force it",
    "each person notices one part of a map that nobody else can see",
    "the smallest accurate measurement unlocks the largest door",
    "warmth travels through connected pockets and scarves",
    "a careful pause lets nearby clues line up",
    "stories told aloud give ordinary tools one useful extra movement",
  ],
  sensoryDetails: [
    "the clean smell of rain on warm stone", "pencil shavings and pear skin",
    "a soft ticking under the floorboards", "salt on the edge of a wool sleeve",
    "the papery rustle of seed packets", "cinnamon and cool metal",
    "a blue note humming inside a teacup", "the texture of a well-loved jumper",
    "distant gulls folded into the hush", "the tiny click of a compass settling",
    "warm bread cooling beside an open window", "the green scent of crushed mint",
  ],
  problems: [
    "a useful message has lost its final word",
    "a small collection of sounds has been mixed up",
    "the safest path is missing from an otherwise complete map",
    "a patient creature has forgotten what it was waiting for",
    "three ordinary objects have been placed in the wrong order",
    "a quiet celebration cannot begin until one overlooked detail is found",
    "a returning parcel has no address but clearly belongs somewhere",
    "a new visitor is trying to help without knowing what help is needed",
    "the place is comfortable but one gentle routine no longer works",
    "a helpful machine is doing too much and needs a thoughtful question",
  ],
  sidekicks: [
    "a cartographer moth who draws only what it has genuinely seen",
    "a sleepy otter who keeps useful buttons in a tide-pool tin",
    "a robin who remembers rhythms but not names",
    "a careful tortoise carrying a pocket-sized measuring tape",
    "a cloud-shaped dog who can smell when a plan needs changing",
    "a young badger who labels every drawer with a tiny drawing",
    "a fox cub who collects questions instead of answers",
    "a patient heron who notices what everyone else walks past",
    "a mouse librarian who lends one book at a time",
    "a moth-sized robot with a warm brass thumb",
    "a friendly seal who delivers parcels by humming",
    "a squirrel who keeps a notebook of useful mistakes",
  ],
  resolutions: [
    "by noticing the overlooked clue and choosing a slower, kinder approach",
    "by inviting the right people to contribute one small part each",
    "by testing an idea gently, learning from it, and trying again",
    "by using the child's particular interest as a way to understand the problem",
    "by asking a precise question and listening all the way to the answer",
    "by accepting that the solution can be simple without being easy",
    "by making room for two different ideas to work together",
    "by returning something borrowed in a better condition than it was found",
  ],
});

export const BEDTIME_CLICHES = Object.freeze([
  "once upon a time", "whispering woods", "shimmering stardust", "glowing crystals",
  "magical lantern", "happily ever after", "it was all a dream", "chosen one",
  "destiny", "enchanted forest", "sparkling fairy dust", "mysterious old prophecy",
]);

const STORY_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    storyBible: STORY_BIBLE_SCHEMA,
    beatSheet: BEAT_SHEET_SCHEMA,
    sections: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 },
    continuitySummary: { type: "string" },
    doorwayDiscovery: { type: "string" },
    heroState: {
      type: "object",
      properties: {
        childName: { type: "string" },
        age: { type: "string" },
        powers: { type: "array", items: { type: "string" } },
        inventory: { type: "array", items: { type: "string" } },
        visitedRealms: { type: "array", items: { type: "string" } },
        activeCliffhanger: { type: "string" },
        chapterNumber: { type: "integer" },
      },
    },
    usedSeed: {
      type: "object",
      properties: {
        seedId: { type: "string" }, category: { type: "string" },
        setting: { type: "string" }, sidekick: { type: "string" }, hook: { type: "string" },
        mechanic: { type: "string" }, problem: { type: "string" }, sensoryDetail: { type: "string" },
        resolution: { type: "string" }, plotFingerprint: { type: "string" },
      },
      required: ["seedId", "category", "setting", "sidekick", "hook", "mechanic", "problem", "sensoryDetail", "resolution", "plotFingerprint"],
    },
  },
  required: ["title", "storyBible", "beatSheet", "sections", "continuitySummary", "usedSeed"],
};

function cleanSeed(value, fallback) { return String(value || fallback).replace(/[<>\[\]{}]/g, "").trim().slice(0, 180); }
function normalizeForMatch(value) { return String(value || "").toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim(); }
function hashText(value) { let hash = 2166136261; for (const char of String(value)) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); } return (hash >>> 0).toString(36); }
function parseBoundedJson(value, maxChars = 16000) {
  const text = String(value || "").trim().slice(0, maxChars).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/u, "");
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start || end - start > maxChars) throw new Error("MODEL_JSON_INVALID");
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new Error("MODEL_JSON_INVALID"); }
}
function pick(items, random = Math.random) { return items[Math.floor(random() * items.length)]; }
function ageGuidance(age) {
  const n = Number.parseInt(age, 10) || 5;
  if (n <= 4) return "Use very simple vocabulary, short sentences, repetition with variation, and one clear problem.";
  if (n <= 7) return "Use clear sensory language, concrete cause-and-effect, and a manageable quest with an emotionally satisfying payoff.";
  if (n <= 9) return "Use vivid but accessible imagery, a clever mystery, meaningful choices, and a satisfying consequence.";
  return "Use richer but age-appropriate vocabulary, layered clues, believable character motives, and a thoughtful emotional payoff.";
}

export function createStorySeed(recentSeeds = [], random = Math.random, exclusions = {}) {
  const recent = recentSeeds.map((seed) => normalizeForMatch(JSON.stringify(seed))).join(" ");
  const recentIds = new Set([...recentSeeds.map((seed) => String(seed?.seedId || "")), ...(exclusions.usedSeedIds || [])].filter(Boolean));
  const excludedRealms = new Set([...(exclusions.recentRealms || []), ...(exclusions.visitedRealms || []), ...recentSeeds.map((seed) => seed?.setting)].map((realm) => normalizeForMatch(realm)).filter(Boolean));
  const recentCategories = new Set(recentSeeds.slice(-1).map((seed) => String(seed?.category || "")).filter(Boolean));
  const eligible = (dreamSeed) => !recentIds.has(dreamSeed.seedId) && !excludedRealms.has(normalizeForMatch(dreamSeed.theme));
  const buildSeed = (dreamSeed) => {
    const problems = exclusions.solo ? STORY_SEED_DIMENSIONS.problems.filter((value) => !/creature|visitor/i.test(value)) : STORY_SEED_DIMENSIONS.problems;
    const resolutions = exclusions.solo ? STORY_SEED_DIMENSIONS.resolutions.filter((value) => !/people|listening all|asking a precise question/i.test(value)) : STORY_SEED_DIMENSIONS.resolutions;
    const seed = {
      seedId: dreamSeed.seedId, category: dreamSeed.category, setting: dreamSeed.theme, mechanic: pick(STORY_SEED_DIMENSIONS.mechanics, random),
      sensoryDetail: pick(STORY_SEED_DIMENSIONS.sensoryDetails, random), problem: pick(problems, random),
      sidekick: "none unless explicitly requested", resolution: pick(resolutions, random),
    };
    return { ...seed, hook: `${seed.problem}; resolve it ${seed.resolution}`, plotFingerprint: hashText([seed.setting, seed.mechanic, seed.problem, seed.sidekick].map(normalizeForMatch).join("|")) };
  };
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const dreamSeed = pick(DREAM_SEED_BANK, random);
    if (!eligible(dreamSeed) || recentCategories.has(dreamSeed.category)) continue;
    const seed = buildSeed(dreamSeed);
    const signature = normalizeForMatch(`${seed.setting} ${seed.mechanic} ${seed.problem} ${seed.sidekick}`);
    if (!recent.includes(seed.plotFingerprint) && !recent.includes(signature.slice(0, 70))) return seed;
  }
  // Random exhaustion is not permission to reuse a forbidden seed or realm.
  const available = DREAM_SEED_BANK.filter(eligible);
  const freshCategory = available.filter((dreamSeed) => !recentCategories.has(dreamSeed.category));
  if (available.length) return buildSeed(pick(freshCategory.length ? freshCategory : available, random));
  // The finite bank may be exhausted after years of chapters. Search a novel,
  // deterministic namespace as well, so even a constant RNG remains safe.
  const baseSetting = pick(STORY_SEED_DIMENSIONS.settings, random);
  for (let index = 1; ; index += 1) {
    const theme = cleanSeed(`${baseSetting}; uncharted realm ${index}`, "");
    const seedId = `procedural-${hashText(theme)}-${index}`;
    if (eligible({ seedId, theme })) return buildSeed({ seedId, theme, category: "procedural" });
  }
}

// Compatibility export: generated premises, not a fixed set of templates.
export const STORY_CATALYSTS = Array.from({ length: 100 }, (_, index) => {
  const seed = createStorySeed([], () => ((index * 17 + 11) % 100) / 100);
  return `${seed.setting}; ${seed.problem}`;
});
export function chooseCatalyst(recentSeeds = []) { return createStorySeed(recentSeeds); }


export function normalizeStoryResult(value, inputs = {}) {
  const language = normalizeContentLanguage(inputs.language || inputs.dialect);
  const fail = () => { throw Object.assign(new Error("STORY_OUTPUT_INVALID"), { code: "STORY_OUTPUT_INVALID" }); };
  let result = value;
  if (typeof result === "string") { try { result = JSON.parse(result); } catch { return fail(); } }
  if (!result || typeof result !== "object") return fail();
  if (!Array.isArray(result.sections) || result.sections.length !== 5
    || Array.from(result.sections).some((section) => typeof section !== "string" || !section.trim())) return fail();
  const sections = result.sections.map((section) => section.trim());
  if (sections.length !== 5 || sections.some((section) => hasEnglishLeak(section, language))
      || !hasExpectedScript(sections.join(" "), language)
      || !validateNarrativeBlueprint(sections, { childName: inputs.name, language, requireStandardLength: true }).passed) return fail();
  if (!String(result.title || "").trim()) return fail();
  const summary = normalizeChapterSummary(result.continuitySummary, language);
  const seed = result.usedSeed || {};
  const base = inputs.seed || createStorySeed(inputs.recentSeeds || []);
  const doorwayDiscovery = cleanSeed(result.doorwayDiscovery, "A warm doorway discovery is waiting for the next night.");
  const authoritativeCanon = normalizeCoreCanon(inputs.coreCanon || inputs.storyMemory?.coreCanon || inputs.heroState?.coreCanon || inputs.storyMemory?.heroState?.coreCanon, { name: inputs.name }, inputs.coreDream);
  const previousHero = inputs.heroState || inputs.storyMemory?.heroState || {};
  const actualRealm = cleanSeed(seed.setting, base.setting);
  const actualSeedId = cleanSeed(seed.seedId, base.seedId);
  const requestedChapter = Number(inputs.chapterNumber);
  const chapterNumber = inputs.everlastingStory === true && Number.isInteger(requestedChapter) && requestedChapter > 0
    ? requestedChapter : Number(previousHero.chapterNumber || 0) + 1;
  const generatedHero = result.heroState || {};
  const heroState = normalizeHeroState({
    ...generatedHero, ...(inputs.everlastingStory === true ? { chapterNumber } : {}), continuitySummary: summary,
    visitedRealms: [...(Array.isArray(generatedHero.visitedRealms) ? generatedHero.visitedRealms : []), actualRealm],
    usedSeedIds: [...(Array.isArray(generatedHero.usedSeedIds) ? generatedHero.usedSeedIds : []), actualSeedId],
    recentRealms: [actualRealm], coreCanon: authoritativeCanon,
  }, { childName: inputs.name, age: inputs.age, previous: previousHero, doorwayDiscovery, chapterNumber, coreCanon: authoritativeCanon });
  if (inputs.everlastingStory === true) heroState.chapterNumber = chapterNumber;
  return { language, title: cleanSeed(result.title, ""), storyBible: normalizeStoryBible(result.storyBible), beatSheet: normalizeBeatSheet(result.beatSheet), sections, continuitySummary: summary, doorwayDiscovery, heroState, coreCanon: authoritativeCanon, usedSeed: {
    seedId: cleanSeed(seed.seedId, base.seedId), category: cleanSeed(seed.category, base.category), setting: cleanSeed(seed.setting, base.setting), sidekick: cleanSeed(seed.sidekick, base.sidekick), hook: cleanSeed(seed.hook, base.hook), mechanic: cleanSeed(seed.mechanic, base.mechanic),
    problem: cleanSeed(seed.problem, base.problem), sensoryDetail: cleanSeed(seed.sensoryDetail, base.sensoryDetail), resolution: cleanSeed(seed.resolution, base.resolution), plotFingerprint: cleanSeed(seed.plotFingerprint, base.plotFingerprint),
  } };
}

export async function generateStory({ systemPrompt = "", runtimeContext = {}, recentSeeds = [], signal, deadlineAt, providerDeadlineAt, costBudget } = {}) {
  if (process.env.NODE_ENV === "production" && !costBudget) throw Object.assign(new Error("STORY_COST_BUDGET_REQUIRED"), { code: "STORY_COST_BUDGET_REQUIRED" });
  // Compute once, not once per planning/prose/retry. The parent supplies the
  // original full job deadline across quality repairs; standalone calls retain
  // the same 180s total / 20s finalization reserve defaults.
  const cutoff = providerDeadline({ deadlineAt, providerDeadlineAt });
  const retryOptions = { signal, deadlineAt, providerDeadlineAt: cutoff, costBudget };
  if (signal?.aborted || Date.now() >= cutoff) throw Object.assign(new Error("SERVER_TIMEOUT"), { code: "SERVER_TIMEOUT" });
  const source = runtimeContext.storyInputs || runtimeContext;
  const inputs = { ...source.child, ...source.storyRequest, ...source, language: normalizeContentLanguage(source.language || source.dialect) };
  const fullHeroState = inputs.heroState || inputs.storyMemory?.heroState || {};
  const authoritativeCanon = normalizeCoreCanon(inputs.coreCanon || inputs.storyMemory?.coreCanon || fullHeroState.coreCanon, { name: inputs.name }, inputs.coreDream || inputs.customIdea);
  const exactEverlastingDream = inputs.everlastingStory === true ? authoritativeCanon.coreDream : String(inputs.coreDream || inputs.customIdea || "").trim();
  const everlastingWorld = String(inputs.currentWorld || "").trim();
  const everlastingChapter = Number(inputs.chapterNumber || Number(fullHeroState.chapterNumber || 0) + 1);
  const normalizedFullHero = normalizeHeroState(fullHeroState, { coreCanon: authoritativeCanon });
  const allExcludedRealms = [...new Set([...(Array.isArray(inputs.recentRealms) ? inputs.recentRealms : []), ...normalizedFullHero.recentRealms])];
  const allExcludedSeeds = [...new Set([...(Array.isArray(inputs.usedSeedIds) ? inputs.usedSeedIds : []), ...normalizedFullHero.usedSeedIds])];
  // Full ledgers are consulted locally; only bounded projections reach Gemini.
  const excludedEverlastingRealms = allExcludedRealms.slice(-8);
  const excludedEverlastingSeeds = allExcludedSeeds.slice(-32);
  const repair = inputs.qualityRepair;
  const requestedCompanions = requestedStoryCompanions({ ...inputs, coreCanon: authoritativeCanon });
  const seed = repair?.usedSeed || createStorySeed(recentSeeds, Math.random, { solo: requestedCompanions.length === 0, recentRealms: allExcludedRealms, visitedRealms: normalizedFullHero.visitedRealms, usedSeedIds: allExcludedSeeds });
  const storyMemory = buildStoryMemoryContext({
    recentThemes: inputs.storyMemory?.recentThemes || recentSeeds,
    heroState: normalizedFullHero,
    coreCanon: authoritativeCanon,
    recentChapters: inputs.recentChapters || inputs.storyMemory?.recentChapters,
    rollingSummary: inputs.rollingSummary || inputs.storyMemory?.rollingSummary,
    dreamKeywords: [...(inputs.storyMemory?.dreamKeywords || []), ...(inputs.dreamKeywords || [])],
    everlastingStory: inputs.everlastingStory === true,
  });
  const narrativeBlueprint = createNarrativeBlueprint({
    childName: inputs.name,
    interests: inputs.interests,
    seed,
    language: inputs.language,
    everlastingStory: inputs.everlastingStory === true,
  });
  const comfortItems = inputs.familyMagic?.comfortItems || inputs.comfortItems || [];
  const companionContract = `COMPANION CONTRACT (HARD BAN): The child is solo by default. The only permitted companions are exactly ${JSON.stringify(requestedCompanions)}. If this list is empty, the story MUST contain no squirrel, parrot, fox, owl, animal, sibling, parent, guide, helper, traveller, named friend, talking object, or other companion character. Do not introduce a companion in usedSeed, storyBible, beatSheet, dialogue, or any section. Ordinary interests such as pirates, animals, football, or space are not companions and do not authorise inventing one. Any permitted companion must be introduced before acting and must never solve the child's central problem.`;
  const speechContract = requestedCompanions.length
    ? "SPOKEN DIALOGUE: Use short, purposeful exchanges with the authorised companions; the child asks, decides and solves. Put each spoken line in paired quotation marks on its own line."
    : "SOLO SPOKEN DIALOGUE: The child may speak aloud to test an idea, ask a precise self-directed question, or decide the next action. Include a few short, natural spoken lines in paired quotation marks on their own lines. No one answers, no object talks, and no companion is invented. Most of the story remains narration and concrete action, not repeated self-talk.";
  const everlastingCanonPriority = inputs.everlastingStory === true
    ? `MANDATORY EXACT coreDream / CORE CANON PRIORITY: ${JSON.stringify(storyMemory.coreCanon)}. Exact primary coreDream: ${JSON.stringify(exactEverlastingDream)}. Preserve this Core Canon, including heroIdentity, keyPowers, coreItems, and coreCompanions, in the locked planning and every prose section. This exact dream or role must drive the central plot, choices, obstacles, and payoff tonight. Never replace, dilute, or redirect it with an unrelated random seed, interest, classic tale, or setting. All seed dimensions and the narrative blueprint are secondary texture only and must serve the Core Canon. Include the canon coreCompanions as supporting companions; they never replace the child as hero or solve the central problem.`
    : "";
  const useClassicTale = inputs.everlastingStory !== true && !exactEverlastingDream && inputs.includeClassicTales !== false && Math.random() < 0.2;
  const fallbackInputs = { ...inputs, coreCanon: authoritativeCanon, heroState: normalizedFullHero, seed, catalyst: seed.setting, comfortItems, recentSeeds };
  if (!isVertexConfigured()) {
    throw Object.assign(new Error("VERTEX_AI_UNAVAILABLE"), { code: "VERTEX_AI_UNAVAILABLE" });
  }
  const ai = createVertexClient();
  const activeContract = [
    "CURRENT STRUCTURED STORY CONTRACT: These current request-specific rules resolve conflicting older framework examples, lengths and companion suggestions. The safety gate and minimum quality 8/10 remain mandatory.",
    `Write for ${inputs.name}, age ${inputs.age}, in ${inputs.language}. ${ageGuidance(inputs.age)}`,
    `Write five complete prose scenes, about 170–190 ${storyLengthUnit(inputs.language)} each, total target 850–950; accepted range 750–1050 using the same locale-aware word count. Do not insert unnatural spaces into Japanese or Mandarin. Each section contains short paragraphs separated by double newlines, never a single 180-word paragraph. Spoken lines stand alone in paired locale quotes, including Japanese 「」 or 『』.`,
    `Continuity summary: at most 60 ${storyLengthUnit(inputs.language)} in ${inputs.language}, in up to three complete sentences. This is only tonight's compact chapter digest; do not replace or shorten immutable Core Canon or the cumulative rolling ledger.`,
    companionContract, speechContract, everlastingCanonPriority,
    inputs.everlastingStory === true ? `EVERLASTING CONTINUATION: This is exactly Night ${everlastingChapter}. Begin in the established world ${JSON.stringify(everlastingWorld)} when supplied. For Night 2 onward, fulfil the previous doorway ${JSON.stringify(normalizedFullHero.activeCliffhanger)} in the opening, naturally retaining existing powers and items ${JSON.stringify(storyMemory.heroState)}. Then travel onward into the selected fresh realm ${JSON.stringify(seed.setting)} without erasing the established world or inventing a different chapter. End with one safe doorway for the next night, followed by rest.` : "",
    "Begin with the child's action and one concrete obstacle. The child tests a first idea; its partial result exposes a limitation; the child changes strategy; the child's next choice resolves that obstacle. State the actual results clearly. No convenient rescuer or unexplained instant magic.",
    `Show ${inputs.name} making at least three distinct purposeful choices in the narration, not merely watching or speaking about possible actions. Use the child's name naturally at important decisions, with concrete actions such as choosing, testing, comparing, adjusting or repairing. Show what each action actually changes. Connect the first test to its result, and the revised choice to its solution, using natural causal language such as 'so', 'as a result' or 'that allowed'.`,
    "Use purposeful sensory details and warm physical reassurance, not repeated comfort adjectives or labelled emotions. The final scene resolves the present problem, discovers any gentle Everlasting doorway, then settles into rest with a unique story-specific sleeping image. Keep the last paragraph restful and complete, not an invitation to rush onward.",
    "Do not repeat calm, quiet, soft, gentle, peaceful, still, warm, glow or moonlight four times. Replace repetitive reassurance with specific physical ease, a purposeful detail or an earned moment of rest, not a synonym-swapped comfort adjective.",
    "No shouting, screams, crashes, violence, alarming sensory effects or frightening escalation. An unsuccessful test is a gentle, manageable setback.",
    inputs.dyslexiaMode || inputs.dyslexiaFriendly ? "DYSLEXIA WRITING RULE: Most sentences are 10–15 everyday words, with brief dialogue permitted. Use two or three sentences per paragraph and a clear chronological sequence. Avoid long multi-clause sentences, abstract technical words and dense prose." : "Vary sentence rhythm with clear, age-appropriate phrasing.",
    inputs.neurodivergentMode || inputs.neurodivergentFriendly ? "NEURODIVERGENT WRITING RULE: Predictable transitions, a steady soothing cadence, restrained sensory detail and explicit gentle reassurance. No startling surprises or chaotic twists." : "",
    "Interests are optional; exact Everlasting dream and permanent canon are mandatory. Return only the schema JSON, never a template, moral summary or planning commentary in the prose.",
  ].filter(Boolean).join("\n");
  const planningPrompt = [
    "Create the locked planning JSON for a Saint Angels Stories bedtime chapter. Do not write prose or dialogue.",
    activeContract,
    `Child: ${JSON.stringify({ name: inputs.name, age: inputs.age, interests: inputs.interests, language: inputs.language })}`,
    everlastingCanonPriority,
    `${inputs.everlastingStory === true ? "SECONDARY SEED TEXTURE ONLY" : "Seed"}: ${JSON.stringify(seed)}`,
    `Request context: ${JSON.stringify({ mode: inputs.mode, storyType: inputs.storyType, customIdea: inputs.customIdea, coreDream: exactEverlastingDream, coreCanon: storyMemory.coreCanon, recentChapters: storyMemory.recentChapters, rollingSummary: storyMemory.rollingSummary, currentWorld: everlastingWorld, chapterNumber: everlastingChapter, recentRealms: excludedEverlastingRealms, usedSeedIds: excludedEverlastingSeeds, heroState: storyMemory.heroState, requestedCompanions, seriesContext: inputs.seriesContext, childWish: inputs.childWish, dayBeats: inputs.dayBeats, dayMood: inputs.dayMood, familyMagic: inputs.familyMagic, accessibilityPreferences: inputs.accessibilityPreferences, everlastingStory: inputs.everlastingStory === true, storyMemory })}`,
    companionContract,
    speechContract,
    inputs.everlastingStory ? "This is an Everlasting Story chapter; include one gentle doorway curiosity in the plan." : "This is a complete standalone bedtime story.",
    "The Story Bible must distinguish protagonist want from protagonist need, define a flaw that genuinely causes trouble in Act 2, define one world rule or limitation that preserves stakes, and list immutable visual/voice traits. The Beat Sheet must contain 6–10 beats; every beat needs emotional change, an obstacle or reversal, and one concrete sensory detail or visual gag. Return JSON only.",
  ].join("\n");
  if (signal?.aborted) throw new Error("SERVER_TIMEOUT");
  const planningResponse = repair ? null : await generateContentWithRetry(ai, {
    model: STORY_HELPER_MODEL,
    contents: planningPrompt,
    config: { responseMimeType: "application/json", responseSchema: { type: "object", properties: { storyBible: STORY_BIBLE_SCHEMA, beatSheet: BEAT_SHEET_SCHEMA }, required: ["storyBible", "beatSheet"] }, ...storyModelConfig(STORY_HELPER_MODEL), maxOutputTokens: STORY_CALL_LIMITS.planning.maxOutputTokens, abortSignal: signal },
  }, { ...retryOptions, stage: "planning" });
  const lockedPlan = repair || parseBoundedJson(planningResponse.text, 12000);
  const lockedStoryBible = normalizeStoryBible(lockedPlan.storyBible);
  const lockedBeatSheet = normalizeBeatSheet(lockedPlan.beatSheet);
  if (!lockedStoryBible.protagonistWant || !lockedStoryBible.protagonistNeed || !lockedStoryBible.actTwoFlaw || !lockedStoryBible.worldRule || lockedStoryBible.immutableTraits.length < 2 || lockedBeatSheet.length < 6) {
    throw Object.assign(new Error("STORY_PLAN_INVALID"), { code: "STORY_PLAN_INVALID" });
  }
  if (repair) {
    const sectionBudgets = createStorySectionBudgets(repair.sections, { language: inputs.language, rewriteScenes: repair.rewriteScenes, repairKind: repair.repairKind });
    const repairContract = [
      activeContract,
      "You are an editor correcting a rejected draft, not a copyist. The original prose is editable in the listed scenes; only unlisted scenes are locked. Preserve the user's canon, scene outcomes and metadata, not the draft's rejected defects.",
      `MANDATORY EDITORIAL CORRECTIONS: ${String(inputs.qualityGateFeedback || "").slice(0, 2200)}. These corrections have priority over the rejected prose.`,
      `EDIT THESE SCENE NUMBERS: ${JSON.stringify(repair.rewriteScenes)}. Return genuinely revised prose for these scenes, not the unchanged rejected version.`,
      "If an unrequested companion is reported, remove every mention and action of that unapproved character from the editable prose. Let the child perform the relevant investigation and solution; do not substitute a different invented companion or disguise the same one.",
    ].join("\n");
    const response = await generateContentWithRetry(ai, {
      model: STORY_HELPER_MODEL,
      contents: [
        repair.repairKind === "polish" ? "ONE TARGETED LITERARY POLISH: Improve warmth, sentence rhythm, natural read-aloud flow, sensory precision and the gradual sleepy wind-down ONLY in the listed scenes. Preserve meaning, canon, choices, dialogue speakers, length, accessibility and the unique restful ending. Do not invent events or companions. This is the only literary polish pass." : "DRAFT-PRESERVING REPAIR: Repair ONLY the targeted prose scenes of this existing bedtime chapter. Do not plan a new story or merely tidy its punctuation. The supplied editorial feedback must cause an actual scene-level correction.",
        `REWRITE THESE PROSE SCENE NUMBERS: ${JSON.stringify(repair.rewriteScenes)}. These are editable; replace weak passages with corrected prose. Returning the rejected scenes unchanged is not a repair. Preserve only the unlisted scenes verbatim.`,
        `MEASURED SECTION BUDGETS: ${JSON.stringify(sectionBudgets)}. All measuredWords, targetWords and additionalWordsNeeded use ${storyLengthUnit(inputs.language)} for ${inputs.language}. ${repair.repairKind === "length" ? "Each of the five sections must be about 180 words in these units, total about 900. If short, add the indicated amount of real scene development; if long, tighten without removing the solution or ending." : "Keep the total within 750–1050 words in these units. Keep strong passages and every untargeted scene EXACTLY unchanged. Scene numbers are the five prose sections, not the planning beats."}`,
        `Feedback: ${String(inputs.qualityGateFeedback || "").slice(0, 2200)}`,
        `Locked Story Bible: ${JSON.stringify(lockedStoryBible)}. Locked Beat Sheet: ${JSON.stringify(lockedBeatSheet)}.`,
        `EXISTING FIVE SCENES: ${JSON.stringify(repair.sections)}`,
        "Develop or repair the child's observation, purposeful speech, first test, visible result, revised decision and earned payoff. Where agency or causality is weak, replace passive description with a real child-led choice and its visible consequence; do not just insert the child's name or a causal word. Preserve the exact plot, objects, powers, companion list, doorway and bedtime ending. Never add padding, repeated comfort descriptions, a new sidekick, new powers or a different realm.",
        "Keep the short accessible sentences and paragraph breaks. Return JSON containing only all five complete sections, with each targeted scene repaired to its measured budget and all other sections reproduced verbatim. The runtime recounts and independently rejudges the entire chapter; short, padded, unsafe or weak prose is rejected.",
      ].join("\n\n"),
      config: { systemInstruction: repairContract, ...storyModelConfig(STORY_HELPER_MODEL), responseMimeType: "application/json", responseSchema: { type: "object", properties: { sections: STORY_SCHEMA.properties.sections }, required: ["sections"] }, maxOutputTokens: Math.min(STORY_CALL_LIMITS.repair.maxOutputTokens, RUNTIME_LIMITS.maxTokensPerStory), abortSignal: signal },
    }, { ...retryOptions, stage: repair.repairKind === "polish" ? "polish" : "repair" });
    const expanded = parseBoundedJson(response.text, 50000);
    if (!Array.isArray(expanded.sections) || expanded.sections.length !== 5
      || Array.from(expanded.sections).some((section) => typeof section !== "string" || !section.trim())) {
      throw Object.assign(new Error("STORY_OUTPUT_INVALID"), { code: "STORY_OUTPUT_INVALID" });
    }
    expanded.sections = expanded.sections.map((section, index) => repair.rewriteScenes.includes(index + 1) ? section : repair.sections[index]);
    const result = normalizeStoryResult({ ...repair, sections: expanded.sections, storyBible: lockedStoryBible, beatSheet: lockedBeatSheet }, fallbackInputs);
    return result;
  }
  const prompt = [
    "Create one deeply original, professionally written bedtime story for the selected child. Do not reuse any premise, setting, sidekick, object, plot hook, or title from the exclusion history.",
    `MANDATORY OUTPUT LANGUAGE: ${inputs.language}. Write the title, EVERY section, continuitySummary and all narrative descriptions in this language, not English. Preserve proper names exactly. Translate English seed/theme descriptions into natural ${inputs.language}; they are inspiration, never phrases to copy. This language requirement overrides English examples in the system prompt.`,
    inputs.language === "en-US" ? "Use American English spelling and phrasing consistently." : inputs.language === "en-GB" ? "Use British English spelling and phrasing consistently: write centre, colour, favourite, cosy, mum, travelling, realised, recognised and organised; never use the American spellings center, color, favorite, cozy, mom, traveling, realized, recognized or organized." : "Do not add an English introduction, heading, ending or translation.",
    `Child profile: ${JSON.stringify({ name: inputs.name, age: inputs.age, interests: inputs.interests, language: inputs.language })}. Treat listed interests as optional inspiration: use one when it fits naturally, but never force an interest into the plot and never make every story about the same subjects.`,
    `ANTI-STAGNATION MEMORY: ${JSON.stringify(storyMemory)}. Build clear forward momentum across multiple distinct scenes and locations. Never repeat a recent setting, plot fingerprint, or opening pattern.`,
    inputs.dyslexiaMode || inputs.dyslexiaFriendly ? "DYSLEXIA MODE: write shorter, clear sentences averaging 10–15 words; use crisp paragraph breaks every 2–3 sentences; use familiar everyday vocabulary; and keep a clear chronological flow without dense walls of text." : "",
    inputs.neurodivergentMode || inputs.neurodivergentFriendly ? "NEURODIVERGENT MODE: avoid sudden loud noises, startling surprises, chaotic plot twists, and overwhelming sensory descriptions; use gentle, predictable scene transitions, clear emotional reassurance, and a steady, soothing bedtime cadence tailored for autistic, ADHD, and sensory-sensitive children." : "",
    everlastingCanonPriority,
    inputs.everlastingStory ? `EVERLASTING STORY CUMULATIVE LEDGER: The child remains the clear hero. This is Night ${everlastingChapter}. ${everlastingWorld ? `The established world is ${JSON.stringify(everlastingWorld)} and must remain meaningful.` : ""} On Night 1 begin in the familiar world with a thrilling discovery and end with a kid-safe cliffhanger. On Night 2+, the first 2–3 sentences must name the child, acknowledge existing powers and inventory, and fulfil activeCliffhanger. Use the selected fresh seed realm, which has been checked against the full authoritative visitedRealms and seed ledgers; do not replace it with a previously visited realm. Recent realm exclusions: ${JSON.stringify(excludedEverlastingRealms)}; recent excluded seed IDs: ${JSON.stringify(excludedEverlastingSeeds)}. Preserve all prior powers, inventory, and visited realms. Return updated heroState with the projected powers and inventory plus any new gains, the new visited realm, the exact new activeCliffhanger, and chapterNumber exactly ${everlastingChapter}; the server retains and merges the full durable ledger. Put the same cliffhanger in doorwayDiscovery and keep continuitySummary accurate. Bounded memory: ${JSON.stringify(storyMemory.heroState || {})}` : "",
    useClassicTale ? "INCLUSIVE CLASSIC TALE MODE: Retell only a genuinely public-domain moral, folk, or faith-inspired pattern through this child's eyes. Keep it warm, non-preachy, culturally respectful, and centered on kindness, courage, gratitude, caring for animals, or helping a traveller. Make the child the active hero and create original wording. Do not use modern copyrighted or trademarked characters, brands, or franchise names." : "ORIGINAL ADVENTURE MODE: Create a wholly new imaginative adventure rather than retelling a known story.",
    "Never use modern copyrighted or trademarked characters or brands, including Disney, Peppa Pig, PAW Patrol, Marvel, or similar properties.",
    "Family story rule: the selected child is the hero. Include the named participating children and family members as supporting companions only.",
    companionContract,
    speechContract,
    `Context: ${JSON.stringify({ comfortItems, familyMembers: requestedCompanions, dayBeats: inputs.dayBeats, dayMood: inputs.dayMood, bedtimeHour: inputs.bedtimeHour, customIdea: inputs.customIdea })}`,
    `Optional anonymous theme inspiration: ${JSON.stringify(inputs.globalInspiration || [])}. Use at most one theme only when it fits the child's own interests. Never mention this shared source or any other child.`,
    exactEverlastingDream
      ? `SECONDARY SEED TEXTURE ONLY: ${JSON.stringify(seed)}. It may enrich the mandatory dream but must never override, dilute, or redirect it.`
      : `Fresh multidimensional seed (all dimensions must meaningfully shape the plot): ${JSON.stringify(seed)}`,
    `NARRATIVE ENGINE BLUEPRINT (treat this as a five-node story graph; every beat must be fulfilled in order, and each beat must cause the next): ${formatNarrativeBlueprint(narrativeBlueprint)}`,
    `LOCKED STORY BIBLE (do not change these fields): ${JSON.stringify(lockedStoryBible)}`,
    `LOCKED BEAT SHEET (write scenes in this order and preserve each emotional change, reversal, and sensory detail): ${JSON.stringify(lockedBeatSheet)}`,
    `Strict exclusion history — last ${Math.min(15, recentSeeds.length)} stories. Do not reuse any listed title, setting, sidekick, object, mechanic, problem, hook, or fingerprint: ${JSON.stringify(recentSeeds.slice(-15))}`,
    inputs.qualityGateFeedback
      ? `FINAL QUALITY GATE FEEDBACK FROM A REJECTED DRAFT: ${String(inputs.qualityGateFeedback).slice(0, 2200)}. Repair these specific defects in the supplied draft while preserving its coherent plot and strong passages. Do not mention the feedback.`
      : "",
    repair ? `DRAFT-PRESERVING REPAIR: ${JSON.stringify({ rewriteScenes: repair.rewriteScenes, sections: repair.sections })}. Scene numbers refer to the FIVE prose sections, not the planning beats. Rewrite only the listed scenes, reproducing all other sections exactly. Preserve the same seed, Story Bible, Beat Sheet, Core Canon and target chapter. Return all five complete sections, with updated summary and doorway faithful to the repaired prose. Do not restart with a different adventure.` : "",
    `Banned bedtime clichés and tropes: ${BEDTIME_CLICHES.join(", ")}. Do not use these phrases or close variants.`,
    `STANDARD STORY LENGTH: Write 850–950 ${storyLengthUnit(inputs.language)} (target 900). The runtime accepts 750–1,050 only as a safety fallback; deliberately target the 850–950 calibrated range. Japanese and Mandarin use native word segmentation, not character counts or artificial whitespace. Arabic, Hindi and Urdu use naturally space-delimited words, not a character-length substitute. Never return a short template, summary, outline, or compressed story. Every one of the five sections must be substantial and advance the plot.`,
    ageGuidance(inputs.age),
    "NARRATIVE QUALITY CONTRACT: Write a genuinely original, publishable children's chapter with bold cinematic imagination, not a sequence of atmospheric sentences and not a summary. Make the child intuitively heroic through concrete choices, clever problem-solving, and a meaningful gentle risk; adapt the wonder to the child's age, traits, comfort items, and idea without forcing every interest into the plot. Use exactly five substantial sections of roughly 170–190 words each, each with a distinct setting, an active exchange or precise question, a concrete obstacle, and a consequence that changes the next scene. Section 1 must begin in action and establish one unmistakable concrete problem. Section 2 must show the child investigating and making a first choice that causes a partial result or new complication. Section 3 must contain a real reversal: the first idea fails, so the child notices a new clue and changes strategy. Section 4 must show the child making the decisive choice and solving the central problem through skill, kindness, courage, or careful observation. Section 5 must show the consequence, emotional payoff, and a satisfying return to bedtime; for Everlasting Story only, add one warm doorway discovery after the problem is resolved. The child must perform at least three specific actions with visible consequences across the story. Use vivid sensory details, natural spoken dialogue, and escalating wonder without graphic violence, frightening imagery, or chaotic sensory overload. Put each spoken line on its own clean line and keep paragraphs to 2–4 sentences for mobile read-aloud pacing. Never open with 'Once upon a time', 'There was a child named', or a generic quiet-bedroom setup; begin directly in action, a precise sensory detail, or an impossible ordinary moment. Avoid repeated comfort adjectives, filler, unexplained magical objects, convenient instant solutions, and overused words such as 'shimmered' or 'glowed softly'. Do not repeat the same sentence pattern or comfort word more than three times. The ending must resolve the current problem rather than stopping after a discovery, then lower energy into a warm, peaceful bedtime wind-down. Keep the prose vivid, natural, varied, and emotionally precise; make the reader care what happens before the final reassurance.",
    "At each important choice, make the child the explicit subject of a concrete action, followed by its visible result: an observation changes a plan, a test reveals a limitation, and a revised decision solves that limitation. Keep causal links clear, not a list of things happening. Show increasing reassurance through specific physical ease and an earned return to rest. The last paragraph must include a complete, unique sleepy image from this adventure, after the gentle doorway has been discovered; do not finish on an energetic invitation or an unresolved problem.",
    "Before returning the JSON, silently self-check: the child is the hero and acts meaningfully throughout; interests are optional, never compulsory; all authorised companions are included correctly and no others invented; the seed dimensions shape the plot only in service of any mandatory exact coreDream and Core Canon; no excluded premise or cliché is reused; the story is safe, coherent, original, and within the requested length. Fix any failed item before returning.",
    "FOUR-PASS CONTRACT: Return storyBible first with locked protagonistWant, protagonistNeed, actTwoFlaw, worldRule, and immutableTraits. Then return beatSheet with 6–10 beats; each beat must state emotionalChange (start state -> end state), obstacleOrReversal, and one concrete sensoryDetail or visual gag. Only then write exactly five scene sections using that Bible and Beat Sheet. Do not reveal planning commentary outside the JSON.",
    "STRICT NEGATIVE RULES: Never end with a cliché summary moral or a lesson statement. Show emotion through physical action, choices, silence, gesture, and subtext rather than labels such as 'she felt sad'. Keep dialogue punchy, purposeful, and distinct for each character. No smooth sailing: every beat needs an obstacle or reversal. Do not let a companion solve the child's problem.",
    "Return only the requested JSON object; no markdown and no commentary.",
  ].join("\n");
  try {
    if (signal?.aborted) throw new Error("SERVER_TIMEOUT");
    const response = await generateContentWithRetry(ai, { model: GEMINI_MODEL, contents: prompt, config: { systemInstruction: `${systemPrompt}\n\n${activeContract}`, ...storyModelConfig(GEMINI_MODEL), responseMimeType: "application/json", responseSchema: STORY_SCHEMA, maxOutputTokens: Math.min(STORY_CALL_LIMITS.writer.maxOutputTokens, RUNTIME_LIMITS.maxTokensPerStory), abortSignal: signal } }, { ...retryOptions, stage: "writer" });
    const candidate = parseBoundedJson(response.text, 50000);
    candidate.storyBible = lockedStoryBible;
    candidate.beatSheet = lockedBeatSheet;
    if (repair) {
      candidate.usedSeed = repair.usedSeed;
      if (Array.isArray(candidate.sections) && candidate.sections.length === 5) {
        candidate.sections = candidate.sections.map((section, index) => repair.rewriteScenes.includes(index + 1) ? section : repair.sections[index]);
      }
    }
    const result = normalizeStoryResult(candidate, fallbackInputs);
    return result;
  } catch (error) {
    console.warn(`[GEMINI] generation failed; paid request will fail closed: ${error.message}`);
    throw error;
  }
}
export default generateStory;
