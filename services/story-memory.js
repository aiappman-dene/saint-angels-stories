const MAX_RECENT_THEMES = 10;
const MAX_ARRAY_ITEMS = 24;
const MAX_TEXT = 240;

function cleanText(value, fallback = "") {
  return String(value ?? fallback).replace(/[<>\[\]{}]/g, "").trim().slice(0, MAX_TEXT);
}

function uniqueStrings(values, limit = MAX_ARRAY_ITEMS) {
  return [...new Set((Array.isArray(values) ? values : [])
    .map((value) => cleanText(value))
    .filter(Boolean))].slice(0, limit);
}

export function normalizeRecentThemes(value, limit = MAX_RECENT_THEMES) {
  return (Array.isArray(value) ? value : [])
    .map((theme) => {
      if (typeof theme === "string") return { signature: cleanText(theme), setting: cleanText(theme) };
      return {
        signature: cleanText(theme?.signature || theme?.plotFingerprint || theme?.setting),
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
    activeCliffhanger: cleanText(source.activeCliffhanger || prior.activeCliffhanger),
    chapterNumber: Math.max(Number(prior.chapterNumber || 0), Number(source.chapterNumber || 0), Number(chapterNumber || 1)),
  };
}

export function buildStoryMemoryContext({ recentThemes = [], heroState = null, everlastingStory = false } = {}) {
  return {
    recentThemes: normalizeRecentThemes(recentThemes),
    heroState: everlastingStory && heroState ? normalizeHeroState(heroState) : null,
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

export const STORY_MEMORY_LIMITS = Object.freeze({ MAX_RECENT_THEMES, MAX_ARRAY_ITEMS, MAX_TEXT });
