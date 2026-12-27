const MAX_RECENT_THEMES = 10;
const MAX_ARRAY_ITEMS = 24;
const MAX_TEXT = 240;
const MAX_PROMPT_TRAITS = 5;
const MAX_RECENT_REALMS = 5;

function cleanText(value, fallback = "") {
  return String(value ?? fallback).replace(/[<>\[\]{}]/g, "").trim().slice(0, MAX_TEXT);
}

function uniqueStrings(values, limit = MAX_ARRAY_ITEMS) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => cleanText(value))
    .filter(Boolean))].slice(0, limit);
}

export function normalizeDreamKeywords(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(/[,\n;]+/);
  return [...new Set(values
    .map((item) => cleanText(item, "").toLowerCase().replace(/\s+/g, " "))
    .map((item) => item.replace(/[^\p{L}\p{N} &'’-]/gu, "").trim())
    .filter((item) => item.length >= 2 && item.length <= 80))];
}

export function normalizeRecentThemes(value, limit = MAX_RECENT_THEMES) {
  return (Array.isArray(value) ? value : [])
    .map((theme) => {
      if (typeof theme === "string") return { signature: cleanText(theme), setting: cleanText(theme) };
      return {
        signature: cleanText(theme?.signature || theme?.plotFingerprint || theme?.setting),
        seedId: cleanText(theme?.seedId),
        category: cleanText(theme?.category),
        title: cleanText(theme?.title),
        setting: cleanText(theme?.setting),
        mode: cleanText(theme?.mode),
        chapterNumber: Number.isInteger(theme?.chapterNumber) ? theme.chapterNumber : undefined,
        savedAt: Number(theme?.savedAt || 0) || undefined,
      };
    })
    .filter((theme) => theme.signature || theme.setting || theme.title)
    .slice(-limit);
}

export function themeSignature({ usedSeed = {}, title = "", mode = "" } = {}) {
  return cleanText(usedSeed.plotFingerprint || [usedSeed.setting, usedSeed.problem, usedSeed.mechanic, title, mode]
    .filter(Boolean).join(" | ")) || "unclassified-story";
}

export function buildRecentTheme({ usedSeed, title, mode, chapterNumber } = {}) {
  return {
    signature: themeSignature({ usedSeed, title, mode }),
    seedId: cleanText(usedSeed?.seedId),
    category: cleanText(usedSeed?.category),
    title: cleanText(title),
    setting: cleanText(usedSeed?.setting),
    mode: cleanText(mode),
    chapterNumber: Number.isInteger(chapterNumber) ? chapterNumber : undefined,
    savedAt: Date.now(),
  };
}

export function normalizeHeroState(candidate = {}, { childName = "", age = 5, previous = {}, chapterNumber = 1 } = {}) {
  const source = candidate && typeof candidate === "object" ? candidate : {};
  const prior = previous && typeof previous === "object" ? previous : {};
  return {
    childName: cleanText(childName || source.childName || prior.childName),
    age: cleanText(age || source.age || prior.age || 5),
    powers: uniqueStrings([...(Array.isArray(prior.powers) ? prior.powers : []), ...(Array.isArray(source.powers) ? source.powers : [])]),
    inventory: uniqueStrings([...(Array.isArray(prior.inventory) ? prior.inventory : []), ...(Array.isArray(source.inventory) ? source.inventory : [])]),
    visitedRealms: uniqueStrings([...(Array.isArray(prior.visitedRealms) ? prior.visitedRealms : []), ...(Array.isArray(source.visitedRealms) ? source.visitedRealms : [])]),
    usedSeedIds: uniqueStrings([...(Array.isArray(prior.usedSeedIds) ? prior.usedSeedIds : []), ...(Array.isArray(source.usedSeedIds) ? source.usedSeedIds : [])], 160),
    recentRealms: uniqueStrings([...(Array.isArray(prior.recentRealms) ? prior.recentRealms : []), ...(Array.isArray(source.recentRealms) ? source.recentRealms : [] )], MAX_RECENT_REALMS),
    continuitySummary: cleanText(source.continuitySummary || prior.continuitySummary),
    activeCliffhanger: cleanText(source.activeCliffhanger || prior.activeCliffhanger),
    chapterNumber: Math.max(Number(prior.chapterNumber || 0), Number(source.chapterNumber || 0), Number(chapterNumber || 1)),
  };
}

export function buildStoryMemoryContext({ recentThemes = [], heroState = null, dreamKeywords = [], everlastingStory = false } = {}) {
  const normalizedHero = everlastingStory && heroState ? normalizeHeroState(heroState) : null;
  const recap = normalizedHero?.continuitySummary || "";
  return {
    recentThemes: normalizeRecentThemes(recentThemes),
    dreamKeywords: normalizeDreamKeywords(dreamKeywords),
    heroState: normalizedHero ? {
      childName: normalizedHero.childName,
      age: normalizedHero.age,
      activeTraitsOrItems: [...normalizedHero.powers, ...normalizedHero.inventory].slice(-MAX_PROMPT_TRAITS),
      recentRealms: normalizedHero.recentRealms.slice(-MAX_RECENT_REALMS),
      activeCliffhanger: normalizedHero.activeCliffhanger,
      continuitySummary: recap.split(/(?<=[.!?])\s+/).filter(Boolean).slice(-3).join(" ").slice(0, 360),
      chapterNumber: normalizedHero.chapterNumber,
    } : null,
    rules: [
      "Do not repeat a recent setting, plot fingerprint, or opening pattern.",
      "Every story must move through multiple distinct scenes and locations before a calm bedtime landing.",
      everlastingStory ? "Preserve every prior power, inventory item, and visited realm; fulfil the active cliffhanger and choose a fresh realm." : "Use recent themes only as exclusions; this story is not a continuation unless explicitly marked Everlasting Story.",
    ],
  };
}

export function mergeHeroState(previous, candidate, { childName, age, doorwayDiscovery, chapterNumber } = {}) {
  const merged = normalizeHeroState(candidate, { childName, age, previous, chapterNumber });
  if (!merged.activeCliffhanger) merged.activeCliffhanger = cleanText(doorwayDiscovery || previous?.activeCliffhanger);
  return merged;
}

export const STORY_MEMORY_LIMITS = Object.freeze({ MAX_RECENT_THEMES, MAX_ARRAY_ITEMS, MAX_TEXT, MAX_PROMPT_TRAITS, MAX_RECENT_REALMS });
