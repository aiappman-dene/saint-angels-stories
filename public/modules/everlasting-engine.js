/**
 * Saint Angels Stories — Everlasting Story engine.
 * Pure request/state helpers: no DOM or Firebase dependency.
 */

const MAX_TEXT = 700;
const MAX_SUMMARY = 1200;
const MAX_LIST = 24;
const MAX_REALMS = 8;

function clean(value, max = MAX_TEXT) {
  return String(value ?? "")
    .replace(/[<>\[\]{}]/g, "")
    .trim()
    .slice(0, max);
}

function list(value, max = MAX_LIST) {
  return Array.from(new Set((Array.isArray(value) ? value : [])
    .map((item) => clean(item, 180))
    .filter(Boolean)))
    .slice(-max);
}

export function normalizeEverlastingThread(rawThread, child = {}) {
  const source = rawThread && typeof rawThread === "object" ? rawThread : {};
  const chapterCount = Number(
    source.chapterCount || source.chapter || source.currentChapter || 0
  );
  const safeChapter = Number.isFinite(chapterCount) && chapterCount >= 0
    ? Math.floor(chapterCount)
    : 0;

  return {
    childId: clean(child?.id || source.childId, 100),
    childName: clean(child?.name || source.childName, 100),
    coreDream: clean(source.coreDream),
    heroState: source.heroState && typeof source.heroState === "object"
      ? source.heroState
      : null,
    currentWorld: clean(source.currentWorld),
    chapterCount: safeChapter,
    rollingSummary: clean(source.rollingSummary || source.continuitySummary, MAX_SUMMARY),
    recentRealms: list(source.recentRealms, MAX_REALMS),
    usedSeedIds: list(source.usedSeedIds, 160),
    recurringCharacters: list(source.recurringCharacters, 8),
    lastCliffhanger: clean(source.lastCliffhanger, 500),
    title: clean(source.title, 180),
    paused: source.paused === true,
    pendingChapter: source.pendingChapter && typeof source.pendingChapter === "object"
      ? source.pendingChapter
      : null,
  };
}

export function buildEndlessEverlastingRequest({
  child,
  rawThread,
  savedContinuation = null,
  worldLabel = "",
  dreamInput = "",
  formatNameFn = (name) => name,
} = {}) {
  const thread = normalizeEverlastingThread(rawThread, child);
  const pending = savedContinuation || thread.pendingChapter || null;
  const nextChapter = thread.chapterCount + 1;
  const chosenWorld = clean(worldLabel || thread.currentWorld || "Wonderland", 180);
  const typedDream = clean(dreamInput, 240);
  const coreDream = typedDream || thread.coreDream;
  const summary = clean(
    pending?.summary || thread.rollingSummary,
    MAX_SUMMARY
  );
  const title = clean(pending?.title || thread.title || "", 180);
  const companions = list([
    ...(Array.isArray(pending?.recurringCharacters) ? pending.recurringCharacters : []),
    ...thread.recurringCharacters,
  ], 8);
  const safeName = clean(formatNameFn(child?.name || "Hero"), 100);

  const directive = [
    `EVERLASTING STORY — NIGHT ${nextChapter} FOR ${safeName}.`,
    coreDream
      ? `PRIMARY HERO DREAM: Make ${safeName}'s exact dream or role ("${coreDream}") the central plot driver tonight. Do not replace it with an unrelated theme.`
      : `PRIMARY SETTING: ${chosenWorld}.`,
    `ACTIVE WORLD: ${chosenWorld}.`,
    nextChapter > 1 && summary
      ? `CONTINUITY FROM PREVIOUS NIGHTS${title ? ` ("${title}")` : ""}: ${summary}`
      : `NIGHT 1: Begin directly with ${safeName} living this dream in ${chosenWorld}.`,
    nextChapter > 1
      ? `Advance the established hero identity, powers, inventory, and unresolved doorway discovery into a fresh realm. Avoid these recent realms: ${thread.recentRealms.join(", ") || "none"}.`
      : "Establish the child's hero identity and end with a gentle doorway discovery for the next night.",
    companions.length
      ? `RECURRING COMPANIONS: ${companions.join(", ")}.`
      : "The child is the solo hero unless companions are explicitly provided.",
  ].filter(Boolean).join(" ");

  return {
    mode: "long-surprise",
    idea: coreDream ? `${coreDream} — ${chosenWorld}` : chosenWorld,
    childId: child?.id || thread.childId,
    everlastingStory: true,
    chapterNumber: nextChapter,
    coreDream,
    currentWorld: chosenWorld,
    recentRealms: thread.recentRealms,
    usedSeedIds: thread.usedSeedIds,
    heroState: thread.heroState,
    _seriesContext: directive,
    _seriesContextOverride: directive,
    _recurringCharacters: companions,
    _lastStorySummary: summary,
    _emotionalTone: pending?.emotionalTone || "",
    _clearContinuationOnSuccess: nextChapter > 1,
  };
}

export function updateEverlastingThreadFromResult({
  previous,
  request = {},
  result = {},
  child = {},
} = {}) {
  const prior = normalizeEverlastingThread(previous, child);
  const returnedHero = result.heroState && typeof result.heroState === "object"
    ? result.heroState
    : {};
  const usedSeedId = result.usedSeed?.seedId || request.usedSeedIds?.at?.(-1);
  const realm = result.usedSeed?.setting || request.currentWorld;
  const nextChapter = Math.max(
    prior.chapterCount + (request.everlastingStory ? 1 : 0),
    Number(returnedHero.chapterNumber || 0),
    Number(request.chapterNumber || 0)
  );
  const mergedHero = {
    ...(prior.heroState || {}),
    ...returnedHero,
    childName: child.name || returnedHero.childName || prior.childName,
    chapterNumber: nextChapter,
    powers: list([...(prior.heroState?.powers || []), ...(returnedHero.powers || [])]),
    inventory: list([...(prior.heroState?.inventory || []), ...(returnedHero.inventory || [])]),
    visitedRealms: list([...(prior.heroState?.visitedRealms || []), ...(returnedHero.visitedRealms || []), realm]),
    recentRealms: list([...(prior.recentRealms || []), ...(returnedHero.recentRealms || []), realm], MAX_REALMS),
  };

  return {
    ...prior,
    childId: child.id || prior.childId,
    childName: child.name || prior.childName,
    coreDream: clean(request.coreDream || prior.coreDream),
    heroState: mergedHero,
    currentWorld: clean(request.currentWorld || realm || prior.currentWorld, 180),
    chapterCount: nextChapter,
    rollingSummary: clean(result.continuitySummary || returnedHero.continuitySummary || prior.rollingSummary, MAX_SUMMARY),
    recentRealms: list([...(prior.recentRealms || []), ...(returnedHero.recentRealms || []), realm], MAX_REALMS),
    usedSeedIds: list([...(prior.usedSeedIds || []), usedSeedId], 160),
    recurringCharacters: list([...(prior.recurringCharacters || []), ...(request._recurringCharacters || [])], 8),
    lastCliffhanger: clean(result.doorwayDiscovery || returnedHero.activeCliffhanger || prior.lastCliffhanger, 500),
    title: clean(result.title || prior.title, 180),
    paused: false,
    pendingChapter: {
      childId: child.id || prior.childId,
      childName: child.name || prior.childName,
      title: result.title || prior.title,
      summary: result.continuitySummary || prior.rollingSummary,
      emotionalTone: request._emotionalTone || "",
      recurringCharacters: list([...(prior.recurringCharacters || []), ...(request._recurringCharacters || [])], 8),
      chapterNumber: nextChapter,
    },
    updatedAt: new Date().toISOString(),
  };
}
