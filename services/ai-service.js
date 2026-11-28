/**
 * Saint Angels Stories story generation through Google's unified GenAI SDK.
 * Returns a validated structured story contract and a safe local fallback.
 */
import { GoogleGenAI } from "@google/genai";
import { addSpend } from "../middleware/budget-guard.js";
import { RUNTIME_LIMITS } from "../config/runtime-limits.js";

export const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_TEMPERATURE = 0.9;

export const STORY_CATALYSTS = [
  "a moonlit library where the books hum softly", "a sleepy lighthouse that guides friendly cloud-boats",
  "a pocket-sized garden growing stars instead of flowers", "a train made of blankets travelling through the evening sky",
  "a gentle dragon who collects comforting sounds", "a lantern festival held by fireflies in a quiet meadow",
  "a small observatory where the constellations tell kind jokes", "a floating market selling warm wishes in teacups",
  "a woodland post office delivering letters from dreams", "a silver river that remembers every happy song",
  "a cloud bakery making cinnamon-scented pillows", "a secret greenhouse beneath the bedroom rug",
  "a friendly whale carrying a travelling lullaby", "a castle whose rooms rearrange themselves into cosy places",
  "a constellation map that opens a door to a peaceful island", "a tiny planet with soft grass and enormous daisies",
  "a night-time museum where ordinary objects share their stories", "a warm cave where echoes become gentle musical notes",
  "a village of teapots preparing for a quiet celebration", "a rainbow bridge that appears only when someone needs reassurance",
  "a sleepy comet looking for a safe place to rest", "a meadow where every breeze carries a kind message",
  "a toy workshop that repairs forgotten dreams", "a warm blanket fort connected to a thousand peaceful rooms",
  "a curious starfish inviting a child to explore a glowing tide pool", "a miniature weather station making sunshine for sleepy gardens",
  "a friendly giant learning the art of whispering", "a carousel of gentle seasons turning beneath the stars",
  "a little boat sailing across a lake of reflected moonlight", "a music box village settling down for the night",
];

const STORY_SCHEMA = {
  type: "object",
  properties: {
    title: { type: "string" },
    sections: { type: "array", items: { type: "string" }, minItems: 5, maxItems: 5 },
    continuitySummary: { type: "string" },
    usedSeed: { type: "object", properties: { setting: { type: "string" }, sidekick: { type: "string" }, hook: { type: "string" } }, required: ["setting", "sidekick", "hook"] },
  },
  required: ["title", "sections", "continuitySummary", "usedSeed"],
};

function cleanSeed(value, fallback) { return String(value || fallback).replace(/[<>\[\]{}]/g, "").trim().slice(0, 140); }
function ageGuidance(age) {
  const n = Number.parseInt(age, 10) || 5;
  if (n <= 4) return "Use very simple sentences, repetition with variation, and 350–500 words.";
  if (n <= 7) return "Use clear sensory language, gentle cause-and-effect, and 500–700 words.";
  if (n <= 9) return "Use vivid but accessible imagery, a modest quest, and 650–850 words.";
  return "Use richer vocabulary without frightening intensity, and 750–950 words.";
}
export function chooseCatalyst(recentSeeds = []) {
  const recentText = recentSeeds.map((seed) => JSON.stringify(seed).toLowerCase()).join(" ");
  const available = STORY_CATALYSTS.filter((catalyst) => !recentText.includes(catalyst.toLowerCase().slice(0, 28)));
  const pool = available.length ? available : STORY_CATALYSTS;
  return pool[Math.floor(Math.random() * pool.length)];
}
export function createLocalFallback(inputs = {}) {
  const name = cleanSeed(inputs.name, "Little Star");
  const setting = cleanSeed(inputs.catalyst, "a quiet meadow under the moon");
  const comfort = cleanSeed(inputs.comfortItems?.[0], "a favourite soft blanket");
  const sidekick = "a patient little moon-moth";
  const sections = [
    `${name} and ${sidekick} found ${setting}. Everything there moved slowly, as if the night itself had remembered to breathe.`,
    `They carried ${comfort} between them and followed a trail of warm light. Each step made the world feel friendlier and more peaceful.`,
    `When a tiny worry fluttered by, ${name} gave it a gentle place to rest. The moon-moth stayed close, and together they listened to the quiet.`,
    `The trail led to a cosy nest of silver leaves. ${name} discovered that being brave could be soft, and that kindness could light the way home.`,
    `Soon the stars became sleepy. ${name} tucked ${comfort} close, took one slow breath, and settled into the calmest part of the night.`,
  ];
  return { title: `${name}'s Peaceful Night`, sections, continuitySummary: `${name} visited ${setting}. A moon-moth helped ${name} turn a small worry into a gentle moment. ${name} returned home feeling safe, warm, and ready for sleep.`, usedSeed: { setting, sidekick, hook: "a small worry transformed by kindness" } };
}
export function normalizeStoryResult(value, inputs = {}) {
  const fallback = createLocalFallback(inputs);
  let result = value;
  if (typeof result === "string") { try { result = JSON.parse(result); } catch { return fallback; } }
  if (!result || typeof result !== "object") return fallback;
  const sections = Array.isArray(result.sections) ? result.sections.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 5) : [];
  if (sections.length !== 5) return fallback;
  const summary = String(result.continuitySummary || "").trim().split(/(?<=[.!?])\s+/).filter(Boolean).slice(0, 3).join(" ");
  const seed = result.usedSeed || {};
  return { title: cleanSeed(result.title, fallback.title), sections, continuitySummary: summary || fallback.continuitySummary, usedSeed: { setting: cleanSeed(seed.setting, inputs.catalyst), sidekick: cleanSeed(seed.sidekick, "a patient little moon-moth"), hook: cleanSeed(seed.hook, "a small kindness that makes the night feel safe") } };
}
export async function generateStory({ systemPrompt = "", runtimeContext = {}, recentSeeds = [] } = {}) {
  const inputs = runtimeContext.storyInputs || runtimeContext;
  const catalyst = chooseCatalyst(recentSeeds);
  const comfortItems = inputs.familyMagic?.comfortItems || inputs.comfortItems || [];
  const fallbackInputs = { ...inputs, catalyst, comfortItems };
  if (!process.env.GEMINI_API_KEY) return createLocalFallback(fallbackInputs);
  const prompt = [
    "Create one original, calming bedtime story for a child.",
    `Child profile: ${JSON.stringify({ name: inputs.name, age: inputs.age, interests: inputs.interests, language: inputs.language })}`,
    `Context: ${JSON.stringify({ comfortItems, dayBeats: inputs.dayBeats, dayMood: inputs.dayMood, bedtimeHour: inputs.bedtimeHour, customIdea: inputs.customIdea })}`,
    `Fresh catalyst (must be meaningfully used): ${catalyst}`,
    `Last 5 used seeds (do not repeat their setting, sidekick, or hook): ${JSON.stringify(recentSeeds.slice(-5))}`,
    ageGuidance(inputs.age),
    "Use exactly five page-like sections. The final section must be the sleepiest 20%: fewer new details, slower rhythm, reassurance, and a quiet ending.",
    "Avoid 'once upon a time', 'happily ever after', 'it was all a dream', and generic chosen-one destiny language.",
    "Return only the requested JSON object; no markdown and no commentary.",
  ].join("\n");
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
    const response = await ai.models.generateContent({ model: GEMINI_MODEL, contents: prompt, config: { systemInstruction: systemPrompt, temperature: GEMINI_TEMPERATURE, thinkingConfig: { thinkingBudget: 0 }, responseMimeType: "application/json", responseSchema: STORY_SCHEMA, maxOutputTokens: Math.min(4200, RUNTIME_LIMITS.maxTokensPerStory) } });
    const result = normalizeStoryResult(response.text || "", fallbackInputs);
    addSpend(((response.usageMetadata?.candidatesTokenCount || 0) / 1_000_000) * 0.0003);
    return result;
  } catch (error) {
    console.warn(`[GEMINI] generation failed; using local fallback: ${error.message}`);
    return createLocalFallback(fallbackInputs);
  }
}
export default generateStory;
