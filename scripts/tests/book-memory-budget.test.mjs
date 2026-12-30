import test from "node:test";
import assert from "node:assert/strict";
import {
  EVERLASTING_LIMITS,
  normalizeCoreCanon as sharedNormalizeCoreCanon,
  normalizeEverlastingHeroState,
  normalizeEverlastingThread,
  normalizeRecentChapters as sharedNormalizeRecentChapters,
  updateEverlastingThreadFromResult,
} from "../../public/modules/everlasting-engine.js";
import {
  buildStoryMemoryContext,
  mergeHeroState,
  normalizeCoreCanon,
  normalizeDreamKeywords,
  normalizeHeroState,
  normalizeRecentChapters,
  normalizeRecentThemes,
  STORY_MEMORY_LIMITS,
} from "../../services/story-memory.js";

// Only pure local modules are imported: no provider SDK, network, cloud, or AI.
const child = { id: "local-budget-child", name: "Mara", age: "8" };
const canon = sharedNormalizeCoreCanon({
  coreDream: "become a mapmaker of living skies",
  heroIdentity: "Mara, the patient sky cartographer",
  keyPowers: ["listen to compass-hearts", "read star paths"],
  coreItems: ["brass star compass", "the original sky map"],
  coreCompanions: ["Nia"],
});
const label = (prefix, night) => `${prefix}-${String(night).padStart(2, "0")}`;
const nightsThrough = night => Array.from({ length: night }, (_, index) => index + 1);
const primaryWorld = "The Living Sky";
const location = night => `${primaryWorld} / map room ${String(night).padStart(2, "0")}`;
const supportingCast = [{ role: "speaking companion", character: "Nia", motive: "Help Mara map the connected star paths." }];
const routeStep = night => `${night === 1 ? primaryWorld : location(night - 1)} → ${label("star-path", night)} → ${location(night)}`;
const causalRule = night => `The repaired compass reveals ${label("star-path", night)}, opening the next connected map room.`;

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}

function contextInput(thread, night) {
  return {
    everlastingStory: true,
    coreCanon: thread.coreCanon,
    heroState: thread.heroState,
    recentChapters: thread.recentChapters,
    rollingSummary: thread.rollingSummary,
    recentThemes: nightsThrough(night).map(chapterNumber => ({
      signature: label("plot", chapterNumber), setting: location(chapterNumber),
      title: label("title", chapterNumber), chapterNumber, savedAt: 1,
    })),
    dreamKeywords: nightsThrough(night).map(chapterNumber => label("dream", chapterNumber)),
  };
}

// Distinct visited locations share one stable world; a seed setting alone is
// never evidence of travel. Fixed-width locations preserve the byte plateau.
let thread = normalizeEverlastingThread({ coreCanon: canon, currentWorld: primaryWorld, cohesion: { primaryWorld, supportingCast } }, child);
const fixtures = nightsThrough(35).map(night => {
  const previous = deepFreeze(thread);
  const before = structuredClone(previous);
  const result = deepFreeze({
    title: label("title", night),
    continuitySummary: `${label("night", night)}: Mara chooses the star path, repairs the compass, and opens the next connected map room. `.repeat(3),
    doorwayDiscovery: `${label("doorway", night)} marks the star path to the next map room in ${primaryWorld}.`,
    heroState: {
      powers: [label("power", night)], inventory: [label("item", night)],
      visitedRealms: [location(night)], usedSeedIds: [label("seed", night)],
    },
    usedSeed: { seedId: label("seed", night), setting: location(night) },
    dreamAdventure: { cohesion: {
      primaryWorld, supportingCast, causalRule: causalRule(night),
      route: [{ from: previous.currentWorld, via: label("star-path", night), to: location(night) }],
    } },
  });
  thread = updateEverlastingThreadFromResult({ previous, request: { chapterNumber: night }, result, child });
  return { night, previous, before, current: deepFreeze(thread) };
});

for (const { night, previous, before, current } of fixtures) {
  test(`Night ${night}: immutable canon, last-three model digest, and intact durable history`, () => {
    assert.deepEqual(previous, before, "shared chapter update must not mutate the previous full thread");
    const input = deepFreeze(contextInput(current, night));
    const inputBefore = structuredClone(input);
    const context = buildStoryMemoryContext(input);

    assert.deepEqual(context.coreCanon, canon);
    assert.deepEqual(context.heroState.coreCanon, canon);
    assert.deepEqual(current.coreCanon, canon);
    assert.deepEqual(current.heroState.coreCanon, canon);
    assert.equal(previous.currentWorld, night === 1 ? primaryWorld : location(night - 1));
    assert.equal(current.currentWorld, location(night));
    assert.equal(current.cohesion.primaryWorld, primaryWorld);
    assert.deepEqual(current.cohesion.route, nightsThrough(night).slice(-8).map(routeStep));
    assert.deepEqual(current.cohesion.supportingCast, supportingCast);
    assert.equal(current.cohesion.causalRule, causalRule(night));
    assert.equal(current.recentChapters.at(-1).setting, location(night));
    assert.equal(context.heroState.chapterNumber, night);
    for (const power of canon.keyPowers) assert.ok(context.heroState.powers.includes(power));
    for (const item of canon.coreItems) assert.ok(context.heroState.inventory.includes(item));
    assert.ok(context.heroState.powers.includes(label("power", night)));
    assert.ok(context.heroState.inventory.includes(label("item", night)));

    const durableNights = nightsThrough(night).slice(-5);
    const modelNights = nightsThrough(night).slice(-3);
    assert.deepEqual(current.recentChapters.map(chapter => chapter.chapterNumber), durableNights);
    assert.deepEqual(normalizeRecentChapters(current.recentChapters).map(chapter => chapter.chapterNumber), durableNights);
    assert.deepEqual(context.recentChapters.map(chapter => chapter.chapterNumber), modelNights);
    assert.deepEqual(context.recentChapters, current.recentChapters.slice(-3));
    assert.ok(context.rollingSummary.length <= 800);
    assert.equal(context.heroState.continuitySummary, context.rollingSummary);
    assert.equal(context.rollingSummary, current.rollingSummary.slice(0, 800));
    assert.ok(current.rollingSummary.length <= EVERLASTING_LIMITS.summary);
    if (night >= 5) assert.ok(current.rollingSummary.length > 800, "durable summary is not reduced to the model budget");

    assert.equal(context.recentThemes.length, Math.min(night, 10));
    assert.equal(context.dreamKeywords.length, Math.min(night, 12));
    assert.deepEqual(context.dreamKeywords, input.dreamKeywords.slice(-12));
    assert.deepEqual(context.recentThemes.map(theme => theme.chapterNumber), nightsThrough(night).slice(-10));
    assert.deepEqual(context.heroState.recentRealms, nightsThrough(night).slice(-8).map(location));
    assert.ok(context.heroState.powers.length <= 8);
    assert.ok(context.heroState.inventory.length <= 8);
    assert.ok(context.heroState.activeTraitsOrItems.length <= 8);
    assert.ok(context.heroState.visitedRealms.length <= 5);
    assert.equal(context.heroState.usedSeedIds, undefined, "full seed ledger stays local");

    for (const oldNight of nightsThrough(night)) {
      assert.ok(current.heroState.powers.includes(label("power", oldNight)));
      assert.ok(current.heroState.inventory.includes(label("item", oldNight)));
      assert.ok(current.heroState.visitedRealms.includes(location(oldNight)));
      assert.ok(current.heroState.usedSeedIds.includes(label("seed", oldNight)));
      assert.ok(current.usedSeedIds.includes(label("seed", oldNight)));
    }
    assert.equal(current.heroState.powers.length, canon.keyPowers.length + night);
    assert.equal(current.heroState.inventory.length, canon.coreItems.length + night);
    assert.equal(current.heroState.visitedRealms.length, night);
    assert.equal(current.heroState.usedSeedIds.length, night);
    if (night >= 5) {
      assert.ok(!context.heroState.powers.includes("power-01"), "older non-canon power is omitted only from the model projection");
      assert.ok(!context.heroState.inventory.includes("item-01"));
      assert.ok(current.heroState.powers.includes("power-01"));
      assert.ok(current.heroState.inventory.includes("item-01"));
    }
    assert.deepEqual(input, inputBefore, "model projection must not mutate any supplied full state");
    assert.deepEqual(previous, before);
  });
}

test("model context plateaus while durable memory continues growing through Night 35", () => {
  const contexts = fixtures.map(({ current, night }) => buildStoryMemoryContext(contextInput(current, night)));
  const bytes = contexts.map(context => Buffer.byteLength(JSON.stringify(context), "utf8"));
  // Fixed-width facts and saturated recent windows make the whole model memory
  // constant-sized; later chapters must not leak the growing durable ledgers.
  // By Night 19 all ten recent theme chapter numbers are also two digits.
  assert.equal(new Set(bytes.slice(18)).size, 1);
  assert.ok(bytes.at(-1) < 12000);
  assert.ok(Buffer.byteLength(JSON.stringify(fixtures.at(-1).current)) > Buffer.byteLength(JSON.stringify(fixtures[18].current)));
});

test("shared normalizer exports and durable limits remain unchanged", () => {
  assert.equal(normalizeCoreCanon, sharedNormalizeCoreCanon);
  assert.equal(normalizeHeroState, normalizeEverlastingHeroState);
  assert.equal(normalizeRecentChapters, sharedNormalizeRecentChapters);
  assert.equal(EVERLASTING_LIMITS.recentChapters, 5);
  assert.equal(EVERLASTING_LIMITS.summary, 1200);
  assert.equal(STORY_MEMORY_LIMITS.MAX_CHAPTERS, 5);
  assert.equal(STORY_MEMORY_LIMITS.MAX_SUMMARY, 1200);
  assert.equal(STORY_MEMORY_LIMITS.MAX_ARRAY_ITEMS, Infinity);
  assert.equal(STORY_MEMORY_LIMITS.MAX_MODEL_CHAPTERS, 3);
  assert.equal(STORY_MEMORY_LIMITS.MAX_MODEL_SUMMARY, 800);
});

test("model chapter projection is newest-three after shared sorting and deduplication", () => {
  const chapters = deepFreeze([7, 1, 5, 2, 6, 3, 4].map(chapterNumber => ({
    chapterNumber, summary: "s".repeat(200), setting: "r".repeat(120), doorwayDiscovery: "d".repeat(200),
  })).concat([{ chapterNumber: 7, discoveries: "latest summary", gentleUnresolvedCuriosity: "latest door" }]));
  const before = structuredClone(chapters);
  const context = buildStoryMemoryContext({ recentChapters: chapters });
  assert.deepEqual(context.recentChapters.map(chapter => chapter.chapterNumber), [5, 6, 7]);
  assert.deepEqual(normalizeRecentChapters(chapters).map(chapter => chapter.chapterNumber), [3, 4, 5, 6, 7]);
  assert.equal(context.recentChapters[0].summary.length, 120);
  assert.equal(context.recentChapters[0].setting.length, 80);
  assert.equal(context.recentChapters[0].doorwayDiscovery.length, 120);
  assert.equal(context.recentChapters.at(-1).summary, "latest summary");
  assert.equal(context.recentChapters.at(-1).doorwayDiscovery, "latest door");
  assert.deepEqual(chapters, before);
});

test("explicit and fallback summaries are model-bounded without changing maximum-sized CoreCanon", () => {
  const maximumCanon = deepFreeze(sharedNormalizeCoreCanon({
    coreDream: "d".repeat(240), heroIdentity: "h".repeat(80),
    keyPowers: Array.from({ length: 4 }, (_, index) => `${index}${"p".repeat(47)}`),
    coreItems: Array.from({ length: 4 }, (_, index) => `${index}${"i".repeat(47)}`),
    coreCompanions: Array.from({ length: 4 }, (_, index) => `${index}${"c".repeat(47)}`),
  }));
  const hero = deepFreeze(normalizeHeroState({ continuitySummary: "f".repeat(1200) }, { coreCanon: maximumCanon }));
  for (const rollingSummary of ["", "e".repeat(1800)]) {
    const context = buildStoryMemoryContext({ everlastingStory: true, coreCanon: maximumCanon, heroState: hero, rollingSummary });
    assert.equal(context.rollingSummary.length, 800);
    assert.equal(context.heroState.continuitySummary, context.rollingSummary);
    assert.deepEqual(context.coreCanon, maximumCanon);
    assert.deepEqual(context.heroState.coreCanon, maximumCanon);
    assert.deepEqual(context.heroState.powers, maximumCanon.keyPowers);
    assert.deepEqual(context.heroState.inventory, maximumCanon.coreItems);
  }
  assert.equal(hero.continuitySummary.length, 1200);
});

test("theme, keyword and realm projections stay bounded for oversized local inputs", () => {
  const input = deepFreeze({
    everlastingStory: true, coreCanon: canon,
    heroState: { coreCanon: canon, recentRealms: Array.from({ length: 1000 }, (_, index) => label("realm", index)) },
    recentThemes: Array.from({ length: 1000 }, (_, index) => ({ signature: `${index}${"x".repeat(1000)}`, setting: "s".repeat(1000) })),
    dreamKeywords: Array.from({ length: 1000 }, (_, index) => `${index}${"k".repeat(1000)}`),
  });
  const before = structuredClone(input);
  const context = buildStoryMemoryContext(input);
  assert.equal(context.recentThemes.length, 10);
  assert.ok(context.recentThemes.every(theme => theme.signature.length <= 700 && theme.setting.length <= 180));
  assert.equal(context.dreamKeywords.length, 12);
  assert.ok(context.dreamKeywords.every(keyword => keyword.length <= 80));
  assert.equal(context.heroState.recentRealms.length, 8);
  assert.deepEqual(context.heroState.recentRealms, input.heroState.recentRealms.slice(-8));
  assert.deepEqual(input, before);
  assert.deepEqual(normalizeDreamKeywords("maps, Maps; flying\n<stars>; !; a"), ["maps", "flying", "stars"]);
  assert.deepEqual(normalizeDreamKeywords(null), []);
  assert.equal(normalizeDreamKeywords(input.dreamKeywords).length, 1000, "durable keyword normalization must not discard history");
  for (const limit of [1000, Infinity, NaN]) assert.equal(normalizeRecentThemes(input.recentThemes, limit).length, 10);
  for (const limit of [0, -1]) assert.deepEqual(normalizeRecentThemes(input.recentThemes, limit), []);
  assert.equal(normalizeRecentThemes(input.recentThemes, 2).length, 2);
});

test("mutating returned model memory cannot mutate prior full state", () => {
  const input = contextInput(structuredClone(fixtures.at(-1).current), 35);
  const before = structuredClone(input);
  const context = buildStoryMemoryContext(input);
  context.coreCanon.keyPowers.push("projection-only canon edit");
  context.heroState.powers.push("projection-only power");
  context.heroState.inventory.length = 0;
  context.heroState.recentRealms.length = 0;
  context.heroState.visitedRealms.length = 0;
  context.recentChapters[0].summary = "projection-only digest";
  context.recentThemes[0].signature = "projection-only theme";
  context.dreamKeywords.push("projection-only keyword");
  assert.deepEqual(input, before);
});

test("merging a model-only delta into the full shared ledger retains old non-canon powers and items", () => {
  const previous = fixtures.at(-1).current.heroState;
  const before = structuredClone(previous);
  const context = buildStoryMemoryContext({ everlastingStory: true, heroState: previous, coreCanon: canon });
  const candidate = deepFreeze({
    powers: [...context.heroState.powers, "power-36"],
    inventory: [...context.heroState.inventory, "item-36"],
    visitedRealms: [location(36)], usedSeedIds: ["seed-36"], recentRealms: [location(36)],
  });
  const options = { childName: child.name, age: child.age, chapterNumber: 36, coreCanon: canon };
  const merged = mergeHeroState(previous, candidate, options);
  assert.deepEqual(merged, normalizeEverlastingHeroState(candidate, { ...options, previous }));
  assert.equal(merged.powers.length, canon.keyPowers.length + 36);
  assert.equal(merged.inventory.length, canon.coreItems.length + 36);
  for (const night of nightsThrough(36)) {
    assert.ok(merged.powers.includes(label("power", night)));
    assert.ok(merged.inventory.includes(label("item", night)));
    assert.ok(merged.visitedRealms.includes(location(night)));
    assert.ok(merged.usedSeedIds.includes(label("seed", night)));
  }
  assert.deepEqual(merged.coreCanon, canon);
  assert.deepEqual(previous, before);
});
