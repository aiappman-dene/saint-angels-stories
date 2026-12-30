import { createVertexClient, isVertexConfigured } from "./genai-client.js";
import { generateContentWithRetry } from "./provider-retry.js";
import { STORY_BUDGET_ENV, STORY_CALL_LIMITS, storyModelConfig } from "../config/story-budget.js";

export const REQUIRED_STORY_MODEL = STORY_BUDGET_ENV.GEMINI_MODEL;
export const STORY_GEMINI_MODEL = process.env.GEMINI_MODEL || REQUIRED_STORY_MODEL;
export const STORY_HELPER_MODEL = process.env.GEMINI_HELPER_MODEL || STORY_BUDGET_ENV.GEMINI_HELPER_MODEL;

export const STORY_BIBLE_SCHEMA = {
  type: "object",
  properties: {
    protagonistWant: { type: "string" },
    protagonistNeed: { type: "string" },
    actTwoFlaw: { type: "string" },
    worldRule: { type: "string" },
    immutableTraits: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 6 },
  },
  required: ["protagonistWant", "protagonistNeed", "actTwoFlaw", "worldRule", "immutableTraits"],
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
    },
    required: ["scene", "emotionalChange", "obstacleOrReversal", "sensoryDetail"],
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
    weakestScenes: { type: "array", items: { type: "integer" }, minItems: 0, maxItems: 3 },
    specificCritique: { type: "string" },
  },
  required: ["stakes", "pacing", "emotionalPayoff", "dialogue", "originality", "weakestScenes", "specificCritique"],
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
  };
}

export function normalizeBeatSheet(value = []) {
  return (Array.isArray(value) ? value : []).map((beat, index) => ({
    scene: Number.isInteger(beat?.scene) ? beat.scene : index + 1,
    emotionalChange: String(beat?.emotionalChange || "").trim().slice(0, 240),
    obstacleOrReversal: String(beat?.obstacleOrReversal || "").trim().slice(0, 240),
    sensoryDetail: String(beat?.sensoryDetail || "").trim().slice(0, 240),
  })).slice(0, 10);
}

export function normalizeCritic(value = {}) {
  const scores = {
    stakes: number(value.stakes),
    pacing: number(value.pacing),
    emotionalPayoff: number(value.emotionalPayoff),
    dialogue: number(value.dialogue),
    originality: number(value.originality),
  };
  const weakestScore = Math.min(...Object.values(scores));
  const overallScore = Object.values(scores).reduce((sum, score) => sum + score, 0) / 5;
  return {
    ...scores,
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
  const response = await generateContentWithRetry(ai, {
    model: STORY_HELPER_MODEL,
    contents: [
      "You are the independent Saint Angels Stories quality critic. Do not rewrite the story. Score the draft honestly and conservatively.",
      `Language: ${language}. Story Bible: ${JSON.stringify(storyBible)}. Beat Sheet: ${JSON.stringify(beatSheet)}.`,
      `Request: ${JSON.stringify(requestContext)}. Evaluate child-led causal choices, exact requested adventure and Everlasting canon fidelity, age-appropriate vocabulary and accessibility. Stakes mean a meaningful quest: bounded fantasy opposition, magical contests, dragon challenges and earned treasure are allowed without injury, cruelty, real weapons or adult danger. Interests are optional, never mandatory.`,
      "ENGAGEMENT ANCHOR: An 8+ adventure needs a compelling goal, vivid imaginative action, a consequential setback, a child-earned climax and a specific satisfying reward or discovery. Pleasant descriptions, slot fitting, repeated repairs and comfort adjectives alone do not earn high stakes or originality. If the requested wizard, dragon challenge, treasure or knight role is replaced by an unrelated micro-puzzle, score stakes and emotional payoff below 7 and identify the exact missing promise. Do not require these examples when a different adventure was requested. Bedtime wind-down belongs after the payoff; Sleepy mode and sensory preferences lower intensity, not imagination.",
      "DREAMBRAIN CHECK: Aim for 75% bold adventure and 25% triumphant sleepy landing; honour explicit gentleness and sensory preferences. Supplied history/science must be accurate and relevant to the child's choices, not lectures or invented facts. Clearly label Atlantis and mythic worlds as legends/fiction. Everlasting hooks should promise a specific exciting next-night discovery after resolving tonight's quest, never leave anyone in danger. Penalise babyish sparkly/cuddly filler unless requested.",
      "IDENTITY CONTRACT: Preserve the exact selected childName and every authorised requestedCompanions name, including participating family and canonical companions. A missing selected child or requested companion is a stakes and emotional-payoff defect below 7 regardless of other strengths. Use the supplied mode and familyMagic context; do not infer companions from interests or demand an unrequested speaker.",
      "For Everlasting chapters, check that the opening honours the supplied current world and fulfils any previous doorway before advancing. A broken continuation, replaced core dream or erased permanent canon is a stakes and emotional-payoff defect below 7, not something to overlook because the prose is pleasant.",
      "Solo stories must not invent accompanying helpers, siblings or rescuers. A clearly introduced quest opponent or contest rival may speak and challenge the child without becoming a companion or solving the quest. Purposeful solo speech also counts; do not demand a second speaker. With authorised companions, evaluate lively purposeful exchanges while the child remains the solver. Penalise repeated catchphrases, babyish narration and gratuitous self-talk.",
      `There are exactly FIVE prose scenes, numbered 1–5, distinct from the six to ten planning beats. Scene boundaries: ${JSON.stringify((sections || []).map((section, index) => ({ scene: index + 1, opening: String(section).slice(0, 100), ending: String(section).slice(-100) })))}`,
      `DRAFT:\n${String(story || "").slice(0, 18000)}`,
      "Score Stakes, Pacing, Emotional Payoff, Dialogue, and Originality from 1 to 10. Any score below 7 fails. Identify only the weakest scene numbers and give precise rewrite instructions. Check for cliché summary morals, labelled emotion instead of physical action/subtext, flat or interchangeable dialogue, smooth sailing without reversals, and repetition. Return JSON only.",
    ].join("\n\n"),
    config: { responseMimeType: "application/json", responseSchema: CRITIC_SCHEMA, ...storyModelConfig(STORY_HELPER_MODEL), maxOutputTokens: STORY_CALL_LIMITS.critic.maxOutputTokens, abortSignal: signal },
  }, { signal, deadlineAt, providerDeadlineAt, costBudget, stage: "critic" });
  const result = normalizeCritic(parseBoundedJson(response.text));
  if (!result.specificCritique || !Number.isFinite(result.weakestScore)) throw new Error("CRITIC_JSON_INVALID");
  return result;
}

export function buildTargetedRewriteFeedback(critic) {
  const scenes = critic.weakestScenes.length ? `Rewrite only these weakest scenes: ${critic.weakestScenes.join(", ")}.` : "Rewrite only the weakest scenes identified by the critique.";
  return `INDEPENDENT CRITIC FAILED THE DRAFT. ${scenes} Keep all other scenes unchanged. Preserve the locked Story Bible, Beat Sheet, exact dream, Core Canon and current chapter. Scores — stakes ${critic.stakes}/10, pacing ${critic.pacing}/10, emotional payoff ${critic.emotionalPayoff}/10, dialogue ${critic.dialogue}/10, originality ${critic.originality}/10. Specific critique: ${critic.specificCritique}. Do not add a cliché moral; show emotion through physical action and subtext; keep speech purposeful and child-specific. An established quest opponent may speak; never invent an unrequested accompanying helper or rescuer.`;
}
