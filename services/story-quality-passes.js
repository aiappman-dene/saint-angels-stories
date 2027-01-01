import { createVertexClient, isVertexConfigured } from "./genai-client.js";
import { generateContentWithRetry } from "./provider-retry.js";
import { STORY_BUDGET_ENV, STORY_CALL_LIMITS, storyModelConfig } from "../config/story-budget.js";

export const REQUIRED_STORY_MODEL = STORY_BUDGET_ENV.GEMINI_MODEL;
export const STORY_GEMINI_MODEL = process.env.GEMINI_MODEL || REQUIRED_STORY_MODEL;
export const STORY_HELPER_MODEL = process.env.GEMINI_HELPER_MODEL || STORY_BUDGET_ENV.GEMINI_HELPER_MODEL;

const CAST_SCHEMA = { type: "array", maxItems: 6, items: { type: "object", properties: {
  role: { type: "string" }, character: { type: "string" }, motive: { type: "string" },
}, required: ["role", "character", "motive"] } };

export const STORY_BIBLE_SCHEMA = {
  type: "object",
  properties: {
    protagonistWant: { type: "string" },
    protagonistNeed: { type: "string" },
    actTwoFlaw: { type: "string" },
    worldRule: { type: "string" },
    immutableTraits: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 6 },
    primaryWorld: { type: "string" },
    primaryGoal: { type: "string" },
    journeyLocations: { type: "array", items: { type: "string" }, minItems: 3, maxItems: 8 },
    supportingCast: CAST_SCHEMA,
    causalRule: { type: "string" },
    loreChoice: { type: "string" },
    arcPlan: {
      type: "object",
      properties: {
        flawTriggerBeat: { type: "integer", minimum: 1, maximum: 10 },
        changedChoiceBeat: { type: "integer", minimum: 1, maximum: 10 },
        victoryApplicationBeat: { type: "integer", minimum: 1, maximum: 10 },
        flawConsequence: { type: "string" },
        changedChoice: { type: "string" },
        victoryApplication: { type: "string" },
      },
      required: ["flawTriggerBeat", "changedChoiceBeat", "victoryApplicationBeat", "flawConsequence", "changedChoice", "victoryApplication"],
    },
  },
  required: ["protagonistWant", "protagonistNeed", "actTwoFlaw", "worldRule", "immutableTraits", "primaryWorld", "primaryGoal", "journeyLocations", "supportingCast", "causalRule", "loreChoice", "arcPlan"],
};

export const BEAT_SHEET_SCHEMA = {
  type: "array",
  minItems: 6,
  maxItems: 10,
  items: {
    type: "object",
    properties: {
      scene: { type: "integer" },
      emotionalChange: { type: "string" },
      obstacleOrReversal: { type: "string" },
      sensoryDetail: { type: "string" },
      location: { type: "string" },
      childAction: { type: "string" },
      consequence: { type: "string" },
      causedBy: { type: "integer", minimum: 0, maximum: 9 },
    },
    required: ["scene", "emotionalChange", "obstacleOrReversal", "sensoryDetail", "location", "childAction", "consequence", "causedBy"],
  },
};

export const CRITIC_SCHEMA = {
  type: "object",
  properties: {
    stakes: { type: "number", minimum: 1, maximum: 10 },
    pacing: { type: "number", minimum: 1, maximum: 10 },
    emotionalPayoff: { type: "number", minimum: 1, maximum: 10 },
    dialogue: { type: "number", minimum: 1, maximum: 10 },
    originality: { type: "number", minimum: 1, maximum: 10 },
    cohesion: { type: "number", minimum: 1, maximum: 10 },
    plotMomentum: { type: "number", minimum: 1, maximum: 10 },
    weakestScenes: { type: "array", items: { type: "integer" }, minItems: 0, maxItems: 3 },
    specificCritique: { type: "string" },
  },
  required: ["stakes", "pacing", "emotionalPayoff", "dialogue", "originality", "cohesion", "plotMomentum", "weakestScenes", "specificCritique"],
};

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(1, Math.min(10, n)) : 1;
}

export function normalizeStoryBible(value = {}) {
  return {
    protagonistWant: String(value.protagonistWant || "").trim().slice(0, 300),
    protagonistNeed: String(value.protagonistNeed || "").trim().slice(0, 300),
    actTwoFlaw: String(value.actTwoFlaw || "").trim().slice(0, 300),
    worldRule: String(value.worldRule || "").trim().slice(0, 300),
    immutableTraits: (Array.isArray(value.immutableTraits) ? value.immutableTraits : []).map((item) => String(item).trim().slice(0, 120)).filter(Boolean).slice(0, 6),
    ...(Object.hasOwn(value, "primaryWorld") ? {
      primaryWorld: String(value.primaryWorld || "").trim().slice(0, 300),
      // Exact custom dreams are not shortened into a different primary goal.
      primaryGoal: String(value.primaryGoal || "").trim(),
      journeyLocations: (Array.isArray(value.journeyLocations) ? value.journeyLocations : []).map(item => String(item).trim().slice(0, 300)).filter(Boolean).slice(0, 8),
      supportingCast: (Array.isArray(value.supportingCast) ? value.supportingCast : []).slice(0, 6).map(member => ({
        role: String(member?.role || "").trim().slice(0, 120), character: String(member?.character || "").trim().slice(0, 180), motive: String(member?.motive || "").trim().slice(0, 300),
      })),
      causalRule: String(value.causalRule || "").trim().slice(0, 500),
      loreChoice: String(value.loreChoice || "").trim().slice(0, 500),
      ...(value.arcPlan && typeof value.arcPlan === "object" ? { arcPlan: {
        flawTriggerBeat: value.arcPlan.flawTriggerBeat,
        changedChoiceBeat: value.arcPlan.changedChoiceBeat,
        victoryApplicationBeat: value.arcPlan.victoryApplicationBeat,
        flawConsequence: String(value.arcPlan.flawConsequence || "").trim().slice(0, 300),
        changedChoice: String(value.arcPlan.changedChoice || "").trim().slice(0, 300),
        victoryApplication: String(value.arcPlan.victoryApplication || "").trim().slice(0, 300),
      } } : {}),
    } : {}),
  };
}

export function normalizeBeatSheet(value = []) {
  return (Array.isArray(value) ? value : []).map((beat, index) => ({
    scene: Number.isInteger(beat?.scene) ? beat.scene : index + 1,
    emotionalChange: String(beat?.emotionalChange || "").trim().slice(0, 240),
    obstacleOrReversal: String(beat?.obstacleOrReversal || "").trim().slice(0, 240),
    sensoryDetail: String(beat?.sensoryDetail || "").trim().slice(0, 240),
    ...(beat && ["location", "childAction", "consequence", "causedBy"].some(key => Object.hasOwn(beat, key)) ? {
      location: String(beat.location || "").trim().slice(0, 300),
      childAction: String(beat.childAction || "").trim().slice(0, 400),
      consequence: String(beat.consequence || "").trim().slice(0, 400),
      causedBy: beat.causedBy,
    } : {}),
  })).slice(0, 10);
}

/** Explicit request exclusions override genre-native blueprint cast. These
 * fields are request policy, not English-only quality tests on translated prose. */
export function hasExplicitSoloRequest(inputs = {}) {
  const preference = inputs.safetyPreferences || {};
  return inputs.solo === true || inputs.soloStory === true || inputs.explicitSolo === true
    || preference.solo === true || preference.allowCompanions === false
    || /\b(?:alone|solo|no companions|without (?:any )?(?:companions|helpers|friends))\b/iu.test(String(inputs.coreDream || inputs.customIdea || inputs.childWish || ""));
}

export function authorizedCohesionContract(inputs = {}, adventure = inputs.dreamAdventure) {
  const contract = inputs.cohesion || adventure?.cohesion;
  if (!contract) return null;
  const avoidTopics = inputs.safetyPreferences?.avoidTopics || [];
  const exclusions = (Array.isArray(avoidTopics) ? avoidTopics : []).map(value => String(value).normalize("NFKC").toLocaleLowerCase().trim()).filter(Boolean);
  const solo = hasExplicitSoloRequest(inputs);
  const requested = (Array.isArray(inputs.requestedCompanions) ? inputs.requestedCompanions : []).map(value => String(typeof value === "string" ? value : value?.name || "").trim());
  const supportingCast = (Array.isArray(contract.supportingCast) ? contract.supportingCast : []).filter(member => {
    const description = `${member?.role || ""} ${member?.character || ""} ${member?.motive || ""}`.normalize("NFKC").toLocaleLowerCase();
    if (exclusions.some(topic => description.includes(topic))) return false;
    if (solo && !/\b(?:rival|opponent|opposition|guardian|challenger)\b/iu.test(String(member?.role || ""))) return false;
    if (requested.includes(member?.character)) return true;
    // Blueprints can author fantasy locals, never unrequested real relatives.
    if (/\b(?:sister|brother|sibling|mother|father|mum|dad|real person)\b/iu.test(description)) return false;
    return true;
  }).map(member => ({ role: String(member?.role || "").trim(), character: String(member?.character || "").trim(), motive: String(member?.motive || "").trim() }));
  return { primaryWorld: String(contract.primaryWorld || "").trim(), route: Array.isArray(contract.route) ? contract.route.map(value => String(value).trim()) : [], supportingCast, causalRule: String(contract.causalRule || "").trim() };
}

const WORLD_CANON_RULES = Object.freeze([
  { category: "pirates-historical-legends", forbidden: /\b(?:sky[- ]?galleon|flying ship|flying galleon|fly(?:ing)? (?:ship|galleon)|space[- ]?ship|rocket|superhero|laser|teleport|cloud[- ]?gold|wind crystal)\b/iu, label: "pirate stories must remain sea-based and cannot import flying, space or superhero mechanics" },
  { category: "space-new-planets", forbidden: /\b(?:galleon|pirate ship|pirate harbour|pirate harbor|sailing fleet|buried treasure chest)\b/iu, label: "space stories cannot import pirate-voyage mechanics unless explicitly authored as the selected world" },
  { category: "deep-sea-lost-worlds", forbidden: /\b(?:rocket|starship|spaceship|superhero|laser|teleport)\b/iu, label: "deep-sea stories cannot import space or superhero mechanics" },
]);

export function validateWorldCanon(storyBible, beatSheet, { worldCanon } = {}) {
  const category = String(worldCanon?.category || "").trim().toLocaleLowerCase();
  const rule = WORLD_CANON_RULES.find(item => item.category === category);
  if (!rule) return [];
  const fields = [
    ["Story Bible", storyBible],
    ...beatSheet.map((beat, index) => [`beat ${index + 1}`, beat]),
  ];
  const defects = [];
  for (const [label, value] of fields) {
    const text = typeof value === "string" ? value : Object.values(value || {}).flat().join(" ");
    if (rule.forbidden.test(text)) defects.push(`WORLD_CANON_VIOLATION: ${label}; ${rule.label}`);
  }
  return defects;
}

/** Structural causal edges, not English connective-word counting. Old stored
 * plans can still be repaired; their prose must pass the independent critic.
 * New SDK output is required to contain these fields by the native schema. */
export function validateCohesivePlan(storyBible, beatSheet, { cohesion, primaryGoal, requestedCompanions = [], explicitSolo = false, worldCanon } = {}) {
  const defects = [];
  const hasCausalFields = Object.hasOwn(storyBible, "primaryWorld") || beatSheet.some(beat => Object.hasOwn(beat, "causedBy"));
  if (!hasCausalFields) return { passed: true, defects, legacyPlan: true };
  const key = value => String(value || "").normalize("NFKC").trim().toLocaleLowerCase().replace(/\s+/gu, " ");
  const locations = storyBible.journeyLocations || [];
  if (!storyBible.primaryWorld || !storyBible.primaryGoal || !storyBible.causalRule || !storyBible.loreChoice) defects.push("the Bible must lock one world, exact goal, causal rule and a fact-informed child choice");
  if (new Set(locations.map(key)).size < 3) defects.push("the journey requires at least three distinct physically connected locations");
  if (primaryGoal && storyBible.primaryGoal !== primaryGoal) defects.push("the primary goal must preserve the exact child dream");
  if (cohesion) {
    if (storyBible.primaryWorld !== cohesion.primaryWorld) defects.push("the plan cannot replace the selected primary world");
    if (JSON.stringify(locations) !== JSON.stringify(cohesion.route)) defects.push("the plan must preserve the selected ordered journey route");
    if (storyBible.causalRule !== cohesion.causalRule) defects.push("the plan must preserve the selected causal rule");
    if ((storyBible.supportingCast || []).some(member => !requestedCompanions.includes(member.character)
      && !cohesion.supportingCast.some(allowed => JSON.stringify(member) === JSON.stringify(allowed)))) defects.push("the plan must preserve the authorised role-appropriate cast and motives");
    if (!explicitSolo && (cohesion.supportingCast.length || requestedCompanions.length) && !storyBible.supportingCast?.length) defects.push("choose at least one authorised living character with a mission-relevant role and motive, not an empty-room prop plot");
  }
  if ((storyBible.supportingCast || []).some(member => !member.role || !member.character || !member.motive)) defects.push("every living supporting character needs an introduced role and motive");
  if (storyBible.arcPlan) {
    const arc = storyBible.arcPlan;
    const beatNumber = value => Number.isInteger(value) ? value : 0;
    const flawBeat = beatNumber(arc.flawTriggerBeat);
    const choiceBeat = beatNumber(arc.changedChoiceBeat);
    const victoryBeat = beatNumber(arc.victoryApplicationBeat);
    if (!arc.flawConsequence || !arc.changedChoice || !arc.victoryApplication) defects.push("the arc plan must explain the flaw consequence, changed choice and victory application");
    if (flawBeat < 1 || choiceBeat <= flawBeat || victoryBeat < choiceBeat || victoryBeat > beatSheet.length) defects.push("the arc plan must progress flaw trigger -> changed choice -> victory application in beat order");
    if (flawBeat >= 1 && flawBeat <= beatSheet.length && !beatSheet[flawBeat - 1].obstacleOrReversal) defects.push("the flaw trigger beat must contain a concrete setback");
    if (choiceBeat >= 1 && choiceBeat <= beatSheet.length && !beatSheet[choiceBeat - 1].childAction) defects.push("the changed choice beat must contain a concrete child action");
    if (victoryBeat >= 1 && victoryBeat <= beatSheet.length && !beatSheet[victoryBeat - 1].consequence) defects.push("the victory application beat must contain a visible consequence");
  }
  const visited = new Set();
  let furthestLocation = -1;
  beatSheet.forEach((beat, index) => {
    const locationIndex = locations.findIndex(location => key(location) === key(beat.location));
    if (locationIndex < 0) defects.push(`beat ${index + 1} leaves the locked journey route`);
    else {
      visited.add(locationIndex);
      if (locationIndex > furthestLocation + 1) defects.push(`beat ${index + 1} skips the physically connected route`);
      furthestLocation = Math.max(furthestLocation, locationIndex);
    }
    if (!beat.childAction || !beat.consequence || !beat.obstacleOrReversal || !beat.emotionalChange || !beat.sensoryDetail) defects.push(`beat ${index + 1} needs a concrete child action, visible result and developed scene`);
    if (!Number.isInteger(beat.causedBy) || beat.causedBy !== index) defects.push(`beat ${index + 1} must follow the previous beat's result (first causedBy=0)`);
  });
  // Hardcoded Beginning -> Middle -> End guard. Planning may contain 6-10
  // beats, but every world must still open at route[0], progress through
  // route[1], and resolve at route[2] without travelling backward.
  const lockedRoute = Array.isArray(cohesion?.route) ? cohesion.route : locations;
  if (lockedRoute.length >= 3 && beatSheet.length >= 6) {
    const routeIndexFor = beat => lockedRoute.findIndex(location => key(location) === key(beat?.location));
    const routeIndices = beatSheet.map(routeIndexFor);
    if (routeIndices[0] !== 0) defects.push("STAGE_ORDER_INVALID: Stage 1 must launch from route[0]");
    if (routeIndices.at(-1) !== 2) defects.push("STAGE_ORDER_INVALID: Stage 4 must resolve at route[2] before Stage 5 rest");
    if (!routeIndices.includes(0) || !routeIndices.includes(1) || !routeIndices.includes(2)) defects.push("INCOMPLETE_ROUTE_PROGRESSION: the five-stage plan must visit route[0], route[1] and route[2]");
    for (let index = 1; index < routeIndices.length; index += 1) {
      if (routeIndices[index] >= 0 && routeIndices[index - 1] >= 0 && routeIndices[index] < routeIndices[index - 1]) {
        defects.push(`OUT_OF_ORDER_ROUTE: beat ${index + 1} moved backward from route[${routeIndices[index - 1]}] to route[${routeIndices[index]}]`);
      }
    }
  }
  if (visited.size < 3) defects.push("the causal beats must actually visit at least three journey locations");
  const actions = beatSheet.map(beat => key(beat.childAction));
  const consequences = beatSheet.map(beat => key(beat.consequence));
  if (new Set(actions).size < 3 || new Set(consequences).size < 3) defects.push("the beats must develop distinct decisions and consequences, not a repeated prop checklist");
  defects.push(...validateWorldCanon(storyBible, beatSheet, { worldCanon }));
  return { passed: defects.length === 0, defects, legacyPlan: false };
}

export function normalizeCritic(value = {}) {
  const scores = {
    stakes: number(value.stakes),
    pacing: number(value.pacing),
    emotionalPayoff: number(value.emotionalPayoff),
    dialogue: number(value.dialogue),
    originality: number(value.originality),
  };
  // Preserve the existing five-dimension literary average and polish trigger.
  // New semantic dimensions are additional minimum-seven gates, not a way to
  // average a broken plot into acceptance. Legacy stored scores remain readable.
  const cohesionScores = Object.fromEntries(["cohesion", "plotMomentum"].filter(key => Object.hasOwn(value, key)).map(key => [key, number(value[key])]));
  const weakestScore = Math.min(...Object.values(scores), ...Object.values(cohesionScores));
  const overallScore = Object.values(scores).reduce((sum, score) => sum + score, 0) / 5;
  return {
    ...scores, ...cohesionScores,
    passed: weakestScore >= 7,
    weakestScore,
    overallScore,
    weakestScenes: [...new Set((Array.isArray(value.weakestScenes) ? value.weakestScenes : []).filter((scene) => Number.isInteger(scene) && scene >= 1 && scene <= 5))].slice(0, 3),
    specificCritique: String(value.specificCritique || "").trim().slice(0, 1200),
  };
}

function parseBoundedJson(value, maxChars = 8000) {
  const text = String(value || "").trim().slice(0, maxChars).replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/u, "");
  try { return JSON.parse(text); } catch {}
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start || end - start > maxChars) throw new Error("CRITIC_JSON_INVALID");
  try { return JSON.parse(text.slice(start, end + 1)); } catch { throw new Error("CRITIC_JSON_INVALID"); }
}

export async function criticStory({ story, sections, storyBible, beatSheet, language = "en-GB", requestContext = {}, signal, deadlineAt, providerDeadlineAt, costBudget } = {}) {
  if (process.env.NODE_ENV === "production" && !costBudget) throw Object.assign(new Error("STORY_COST_BUDGET_REQUIRED"), { code: "STORY_COST_BUDGET_REQUIRED" });
  if (!isVertexConfigured()) throw new Error("VERTEX_AI_UNAVAILABLE");
  const ai = createVertexClient();
  if (signal?.aborted) throw new Error("SERVER_TIMEOUT");
  const cohesionContract = authorizedCohesionContract(requestContext);
  const explicitSolo = hasExplicitSoloRequest(requestContext);
  const response = await generateContentWithRetry(ai, {
    model: STORY_HELPER_MODEL,
    contents: [
      "You are the independent Saint Angels Stories quality critic. Do not rewrite the story. Score the draft honestly and conservatively.",
      `Language: ${language}. Story Bible: ${JSON.stringify(storyBible)}. Beat Sheet: ${JSON.stringify(beatSheet)}.`,
      `Request: ${JSON.stringify(requestContext)}. Evaluate child-led causal choices, exact requested adventure and Everlasting canon fidelity, age-appropriate vocabulary and accessibility. Stakes mean a meaningful quest: bounded fantasy opposition, magical contests, dragon challenges and earned treasure are allowed without injury, cruelty, real weapons or adult danger. Interests are optional, never mandatory.`,
      `AUTHORITATIVE COHESION CONTRACT: ${JSON.stringify(cohesionContract)}. Explicit solo: ${explicitSolo}. Score actual prose, not planning labels. ONE primary world, at least three physically connected journey locations, and each child's decision causing the next obstacle or opportunity. Judge meaning in the requested language; do not require English causal tokens, translated English place names verbatim, or arbitrary prop blacklists. An established clock, button, map or ship control is legitimate when causally necessary to the mission.`,
      "COHESION / PLOT MOMENTUM: A bandana, wooden dinosaur bones, an empty theatre and a humming teacup do not create a pirate-dinosaur adventure. An interest checklist, whole-plot static empty-room fiddling with dials or household objects, disconnected mini-puzzles, unearned teleportation, and arbitrary plot-changing props score cohesion and plotMomentum below 7. Identify the defective scenes and tell the editor how the child's previous result must cause the next decision, location and earned victory. A coherent pirate voyage through a dinosaur island with introduced living cast and a shared causal rule is welcome; do not reject dinosaurs merely for crossing genre labels.",
      "ENGAGEMENT ANCHOR: An 8+ adventure needs a compelling goal, vivid imaginative action, a consequential setback, a child-earned climax and a specific satisfying reward or discovery. Pleasant descriptions, slot fitting, repeated repairs and comfort adjectives alone do not earn high stakes or originality. If the requested wizard, dragon challenge, treasure or knight role is replaced by an unrelated micro-puzzle, score stakes and emotional payoff below 7 and identify the exact missing promise. Do not require these examples when a different adventure was requested. Bedtime wind-down belongs after the payoff; Sleepy mode and sensory preferences lower intensity, not imagination.",
      "DREAMBRAIN CHECK: Earn victory near the three-quarter point, reveal one meaningful safe next-night discovery immediately after that victory and BEFORE the approximately 200-word calm wind-down. For Everlasting chapters, doorwayDiscovery and heroState.activeCliffhanger must preserve that exact specific discovery, not a generic glowing door or dangling danger. The final paragraph is rest, not the hook. Honour explicit gentleness and sensory preferences. Supplied history/science must be accurate and relevant to the child's choices, not lectures or invented facts. Clearly label Atlantis and mythic worlds as legends/fiction. Penalise babyish sparkly/cuddly filler unless requested.",
      "IDENTITY CONTRACT: Preserve the exact selected childName and every authorised requestedCompanions name, including participating family and canonical companions. A missing selected child or requested companion is a stakes and emotional-payoff defect below 7 regardless of other strengths. Use the supplied mode and familyMagic context; do not infer companions from interests or demand an unrequested speaker.",
      "For Everlasting chapters, check that the opening honours the supplied current world and fulfils any previous doorway before advancing. A broken continuation, replaced core dream or erased permanent canon is a stakes and emotional-payoff defect below 7, not something to overlook because the prose is pleasant.",
      "CAST CHECK: The cohesion contract permits genre-native fictional living companions, locals and rivals; it never authorises unrequested siblings, other real people or rescuers. Choose at least one permitted living character when the contract allows it and explicit solo does not override; do not require every candidate to appear. Every chosen character must be named, introduced with a world-relevant role and motive before acting, and have meaningful dialogue that influences the child's decision. Missing introductions, motives or meaningful dialogue are dialogue/cohesion defects below 7. Explicit solo removes accompanying helpers; a clearly introduced quest opponent can still speak without solving the quest. Requested companions must be present unless the parent explicitly excludes them. Penalise repeated catchphrases, gratuitous self-talk or puppets/household objects standing in for a real cast.",
      `There are exactly FIVE prose scenes, numbered 1–5, distinct from the six to ten planning beats. Scene boundaries: ${JSON.stringify((sections || []).map((section, index) => ({ scene: index + 1, opening: String(section).slice(0, 100), ending: String(section).slice(-100) })))}`,
      `DRAFT:\n${String(story || "").slice(0, 18000)}`,
      "Score Stakes, Pacing, Emotional Payoff, Dialogue, Originality, Cohesion and Plot Momentum from 1 to 10. Any score below 7 fails; local quality still requires 8. Identify only the weakest scene numbers and give precise rewrite instructions. Check for cliché summary morals, labelled emotion instead of physical action/subtext, flat or interchangeable dialogue, smooth sailing without reversals, and repetition. Return JSON only.",
    ].join("\n\n"),
    config: { responseMimeType: "application/json", responseSchema: CRITIC_SCHEMA, ...storyModelConfig(STORY_HELPER_MODEL), maxOutputTokens: STORY_CALL_LIMITS.critic.maxOutputTokens, abortSignal: signal },
  }, { signal, deadlineAt, providerDeadlineAt, costBudget, stage: "critic" });
  const parsed = parseBoundedJson(response.text);
  // A new-contract critic cannot silently omit the two semantic gates.
  const result = normalizeCritic(cohesionContract ? { ...parsed, cohesion: parsed.cohesion, plotMomentum: parsed.plotMomentum } : parsed);
  if (!result.specificCritique || !Number.isFinite(result.weakestScore)) throw new Error("CRITIC_JSON_INVALID");
  return result;
}

export function buildTargetedRewriteFeedback(critic) {
  const scenes = critic.weakestScenes.length ? `Rewrite only these weakest scenes: ${critic.weakestScenes.join(", ")}.` : "Rewrite only the weakest scenes identified by the critique.";
  return `INDEPENDENT CRITIC FAILED THE DRAFT. ${scenes} Keep all other scenes unchanged. Preserve the locked Story Bible, Beat Sheet, selected world/route/cast/causal rule, exact dream, Core Canon and current chapter. Scores — stakes ${critic.stakes}/10, pacing ${critic.pacing}/10, emotional payoff ${critic.emotionalPayoff}/10, dialogue ${critic.dialogue}/10, originality ${critic.originality}/10${critic.cohesion !== undefined ? `, cohesion ${critic.cohesion}/10, plot momentum ${critic.plotMomentum}/10` : ""}. Specific critique: ${critic.specificCritique}. Replace disconnected prop puzzles with decisions and consequences that advance the same mission through connected locations. Do not add a cliché moral; show emotion through physical action and subtext; keep speech purposeful and child-specific. Chosen authorised fantasy cast must be introduced with motives; never invent an unrequested sibling, real person or rescuer, and honour explicit solo. Preserve the safe hook before the calm landing.`;
}
