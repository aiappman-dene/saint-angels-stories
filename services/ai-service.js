/**
 * Saint Angels Stories story generation through Google's unified GenAI SDK.
 * Returns a validated structured story contract; failures are always fail-closed.
 */
import { normalizeContentLanguage, isEnglishContent, hasEnglishLeak, hasExpectedScript } from "../public/modules/story-locale.js";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";
import { STORY_CALL_LIMITS, storyModelConfig } from "../config/story-budget.js";
import { createVertexClient, isVertexConfigured } from "./genai-client.js";
import { createNarrativeBlueprint, formatNarrativeBlueprint, validateNarrativeBlueprint, createStorySectionBudgets, normalizeChapterSummary, storyLengthUnit } from "./narrative-engine.js";
import { STORY_BIBLE_SCHEMA, BEAT_SHEET_SCHEMA, normalizeStoryBible, normalizeBeatSheet, validateCohesivePlan, authorizedCohesionContract, hasExplicitSoloRequest, STORY_GEMINI_MODEL, STORY_HELPER_MODEL } from "./story-quality-passes.js";
import { requestedStoryCompanions } from "./localized-story-quality.js";
import { buildStoryMemoryContext, normalizeCoreCanon, normalizeHeroState } from "./story-memory.js";
import { DREAM_SEED_BANK } from "./dream-seed-bank.js";
import { generateContentWithRetry, providerDeadline } from "./provider-retry.js";
import { DREAMBRAIN_POLICY_VERSION, buildDreamAdventure, formatDreamAdventure } from "../public/modules/dreambrain.js";

export const GEMINI_MODEL = STORY_GEMINI_MODEL;
export const DREAMBRAIN_SYSTEM_PROMPT = "Saint Angels Stories Dreambrain: write a bold, original, child-led adventure, not babyish reassurance or object-repair filler. Preserve the exact requested dream, authorised companions and permanent canon. Use a coherent goal, meaningful opposition, a reversal and a clever earned victory. Ground supplied lore accurately; distinguish legends from real facts. Keep all action age-appropriate, non-graphic and non-injuring. Resolve tonight's quest, then settle safely into sleep.";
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
    "a new spell works only when the hero chooses its purpose clearly",
    "a flying cloak can carry the hero but must rest between flights",
    "a shield turns a harmless magical challenge into a colourful surprise",
    "a treasure map reveals its next destination after a brave choice",
    "a shrinking spell changes the route but cannot solve the whole quest",
    "a knight's enchanted armour answers courage rather than brute force",
    "a castle changes shape when the hero discovers its hidden rule",
    "a borrowed dragon power lasts for only three purposeful uses",
    "a cloud bridge appears beneath steps taken with a clear plan",
    "a pirate ship sails through the sky when its captain chooses a star",
    "a moon gate opens only after the hero earns its silver emblem",
    "a golden key can open one destination and must be chosen wisely",
    "an enchanted tournament tests different skills in each round",
    "a playful illusion reveals a surprising route past an obstacle",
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
    "the hero must earn a treasure guarded by three different magical challenges",
    "a rival changes the rules of a friendly flying tournament midway through",
    "the hero must reach a hidden castle before its moon gate closes",
    "a newly learned power produces a funny surprise instead of the intended spell",
    "the hero must recover a royal banner from a moving maze of clouds",
    "a treasure island moves to a new place whenever the hero approaches",
    "the hero's first plan unlocks a more interesting challenge rather than the prize",
    "an enchanted crown can be won only by combining courage with a clever new skill",
    "the hero must choose which of two magical routes will reach the final challenge",
    "a legendary reward requires an imaginative solution after the obvious approach fails",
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
    "by using a newly learned power creatively within its established limit",
    "by making a brave choice that turns an earlier mistake into an advantage",
    "by combining two already established skills in a surprising way",
    "by outsmarting the final challenge without hurting anyone",
    "by spotting the world's hidden rule and taking a purposeful magical action",
    "by choosing a clever route that earns the treasure rather than receiving a gift",
    "by winning the friendly contest through skill and fair play",
    "by completing the quest personally and enjoying a specific earned reward",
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

function seedFromDreamAdventure(adventure, primaryDream = "") {
  return {
    seedId: adventure.seedId, category: adventure.category, setting: adventure.cohesion?.primaryWorld || adventure.setting,
    mechanic: adventure.worldRule, problem: primaryDream || adventure.coreAdventure,
    resolution: adventure.victory, sidekick: adventure.cohesion ? "only chosen authorised world-native cast; explicit solo and parent exclusions override" : "none unless explicitly requested",
    sensoryDetail: "one vivid, purposeful detail of the selected world", hook: adventure.twist,
    plotFingerprint: hashText([adventure.seedId, primaryDream, adventure.twist, adventure.victory].join("|")),
  };
}

function currentChapterDream(inputs, originalDream) {
  const wish = String(inputs.customIdea || inputs.childWish || "").trim();
  // A routine continuation carries the bounded original dream, not a new wish.
  return inputs.everlastingStory === true && wish && wish !== originalDream
    && wish !== originalDream.slice(0, 200) ? wish : originalDream;
}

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
  const authoritativeCanon = normalizeCoreCanon(inputs.coreCanon || inputs.storyMemory?.coreCanon || inputs.heroState?.coreCanon || inputs.storyMemory?.heroState?.coreCanon, { name: inputs.name }, inputs.coreDream);
  const originalDream = String((inputs.everlastingStory === true && authoritativeCanon.coreDream) || inputs.coreDream || inputs.customIdea || inputs.childWish || "").trim();
  const primaryGoal = currentChapterDream(inputs, originalDream);
  const base = inputs.dreamAdventure ? seedFromDreamAdventure(inputs.dreamAdventure, primaryGoal) : inputs.seed || seedFromDreamAdventure(buildDreamAdventure({
    customDream: inputs.coreDream || inputs.customIdea || inputs.childWish || "", age: Number(inputs.age),
    usedSeedIds: inputs.usedSeedIds || [], recentRealms: inputs.recentRealms || [],
  }));
  // Preserve the exact meaningful discovery, not a generic/truncated seed label.
  const doorwayDiscovery = String(result.doorwayDiscovery || result.heroState?.activeCliffhanger || "").trim();
  if (inputs.everlastingStory === true && !doorwayDiscovery) return fail();
  const previousHero = inputs.heroState || inputs.storyMemory?.heroState || {};
  const actualRealm = inputs.dreamAdventure ? String(inputs.dreamAdventure.cohesion?.primaryWorld || inputs.dreamAdventure.setting || base.setting).trim() : cleanSeed(seed.setting, base.setting);
  const actualSeedId = inputs.dreamAdventure ? cleanSeed(base.seedId, "") : cleanSeed(seed.seedId, base.seedId);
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
  if (doorwayDiscovery) heroState.activeCliffhanger = doorwayDiscovery;
  return { language, title: cleanSeed(result.title, ""), storyBible: normalizeStoryBible(result.storyBible), beatSheet: normalizeBeatSheet(result.beatSheet), sections, continuitySummary: summary, doorwayDiscovery, heroState, coreCanon: authoritativeCanon,
    storyPolicyVersion: DREAMBRAIN_POLICY_VERSION, dreamAdventure: inputs.dreamAdventure || null, usedSeed: {
    seedId: actualSeedId, category: inputs.dreamAdventure ? cleanSeed(base.category, "") : cleanSeed(seed.category, base.category), setting: actualRealm, sidekick: cleanSeed(seed.sidekick, base.sidekick), hook: cleanSeed(seed.hook, base.hook), mechanic: cleanSeed(seed.mechanic, base.mechanic),
    problem: inputs.dreamAdventure ? String(primaryGoal || inputs.dreamAdventure.primaryDream || base.problem).trim() : cleanSeed(seed.problem, base.problem), sensoryDetail: cleanSeed(seed.sensoryDetail, base.sensoryDetail), resolution: cleanSeed(seed.resolution, base.resolution), plotFingerprint: cleanSeed(seed.plotFingerprint, base.plotFingerprint),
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
  const requestedDream = String(inputs.coreDream || inputs.customIdea || inputs.childWish || "").trim();
  const authoritativeCanon = normalizeCoreCanon(inputs.coreCanon || inputs.storyMemory?.coreCanon || fullHeroState.coreCanon, { name: inputs.name }, requestedDream);
  const exactEverlastingDream = inputs.everlastingStory === true ? authoritativeCanon.coreDream : requestedDream;
  const activeDream = currentChapterDream(inputs, exactEverlastingDream);
  const nightlyExpansion = activeDream !== exactEverlastingDream ? activeDream : "";
  const everlastingWorld = String(inputs.currentWorld || "").trim();
  const establishedCohesion = inputs.storyMemory?.everlastingThread?.cohesion || inputs.storyMemory?.cohesion;
  const everlastingChapter = Number(inputs.chapterNumber || Number(fullHeroState.chapterNumber || 0) + 1);
  const normalizedFullHero = normalizeHeroState(fullHeroState, { coreCanon: authoritativeCanon });
  const allExcludedRealms = [...new Set([...(Array.isArray(inputs.recentRealms) ? inputs.recentRealms : []), ...normalizedFullHero.recentRealms])];
  const allExcludedSeeds = [...new Set([...(Array.isArray(inputs.usedSeedIds) ? inputs.usedSeedIds : []), ...normalizedFullHero.usedSeedIds])];
  // Full ledgers are consulted locally; only bounded projections reach Gemini.
  const excludedEverlastingRealms = allExcludedRealms.slice(-8);
  const excludedEverlastingSeeds = allExcludedSeeds.slice(-32);
  const repair = inputs.qualityRepair;
  const requestedCompanions = requestedStoryCompanions({ ...inputs, coreCanon: authoritativeCanon });
  const legacyRepairAdventure = repair?.usedSeed ? {
    seedId: repair.usedSeed.seedId, category: repair.usedSeed.category, setting: repair.usedSeed.setting,
    primaryDream: activeDream, coreAdventure: repair.usedSeed.problem,
    worldRule: repair.usedSeed.mechanic, twist: repair.usedSeed.hook, victory: repair.usedSeed.resolution,
  } : null;
  const selectedAdventure = repair?.dreamAdventure || inputs.dreamAdventure || legacyRepairAdventure || buildDreamAdventure({ customDream: activeDream, age: inputs.age,
    usedSeedIds: [...allExcludedSeeds, ...recentSeeds.map(item => item?.seedId).filter(Boolean)],
    recentRealms: allExcludedRealms, visitedRealms: normalizedFullHero.visitedRealms,
    currentWorld: establishedCohesion?.primaryWorld ? { primaryWorld: establishedCohesion.primaryWorld, route: establishedCohesion.route } : everlastingWorld,
    supportingCast: establishedCohesion?.supportingCast, requestedCompanions,
    recycledConcepts: inputs.verifiedDreamConcepts || [] });
  const cohesion = authorizedCohesionContract({ ...inputs, requestedCompanions, cohesion: repair?.dreamAdventure?.cohesion || inputs.cohesion || selectedAdventure.cohesion }, selectedAdventure);
  const dreamAdventure = cohesion ? { ...selectedAdventure, cohesion } : selectedAdventure;
  const primaryGoal = activeDream || dreamAdventure.primaryDream || dreamAdventure.coreAdventure;
  const selectedSeed = seedFromDreamAdventure(dreamAdventure, primaryGoal);
  const seed = repair?.usedSeed ? { ...repair.usedSeed, seedId: selectedSeed.seedId, category: selectedSeed.category, setting: selectedSeed.setting } : selectedSeed;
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
    coreDream: exactEverlastingDream,
    seed,
    language: inputs.language,
    everlastingStory: inputs.everlastingStory === true,
  });
  const comfortItems = inputs.familyMagic?.comfortItems || inputs.comfortItems || [];
  const companionContract = cohesion
    ? `COMPANION CONTRACT (HARD BAN): Requested companions: ${JSON.stringify(requestedCompanions)}. Permitted genre-native fictional living cast: ${JSON.stringify(cohesion.supportingCast)}. Select at least one permitted living character who matters to this mission unless explicit solo overrides or parent exclusions remove all cast; do not force every candidate into the story. Introduce each chosen character by name, role and motive before acting; let meaningful dialogue change a child's decision. Never invent an unrequested sibling, real person or rescuer. Explicit solo=${hasExplicitSoloRequest(inputs)} overrides accompanying helpers; parent exclusions override all cast. Interests do not authorise unrelated sidekicks. The child remains the decisive solver.`
    : `COMPANION CONTRACT (HARD BAN): The child is the solo hero by default. The only permitted companions are exactly ${JSON.stringify(requestedCompanions)}. Companions are accompanying helpers; never add an unrequested sibling, animal sidekick, guide or rescuer. A plot-relevant fantasy opponent, dragon guarding the requested treasure, or tournament rival is not an accompanying helper; introduce its role clearly and never let it solve the child's quest. Interests do not authorise extra companions. Requested companions are introduced before acting; the child makes the decisive choices.`;
  const speechContract = requestedCompanions.length || cohesion?.supportingCast.length
    ? "SPOKEN DIALOGUE: Use short, purposeful exchanges with the authorised companions; the child asks, decides and solves. Put each spoken line in paired quotation marks on its own line."
    : "SOLO SPOKEN DIALOGUE: Use brief, lively child-specific speech, including exchanges with a clearly introduced quest opponent when relevant. Never invent an accompanying helper or rescuer to supply dialogue. Prefer concrete action and playful wit over repeated self-directed questions; paired spoken lines stand alone.";
  const everlastingCanonPriority = inputs.everlastingStory === true
    ? `MANDATORY EXACT coreDream / CORE CANON PRIORITY: ${JSON.stringify(storyMemory.coreCanon)}. Exact primary coreDream: ${JSON.stringify(exactEverlastingDream)}. Preserve this Core Canon, including heroIdentity, keyPowers, coreItems, and coreCompanions, in the locked planning and every prose section. This exact dream or role must drive the central plot, choices, obstacles, and payoff tonight. Never replace, dilute, or redirect it with an unrelated random seed, interest, classic tale, or setting. All seed dimensions and the narrative blueprint are secondary texture only and must serve the Core Canon. Include the canon coreCompanions as supporting companions; they never replace the child as hero or solve the central problem.`
    : exactEverlastingDream ? `MANDATORY REQUESTED ADVENTURE: ${JSON.stringify(exactEverlastingDream)}. Deliver this exact role, main challenge and reward in the Story Bible, beats and prose. A requested wizard must practise and use magic; a requested knight must undertake a heroic quest; a requested dragon challenge and gold must genuinely feature. Never substitute fixing an object or arranging clues for the requested adventure. Seed dimensions are optional supporting texture, never a competing plot.` : "";
  const useClassicTale = !cohesion && inputs.everlastingStory !== true && !exactEverlastingDream && inputs.includeClassicTales !== false && Math.random() < 0.2;
  const fallbackInputs = { ...inputs, coreCanon: authoritativeCanon, heroState: normalizedFullHero, seed, catalyst: seed.setting, comfortItems, recentSeeds, dreamAdventure };
  if (!isVertexConfigured()) {
    throw Object.assign(new Error("VERTEX_AI_UNAVAILABLE"), { code: "VERTEX_AI_UNAVAILABLE" });
  }
  const ai = createVertexClient();
  const activeContractRules = [
    "CURRENT STRUCTURED STORY CONTRACT: These current request-specific rules resolve conflicting older framework examples, lengths and companion suggestions. The safety gate and minimum quality 8/10 remain mandatory.",
    `Write for ${inputs.name}, age ${inputs.age}, in ${inputs.language}. ${ageGuidance(inputs.age)}`,
    `Write five complete prose scenes, about 170–190 ${storyLengthUnit(inputs.language)} each, total target 850–950; accepted range 750–1050 using the same locale-aware word count. Do not insert unnatural spaces into Japanese or Mandarin. Each section contains short paragraphs separated by double newlines, never a single 180-word paragraph. Spoken lines stand alone in paired locale quotes, including Japanese 「」 or 『』.`,
    `Continuity summary: at most 60 ${storyLengthUnit(inputs.language)} in ${inputs.language}, in up to three complete sentences. This is only tonight's compact chapter digest; do not replace or shorten immutable Core Canon or the cumulative rolling ledger.`,
    companionContract, speechContract, everlastingCanonPriority,
    nightlyExpansion ? `NEW NIGHTLY WISH: ${JSON.stringify(nightlyExpansion)} is tonight's exact primary goal. Expand the established world to fulfil it while retaining original Core Canon ${JSON.stringify(storyMemory.coreCanon)} as identity, powers, items and companions. This chapter-specific goal overrides any instruction to repeat the original quest, never the safety rules or permanent identity.` : "",
    `AUTHORITATIVE COHESION: ${JSON.stringify(cohesion)}. Exact primary goal: ${JSON.stringify(primaryGoal)}. Preserve ONE selected primary world, the ordered route of at least three physically connected places, the causal rule and only chosen authorised cast in the Bible, beats, writer, repair and polish. All interests/custom details serve this mission; never become a random interest checklist or independent mini-puzzles. No whole-plot static empty-room dials/buttons/household-object fiddling. An established clock, button or prop is allowed when legitimately necessary to the mission; no arbitrary object can change the plot without an earlier rule and consequence.`,
    inputs.everlastingStory === true ? `EVERLASTING CONTINUATION: This is exactly Night ${everlastingChapter}. Begin in the established world ${JSON.stringify(everlastingWorld)} when supplied. For Night 2 onward, fulfil the previous doorway ${JSON.stringify(normalizedFullHero.activeCliffhanger)} in the opening, naturally retaining existing powers and items ${JSON.stringify(storyMemory.heroState)}. Then travel onward into the selected fresh realm ${JSON.stringify(seed.setting)} without erasing the established world or inventing a different chapter. End with one safe doorway for the next night, followed by rest.` : "",
    "ADVENTURE PROMISE: One compelling quest: exciting goal, role-appropriate powers or skills, playful humour, reversal and earned treasure, achievement or discovery. Respect the requested genre; sport need not include magic. Scenes 1-3 and most of scene 4 build momentum; win near the three-quarter point, then use the final quarter for payoff and sleepy landing. No whole-plot object sorting, control repairs or repeated reassurance. Sleepy mode softens intensity, not imagination; accessibility simplifies delivery, not ambition.",
    "PACING: About 75% vivid adventure and an approximately 200-word calm wind-down. Near the three-quarter victory, resolve tonight's mission, then reveal one specific meaningful child-safe next-night discovery BEFORE the calm wind-down. Persist that exact discovery in doorwayDiscovery and heroState.activeCliffhanger. No dangling danger or generic glowing door. Spend the last approximately 200 words enjoying the earned payoff, returning safely and gradually settling; end with rest, not another hook. Standalone adventures are complete without a forced sequel. No babyish sparkly/cuddly fluff unless requested. Parent gentleOnly and avoidTopics always override intensity.",
    `PARENT SAFETY: ${JSON.stringify(inputs.safetyPreferences || {})}. Honour every avoided topic; gentleOnly lowers intensity, never erases imagination.`,
    "Start with the child's action and obstacle. A first attempt reveals a limitation; a revised strategy earns the solution. Show actual results. No convenient rescuer or unexplained instant magic.",
    `Show ${inputs.name} making at least three distinct purposeful choices in narration, not just watching or proposing actions. Name the child naturally at key decisions: choose a route, cast a limited spell, dodge an obstacle or outsmart a rival. Show each visible consequence changing the next choice and connected location. Causality is meaning, not a quota of English words such as 'so'.`,
    "Show emotion through action and purposeful sensory detail, not comfort adjectives. Resolve the quest before any Everlasting doorway, then end with a unique story-specific sleeping image. The last paragraph is restful and complete, never an invitation to rush onward.",
    "Do not repeat calm, quiet, soft, gentle, peaceful, still, warm, glow or moonlight four times. Replace repetitive reassurance with specific physical ease, a purposeful detail or an earned moment of rest, not a synonym-swapped comfort adjective.",
    "FANTASY SAFETY: Age-appropriate dragon contests or magical duels use protective spells, tricks and a non-injuring victory. No gore, injury, cruelty, lethal weapons, terrifying threats or unresolved danger. Ages 2-4 use playful challenges, not combat. Never target real people or groups; honour parent avoidTopics and sensory preferences.",
    inputs.dyslexiaMode || inputs.dyslexiaFriendly ? "DYSLEXIA MODE: Most sentences average 10–15 words, with brief dialogue permitted. Use crisp paragraph breaks every 2–3 sentences, familiar everyday vocabulary, and clear chronological flow. Avoid long multi-clause sentences, abstract technical words and dense prose." : "Vary sentence rhythm with clear, age-appropriate phrasing.",
    inputs.neurodivergentMode || inputs.neurodivergentFriendly ? "NEURODIVERGENT MODE: Avoid sudden loud noises, startling surprises, chaotic plot twists and overwhelming sensory descriptions. Use predictable transitions, explicit gentle reassurance and a steady soothing cadence tailored for autistic, ADHD, and sensory-sensitive children." : "",
    "Interests are optional; an explicit requested adventure and Everlasting permanent canon are mandatory. Use confident, lively storytelling, not babyish or sugary narration. Return only the schema JSON, never a template, moral summary or planning commentary in the prose.",
  ].filter(Boolean);
  const activeContract = activeContractRules.join("\n");
  // These two dynamic contracts already occur verbatim in writer contents.
  // Keep every rule, but do not pay the conservative byte bound twice for the
  // same companion list / exact canon. Planning and repair retain the full set.
  const writerContract = activeContractRules.filter(rule => rule !== companionContract && rule !== everlastingCanonPriority).join("\n");
  const planningPrompt = [
    DREAMBRAIN_SYSTEM_PROMPT,
    "Create the locked planning JSON for a Saint Angels Stories bedtime chapter. Do not write prose or dialogue.",
    activeContract,
    `ADVENTURE + LORE: ${formatDreamAdventure(dreamAdventure)}. Use only a compatible authentic fact; legends such as Atlantis are fiction, not proven history. The child acts on the knowledge rather than receiving a lecture.`,
    `Child: ${JSON.stringify({ name: inputs.name, age: inputs.age, interests: inputs.interests, language: inputs.language })}`,
    everlastingCanonPriority,
    `${exactEverlastingDream ? "SECONDARY SEED TEXTURE ONLY" : "Adventure inspiration"}: ${JSON.stringify(seed)}`,
    `Request context: ${JSON.stringify({ mode: inputs.mode, storyType: inputs.storyType, customIdea: inputs.customIdea, coreDream: exactEverlastingDream, coreCanon: storyMemory.coreCanon, recentChapters: storyMemory.recentChapters, rollingSummary: storyMemory.rollingSummary, currentWorld: everlastingWorld, chapterNumber: everlastingChapter, recentRealms: excludedEverlastingRealms, usedSeedIds: excludedEverlastingSeeds, heroState: storyMemory.heroState, requestedCompanions, seriesContext: inputs.seriesContext, childWish: inputs.childWish, dayBeats: inputs.dayBeats, dayMood: inputs.dayMood, familyMagic: inputs.familyMagic, accessibilityPreferences: inputs.accessibilityPreferences, everlastingStory: inputs.everlastingStory === true, storyMemory })}`,
    companionContract,
    speechContract,
    inputs.everlastingStory ? "This is an Everlasting Story chapter; include one gentle doorway curiosity in the plan." : "This is a complete standalone bedtime story.",
    "The Story Bible must distinguish protagonist want from need, a flaw that causes Act 2 trouble, one limiting world rule and immutable visual/voice traits. Set primaryWorld, primaryGoal (the exact full dream), journeyLocations (the exact route), supportingCast (only chosen permitted characters), causalRule and loreChoice (an accurate supplied fact woven into a child's actual choice; if none is supplied or compatible, state that and never invent a factual claim). Use contract world/route/cast/rule labels exactly in planning metadata, translating naturally only in prose. The Beat Sheet has 6–10 beats; each needs emotional change, obstacle/reversal, sensory detail, location from the locked route, concrete childAction and visible consequence. causedBy is the previous beat's 1-based index, first=0. Visit at least three places in connected order; the previous result must necessitate the next decision. No causal-word quotas. Return JSON only.",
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
  const planQuality = validateCohesivePlan(lockedStoryBible, lockedBeatSheet, { cohesion, primaryGoal, requestedCompanions, explicitSolo: hasExplicitSoloRequest(inputs) });
  if (!planQuality.passed) throw Object.assign(new Error(`STORY_PLAN_INVALID: ${planQuality.defects.join("; ")}`), { code: "STORY_PLAN_INVALID", defects: planQuality.defects });
  if (repair) {
    const sectionBudgets = createStorySectionBudgets(repair.sections, { language: inputs.language, rewriteScenes: repair.rewriteScenes, repairKind: repair.repairKind });
    const repairContract = [
      DREAMBRAIN_SYSTEM_PROMPT,
      activeContract,
      `ADVENTURE + LORE: ${formatDreamAdventure(dreamAdventure)}. Keep established facts accurate and legends clearly fictional.`,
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
        "Develop or repair the child's observation, purposeful speech, first test, visible result, revised decision and earned payoff. Where agency or cohesion is weak, replace passive description and disconnected prop puzzles with a real child-led choice whose consequence drives the next locked-route scene; do not just insert the child's name or a causal word. Preserve the exact goal, selected world, causal rule, chosen permitted cast, established powers, meaningful discovery and bedtime ending. Introduce chosen living characters with roles/motives before purposeful dialogue. Never add padding, repeated comfort descriptions, an unrelated sidekick, new powers or a different realm. The exact safe discovery belongs immediately after victory, before the approximately 200-word landing.",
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
    "Execute the CURRENT STRUCTURED STORY CONTRACT and locked plan as one original publishable bedtime chapter. Each of the five substantial scenes advances a child-led causal plot; no template, summary or filler.",
    `MANDATORY OUTPUT LANGUAGE: ${inputs.language}. Write the title, EVERY section, continuitySummary and all narrative descriptions in this language, not English. Preserve proper names exactly. Translate English seed/theme descriptions into natural ${inputs.language}; they are inspiration, never phrases to copy. This language requirement overrides English examples in the system prompt.`,
    inputs.language === "en-US" ? "Use American English spelling and phrasing consistently." : inputs.language === "en-GB" ? "Use British English spelling and phrasing consistently: write centre, colour, favourite, cosy, mum, travelling, realised, recognised and organised; never use the American spellings center, color, favorite, cozy, mom, traveling, realized, recognized or organized." : "Do not add an English introduction, heading, ending or translation.",
    `Child profile: ${JSON.stringify({ name: inputs.name, age: inputs.age, interests: inputs.interests, language: inputs.language })}. Interests are optional; personal agency and voice are mandatory.`,
    `ADVENTURE + LORE: ${formatDreamAdventure(dreamAdventure)}. Weave a compatible fact into the child's action; no invented scientific claims or lectures. Clearly distinguish real history/science from fictional Atlantis, time-rifts and legends.`,
    `ANTI-STAGNATION MEMORY: ${JSON.stringify(storyMemory)}. This is the bounded model projection, not permission to erase the full durable ledger.`,
    everlastingCanonPriority,
    inputs.everlastingStory ? `EVERLASTING STORY CUMULATIVE LEDGER: Exactly Night ${everlastingChapter}. Night 1 starts in the familiar world with a kid-safe discovery. Night 2+ opens within 2–3 sentences naming the child, acknowledging existing powers/items and fulfilling the previous activeCliffhanger before onward travel. Use the selected fresh realm already screened against the full local ledgers. Excluded recent realms: ${JSON.stringify(excludedEverlastingRealms)}; seeds: ${JSON.stringify(excludedEverlastingSeeds)}. Return projected powers/inventory plus new gains, the new visited realm, chapterNumber exactly ${everlastingChapter}, and the same safe next doorway in activeCliffhanger and doorwayDiscovery. The server merges all prior durable gains, realms and seeds. Resolve tonight's problem before that doorway; finish with rest, not the hook.` : "",
    useClassicTale ? "INCLUSIVE CLASSIC TALE MODE: Use only a genuinely public-domain moral/folk/faith pattern with original wording, non-preachy cultural respect and the child as hero. Themes may include kindness, courage, gratitude or caring. No modern copyrighted/trademarked characters, brands or franchises." : "ORIGINAL ADVENTURE MODE: Wholly new imaginative adventure, no known story retelling or modern copyrighted/trademarked characters, brands or franchises.",
    companionContract,
    `Context: ${JSON.stringify({ comfortItems, familyMembers: requestedCompanions, dayBeats: inputs.dayBeats, dayMood: inputs.dayMood, bedtimeHour: inputs.bedtimeHour, customIdea: inputs.customIdea })}`,
    `Optional anonymous theme inspiration: ${JSON.stringify(inputs.globalInspiration || [])}. At most one naturally fitting theme; never reveal shared sources or another child.`,
    exactEverlastingDream
      ? `SECONDARY SEED TEXTURE ONLY: ${JSON.stringify(seed)}. It may enrich the mandatory dream but must never override, dilute, or redirect it.`
      : `Fresh adventure inspiration: ${JSON.stringify(seed)}. Select only compatible dimensions for one coherent quest; do not force unrelated mechanics or a checklist of options into the plot.`,
    `NARRATIVE ENGINE BLUEPRINT (five ordered causal nodes; fulfil each subject to the authoritative cohesion world/route/cast/goal): ${formatNarrativeBlueprint(narrativeBlueprint)}`,
    `LOCKED STORY BIBLE (do not change these fields): ${JSON.stringify(lockedStoryBible)}`,
    `LOCKED BEAT SHEET (preserve ordered emotional changes, reversals and sensory details): ${JSON.stringify(lockedBeatSheet)}`,
    `Strict exclusion history: ${JSON.stringify(recentSeeds.slice(-15))}. Never reuse its titles, settings, sidekicks, objects, mechanics, problems, hooks, fingerprints or opening patterns.`,
    inputs.qualityGateFeedback
      ? `FINAL QUALITY GATE FEEDBACK: ${String(inputs.qualityGateFeedback).slice(0, 2200)}. Correct these defects, preserve strong coherent passages, never mention feedback.`
      : "",
    `Banned bedtime clichés and tropes: ${BEDTIME_CLICHES.join(", ")}. Do not use these phrases or close variants.`,
    "Use locale-aware word counts: Japanese/Mandarin native segmentation, Arabic/Hindi/Urdu natural words; no artificial whitespace or character-count substitution. Every scene has a clear connected location, purposeful speech/question, obstacle and visible consequence. Honour the locked five-scene sequence: action/problem; first choice/partial result; reversal/new strategy; decisive child-led solution; earned payoff and sleepy coda. Never finish after discovery without resolution.",
    "Silently check every active safety, quality, length, identity, companion, canon, accessibility, exclusion and ending rule before output; fix failures. Return only schema JSON: locked storyBible, six-to-ten beatSheet entries (each emotionalChange, obstacleOrReversal, sensoryDetail), then exactly five complete sections and accurate metadata. No exposed planning, markdown or commentary.",
  ].join("\n");
  try {
    if (signal?.aborted) throw new Error("SERVER_TIMEOUT");
    // Never append the legacy framework prompt, even if an older caller supplies it.
    const response = await generateContentWithRetry(ai, { model: GEMINI_MODEL, contents: prompt, config: { systemInstruction: `${DREAMBRAIN_SYSTEM_PROMPT}\n\n${writerContract}`, ...storyModelConfig(GEMINI_MODEL), responseMimeType: "application/json", responseSchema: STORY_SCHEMA, maxOutputTokens: Math.min(STORY_CALL_LIMITS.writer.maxOutputTokens, RUNTIME_LIMITS.maxTokensPerStory), abortSignal: signal } }, { ...retryOptions, stage: "writer" });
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
