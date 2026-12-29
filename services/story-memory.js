import {
  EVERLASTING_LIMITS,
  normalizeCoreCanon,
  normalizeEverlastingHeroState,
  projectEverlastingHeroState,
  normalizeRecentChapters,
} from "../public/modules/everlasting-engine.js";

// Compatibility exports: the shared pure contract owns canon and durable ledgers.
export { normalizeCoreCanon, normalizeRecentChapters };
export const normalizeHeroState = normalizeEverlastingHeroState;

const MAX_RECENT_THEMES = 10;
const MAX_DREAM_KEYWORDS = 12;
const MAX_ARRAY_ITEMS = Infinity;
const MAX_TEXT = 700;
const MAX_PROMPT_TRAITS = 8;
const MAX_RECENT_REALMS = EVERLASTING_LIMITS.recentRealms;
// Keep shared/durable limits separate from the smaller model-facing digest.
const MAX_CHAPTERS = EVERLASTING_LIMITS.recentChapters;
const MAX_SUMMARY = EVERLASTING_LIMITS.summary;
const MAX_MODEL_CHAPTERS = 3;
const MAX_MODEL_SUMMARY = 800;

function cleanText(value, fallback = "", max = MAX_TEXT) {
  return String(value ?? fallback).replace(/[<>\[\]{}]/g, "").trim().slice(0, max);
}

export function normalizeDreamKeywords(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[,\n;]+/);
  return [...new Set(values.map((item) => cleanText(item, "", 80).toLowerCase().replace(/\s+/g, " "))
    .map((item) => item.replace(/[^\p{L}\p{N} &'’-]/gu, "").trim())
    .filter((item) => item.length >= 2 && item.length <= 80))];
}

export function normalizeRecentThemes(value, limit = MAX_RECENT_THEMES) {
  const boundedLimit = Number.isInteger(limit) ? Math.min(MAX_RECENT_THEMES, Math.max(0, limit)) : MAX_RECENT_THEMES;
  if (!boundedLimit) return [];
  return (Array.isArray(value) ? value : []).map((theme) => {
    if (typeof theme === "string") return { signature: cleanText(theme), setting: cleanText(theme) };
    return {
      signature: cleanText(theme?.signature || theme?.plotFingerprint || theme?.setting), seedId: cleanText(theme?.seedId, "", 100),
      category: cleanText(theme?.category, "", 100), title: cleanText(theme?.title, "", 180), setting: cleanText(theme?.setting, "", 180), mode: cleanText(theme?.mode, "", 80),
      chapterNumber: Number.isInteger(theme?.chapterNumber) ? theme.chapterNumber : undefined, savedAt: Number(theme?.savedAt || 0) || undefined,
    };
  }).filter((theme) => theme.signature || theme.setting || theme.title).slice(-boundedLimit);
}

export function themeSignature({ usedSeed = {}, title = "", mode = "" } = {}) {
  return cleanText(usedSeed.plotFingerprint || [usedSeed.setting, usedSeed.problem, usedSeed.mechanic, title, mode].filter(Boolean).join(" | ")) || "unclassified-story";
}
export function buildRecentTheme({ usedSeed, title, mode, chapterNumber } = {}) {
  return { signature: themeSignature({ usedSeed, title, mode }), seedId: cleanText(usedSeed?.seedId, "", 100), category: cleanText(usedSeed?.category, "", 100), title: cleanText(title, "", 180), setting: cleanText(usedSeed?.setting, "", 180), mode: cleanText(mode, "", 80), chapterNumber: Number.isInteger(chapterNumber) ? chapterNumber : undefined, savedAt: Date.now() };
}

export function buildStoryMemoryContext({ recentThemes = [], heroState = null, dreamKeywords = [], everlastingStory = false, coreCanon, recentChapters = [], rollingSummary = "" } = {}) {
  const canon = normalizeCoreCanon(coreCanon || heroState?.coreCanon, { name: heroState?.childName });
  const normalizedHero = everlastingStory && heroState ? normalizeHeroState(heroState, { coreCanon: canon }) : null;
  const projectedHero = normalizedHero ? projectEverlastingHeroState(normalizedHero, canon) : null;
  // This copy is for the model only. The caller keeps the full authoritative
  // hero ledger and shared newest-five chapter history for local merge/selection.
  const chapters = normalizeRecentChapters(recentChapters).slice(-MAX_MODEL_CHAPTERS);
  const digest = cleanText(rollingSummary || normalizedHero?.continuitySummary, "", MAX_MODEL_SUMMARY);
  return {
    recentThemes: normalizeRecentThemes(recentThemes), dreamKeywords: normalizeDreamKeywords(dreamKeywords).slice(-MAX_DREAM_KEYWORDS),
    coreCanon: canon, recentChapters: chapters, rollingSummary: digest,
    heroState: projectedHero ? {
      ...projectedHero, coreCanon: canon,
      activeTraitsOrItems: [...new Set([...projectedHero.powers, ...projectedHero.inventory])].slice(-MAX_PROMPT_TRAITS),
      recentRealms: normalizedHero.recentRealms.slice(-MAX_RECENT_REALMS), continuitySummary: digest,
    } : null,
    rules: ["Do not repeat a recent setting, plot fingerprint, or opening pattern.", "Every story must move through multiple distinct scenes and locations before a calm bedtime landing.", everlastingStory ? "Preserve the permanent core canon exactly; durable powers, inventory, and visited realms are authoritative and cumulative. Choose a fresh realm." : "Use recent themes only as exclusions; this story is not a continuation unless explicitly marked Everlasting Story."],
  };
}

export function mergeHeroState(previous, candidate, { childName, age, doorwayDiscovery, chapterNumber, coreCanon } = {}) {
  return normalizeHeroState(candidate, { childName, age, previous, chapterNumber, doorwayDiscovery, coreCanon: coreCanon || previous?.coreCanon });
}

export const STORY_MEMORY_LIMITS = Object.freeze({ MAX_RECENT_THEMES, MAX_DREAM_KEYWORDS, MAX_ARRAY_ITEMS, MAX_TEXT, MAX_PROMPT_TRAITS, MAX_RECENT_REALMS, MAX_CHAPTERS, MAX_SUMMARY, MAX_MODEL_CHAPTERS, MAX_MODEL_SUMMARY });
