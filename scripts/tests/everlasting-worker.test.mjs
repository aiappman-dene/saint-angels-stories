import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { GoogleGenAI } from "@google/genai";
import { createStorySeed, generateStory, GEMINI_MODEL, normalizeStoryResult } from "../../services/ai-service.js";
import { ADVENTURE_BLUEPRINTS, DREAMBRAIN_POLICY_VERSION } from "../../public/modules/dreambrain.js";
import { STORY_HELPER_MODEL } from "../../services/story-quality-passes.js";
import { DREAM_SEED_BANK } from "../../services/dream-seed-bank.js";
import {
  normalizeCoreCanon as sharedCoreCanon,
  normalizeEverlastingHeroState,
  normalizeRecentChapters as sharedRecentChapters,
  projectEverlastingHeroState,
} from "../../public/modules/everlasting-engine.js";
import {
  buildStoryMemoryContext,
  buildRecentTheme,
  mergeHeroState,
  normalizeCoreCanon,
  normalizeDreamKeywords,
  normalizeHeroState,
  normalizeRecentChapters,
  normalizeRecentThemes,
  STORY_MEMORY_LIMITS,
  themeSignature,
} from "../../services/story-memory.js";

const { GoogleAuth } = createRequire(import.meta.resolve("@google/genai"))("google-auth-library");
test.beforeEach(t => {
  t.mock.method(globalThis, "fetch", () => { throw new Error("NETWORK_FORBIDDEN"); });
  t.mock.method(GoogleAuth.prototype, "getRequestHeaders", async () => { throw new Error("LIVE_AUTH_FORBIDDEN"); });
  t.mock.method(GoogleAuth.prototype, "getApplicationDefaultAsync", async () => { throw new Error("ADC_DISCOVERY_FORBIDDEN"); });
});

test("Everlasting hero keeps more than thirty durable powers, items, and realms", () => {
  const prior = normalizeHeroState({
    childName: "Mara",
    age: "8",
    powers: Array.from({ length: 35 }, (_, i) => `power-${i}`),
    inventory: Array.from({ length: 35 }, (_, i) => `item-${i}`),
    visitedRealms: Array.from({ length: 35 }, (_, i) => `realm-${i}`),
    recentRealms: ["old-a", "old-b"],
    chapterNumber: 8,
  });
  const next = normalizeHeroState({
    powers: ["power-new"],
    inventory: ["item-new"],
    visitedRealms: ["realm-new"],
    recentRealms: ["fresh-a", "fresh-b"],
    chapterNumber: 9,
  }, { previous: prior, childName: "Mara", age: 8, chapterNumber: 9 });

  assert.ok(next.powers.length >= 36);
  assert.ok(next.inventory.length >= 36);
  assert.ok(next.visitedRealms.length >= 36);
  assert.equal(next.powers[0], "power-0");
  assert.equal(next.inventory.at(-1), "item-new");
  assert.deepEqual(next.recentRealms, ["old-a", "old-b", "fresh-a", "fresh-b"]);
});

test("model memory retains original canon, recent items, and last three chapter digests", () => {
  const canon = normalizeCoreCanon({
    coreDream: "become a mapmaker of living skies",
    heroIdentity: "Mara, the patient sky cartographer",
    keyPowers: ["listen to compass-hearts"],
    coreItems: ["brass star compass"],
    coreCompanions: ["Nia"],
  });
  const hero = normalizeHeroState({
    childName: "Mara",
    powers: ["listen to compass-hearts", "new echo-sight"],
    inventory: ["brass star compass", "fresh ribbon map"],
    visitedRealms: ["Cloud Orchard"],
    recentRealms: ["Cloud Orchard", "Doorway Quay"],
    coreCanon: canon,
    chapterNumber: 9,
  }, { coreCanon: canon, childName: "Mara", age: 8, chapterNumber: 9 });
  const context = buildStoryMemoryContext({
    everlastingStory: true,
    coreCanon: canon,
    heroState: hero,
    recentChapters: Array.from({ length: 7 }, (_, i) => ({ chapterNumber: i + 1, summary: `chapter-${i + 1}`, setting: `realm-${i + 1}` })),
    rollingSummary: "A rolling digest of the latest journey.",
  });

  assert.equal(context.coreCanon.coreDream, "become a mapmaker of living skies");
  assert.deepEqual(context.coreCanon.coreItems, ["brass star compass"]);
  assert.ok(context.heroState.activeTraitsOrItems.includes("fresh ribbon map"));
  assert.equal(context.recentChapters.length, 3);
  assert.equal(context.recentChapters[0].chapterNumber, 5);
  assert.equal(context.rollingSummary, "A rolling digest of the latest journey.");
});

const canonFixture = () => normalizeCoreCanon({
  coreDream: "become a mapmaker of living skies",
  heroIdentity: "Mara, the patient sky cartographer",
  keyPowers: ["listen to compass-hearts"],
  coreItems: ["brass star compass"],
  coreCompanions: ["Nia"],
});

const fullHeroFixture = (count = 12050) => normalizeHeroState({
  childName: "Mara", age: "8", chapterNumber: 8, coreCanon: canonFixture(),
  powers: Array.from({ length: count }, (_, i) => `power-${i}`),
  inventory: Array.from({ length: count }, (_, i) => `item-${i}`),
  visitedRealms: Array.from({ length: count }, (_, i) => `realm-${i}`),
  usedSeedIds: Array.from({ length: count }, (_, i) => `seed-${i}`),
  recentRealms: Array.from({ length: 8 }, (_, i) => `recent-${i}`),
  activeCliffhanger: "Follow the paper doorway to the next map.",
});

function resultFixture() {
  return {
    title: "Mara and the Ribbon Map",
    storyBible: {
      protagonistWant: "Mara wants to restore the sky map", protagonistNeed: "Mara must listen patiently",
      actTwoFlaw: "Mara measures before listening", worldRule: "Each map line needs a careful question",
      immutableTraits: ["brass star compass", "patient voice"],
    },
    beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: "uncertainty -> curiosity", obstacleOrReversal: "the map folds away", sensoryDetail: "paper rustles" })),
    sections: Array.from({ length: 5 }, (_, i) => `Mara opened the paper doorway and carefully traced a route through scene ${i + 1}. She listened before measuring, tested the compass against the ribbon, then chose a slower path. The changed line revealed a useful clue, so Mara made another careful choice before continuing towards a peaceful return to bedtime.`),
    continuitySummary: "Mara restored the sky map by listening carefully.",
    doorwayDiscovery: "A warm paper doorway opens towards a new map.",
    heroState: {
      chapterNumber: 900, powers: ["new echo-sight"], inventory: ["fresh ribbon map"],
      visitedRealms: [], usedSeedIds: [], recentRealms: ["model-invented-recency"],
      coreCanon: { coreDream: "replace the sky map with an unrelated bakery" },
    },
    usedSeed: { seedId: "new-seed", setting: "Fresh Ribbon Quay" },
  };
}

test("worker exports use the shared pure normalizers and keep theme compatibility", () => {
  assert.equal(normalizeCoreCanon, sharedCoreCanon);
  assert.equal(normalizeHeroState, normalizeEverlastingHeroState);
  assert.equal(normalizeRecentChapters, sharedRecentChapters);
  assert.equal(STORY_MEMORY_LIMITS.MAX_ARRAY_ITEMS, Infinity);
  assert.deepEqual(normalizeDreamKeywords("maps, Maps; flying"), ["maps", "flying"]);
  assert.equal(themeSignature({ usedSeed: { plotFingerprint: "sky-map" } }), "sky-map");
  const theme = buildRecentTheme({ usedSeed: { seedId: "map-1", setting: "Sky Quay" }, title: "A Map", mode: "magic", chapterNumber: 2 });
  assert.equal(theme.seedId, "map-1");
  assert.equal(theme.chapterNumber, 2);
  assert.equal(normalizeRecentThemes(Array.from({ length: 12 }, () => theme)).length, 10);
});

test("durable ledgers remain unlimited, deduplicated, and immutable across merges", () => {
  const prior = fullHeroFixture();
  const before = structuredClone(prior);
  const next = mergeHeroState(prior, {
    powers: ["power-0", "new-power", "new-power"],
    inventory: ["item-0", "new-item"], visitedRealms: ["realm-0", "new-realm"],
    usedSeedIds: ["seed-0", "new-seed"],
  }, { childName: "Mara", age: 8, chapterNumber: 9, coreCanon: canonFixture(), doorwayDiscovery: "New door" });
  assert.equal(next.powers.length, 12052);
  assert.equal(next.inventory.length, 12052);
  assert.equal(next.visitedRealms.length, 12051);
  assert.equal(next.usedSeedIds.length, 12051);
  assert.ok(next.powers.includes("power-12049"));
  assert.equal(next.usedSeedIds.at(-1), "new-seed");
  assert.equal(next.activeCliffhanger, "New door");
  assert.deepEqual(prior, before);
});

test("prompt memory uses shared core plus latest projection without leaking durable ledgers", () => {
  const hero = fullHeroFixture();
  const canon = canonFixture();
  const context = buildStoryMemoryContext({ everlastingStory: true, heroState: hero, rollingSummary: "x".repeat(1500) });
  const expected = projectEverlastingHeroState(hero, canon);
  for (const key of Object.keys(expected)) assert.deepEqual(context.heroState[key], expected[key]);
  assert.deepEqual(context.coreCanon, canon);
  assert.ok(context.heroState.powers.includes(canon.keyPowers[0]));
  assert.ok(context.heroState.powers.includes("power-12049"));
  assert.ok(context.heroState.inventory.includes("item-12049"));
  assert.ok(context.heroState.powers.length <= 8);
  assert.ok(context.heroState.inventory.length <= 8);
  assert.equal(context.heroState.visitedRealms.length, 5);
  assert.equal(context.heroState.recentRealms.length, 8);
  assert.equal(context.heroState.activeTraitsOrItems.length, 8);
  assert.equal(context.heroState.usedSeedIds, undefined);
  assert.equal(context.rollingSummary.length, 800);
  assert.equal(context.heroState.continuitySummary.length, 800);
  assert.equal(JSON.stringify(context).includes('"power-0"'), false);
  assert.equal(hero.powers.length, 12051);
});

test("model chapter memory is sorted, deduplicated and restricted to newest three", () => {
  const chapters = [7, 1, 5, 2, 6, 3, 4].map((chapterNumber) => ({ chapterNumber, summary: "s".repeat(200), setting: "r".repeat(120), doorwayDiscovery: "d".repeat(200) }));
  chapters.push({ chapterNumber: 7, discoveries: "newest summary", gentleUnresolvedCuriosity: "newest door" });
  const recent = buildStoryMemoryContext({ recentChapters: chapters }).recentChapters;
  assert.deepEqual(recent.map((chapter) => chapter.chapterNumber), [5, 6, 7]);
  assert.equal(recent[0].summary.length, 120);
  assert.equal(recent[0].setting.length, 80);
  assert.equal(recent[0].doorwayDiscovery.length, 120);
  assert.equal(recent.at(-1).summary, "newest summary");
  assert.equal(recent.at(-1).doorwayDiscovery, "newest door");
});

test("result normalization forces the requested night, appends realm, and retains full authoritative ledgers", () => {
  for (const placement of ["heroState", "storyMemory"]) {
    for (const modelChapter of [0, 900]) {
      const prior = fullHeroFixture();
      const draft = resultFixture();
      draft.heroState.chapterNumber = modelChapter;
      const inputs = { name: "Mara", age: 8, language: "en-GB", everlastingStory: true, chapterNumber: 9,
        ...(placement === "heroState" ? { heroState: prior } : { storyMemory: { heroState: prior } }) };
      const result = normalizeStoryResult(draft, inputs);
      assert.equal(result.heroState.chapterNumber, 9);
      assert.equal(result.heroState.powers.length, 12052);
      assert.equal(result.heroState.inventory.length, 12052);
      assert.equal(result.heroState.visitedRealms.length, 12051);
      assert.equal(result.heroState.usedSeedIds.length, 12051);
      assert.deepEqual(result.heroState.recentRealms, [...prior.recentRealms.slice(1), "Fresh Ribbon Quay"]);
      assert.equal(result.heroState.usedSeedIds.at(-1), "new-seed");
      assert.equal(result.heroState.visitedRealms.at(-1), "Fresh Ribbon Quay");
      assert.deepEqual(result.coreCanon, canonFixture());
      assert.deepEqual(result.heroState.coreCanon, canonFixture());
      assert.equal(result.heroState.activeCliffhanger, result.doorwayDiscovery);
    }
  }
});

test("result realm and seed ledger use selected seed fallbacks when the model omits them", () => {
  const draft = resultFixture();
  draft.usedSeed = {};
  const result = normalizeStoryResult(draft, { name: "Mara", language: "en-GB", everlastingStory: true, chapterNumber: 1, seed: { seedId: "selected-id", setting: "Selected Quay" } });
  assert.equal(result.heroState.chapterNumber, 1);
  assert.deepEqual(result.heroState.recentRealms, ["Selected Quay"]);
  assert.deepEqual(result.heroState.visitedRealms, ["Selected Quay"]);
  assert.deepEqual(result.heroState.usedSeedIds, ["selected-id"]);
});

test("seed fallback finds an eligible bank seed even with an adversarial constant RNG", () => {
  const eligibleSeed = DREAM_SEED_BANK.at(-1);
  const seed = createStorySeed([], () => 0, { usedSeedIds: DREAM_SEED_BANK.slice(0, -1).map((item) => item.seedId) });
  assert.equal(seed.seedId, eligibleSeed.seedId);
  assert.equal(seed.setting, eligibleSeed.theme);
});

test("seed fallback never ignores excluded realms and treats categories as a soft preference", () => {
  const seed = createStorySeed([], () => 0, { recentRealms: DREAM_SEED_BANK.slice(0, -1).map((item) => item.theme.toUpperCase()) });
  assert.equal(seed.seedId, DREAM_SEED_BANK.at(-1).seedId);
  const last = DREAM_SEED_BANK.at(-1);
  const sameCategory = createStorySeed([{ category: last.category, seedId: "other-seed" }], () => 0, { usedSeedIds: DREAM_SEED_BANK.slice(0, -1).map((item) => item.seedId) });
  assert.equal(sameCategory.seedId, last.seedId);
});

test("finite seed bank exhaustion yields novel procedural seeds without ignoring previous procedural exclusions", () => {
  for (const exclusions of [
    { usedSeedIds: DREAM_SEED_BANK.map((seed) => seed.seedId) },
    { recentRealms: DREAM_SEED_BANK.map((seed) => seed.theme) },
    { visitedRealms: DREAM_SEED_BANK.map((seed) => seed.theme) },
  ]) {
    const first = createStorySeed([], () => 0, exclusions);
    const second = createStorySeed([], () => 0, { ...exclusions, usedSeedIds: [...(exclusions.usedSeedIds || []), first.seedId], recentRealms: [...(exclusions.recentRealms || []), first.setting] });
    assert.equal(first.category, "procedural");
    assert.equal(second.category, "procedural");
    assert.notEqual(first.seedId, second.seedId);
    assert.notEqual(first.setting, second.setting);
    assert.ok(!DREAM_SEED_BANK.some((seed) => seed.theme === first.setting || seed.seedId === first.seedId));
  }
});

test("both planning and prose preserve exact dream and canon companions with bounded memory and no paid requests", async (t) => {
  const savedEnv = Object.fromEntries(["GOOGLE_CLOUD_PROJECT", "GEMINI_API_KEY", "GOOGLE_API_KEY"].map((key) => [key, process.env[key]]));
  process.env.GOOGLE_CLOUD_PROJECT = "offline-everlasting-test";
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  t.after(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  });
  const modelPrototype = Object.getPrototypeOf(new GoogleGenAI({ vertexai: true, project: "offline-everlasting-test", location: "global" }).models);
  const requests = [];
  const intercept = async (request) => {
    requests.push(request);
    assert.ok(requests.length <= 2, "unexpected model request");
    return { text: JSON.stringify(requests.length === 1 ? { storyBible: resultFixture().storyBible, beatSheet: resultFixture().beatSheet } : resultFixture()), usageMetadata: { candidatesTokenCount: 0 } };
  };
  // Catch both SDK routing branches before any network/ADC call can occur.
  t.mock.method(modelPrototype, "generateContentInternal", intercept);
  t.mock.method(modelPrototype, "generateContentWithContinuation", intercept);
  t.mock.method(Math, "random", () => 0);
  const hero = fullHeroFixture(200);
  hero.usedSeedIds.push(...ADVENTURE_BLUEPRINTS.map((seed) => seed.seedId));
  const result = await generateStory({ systemPrompt: "LEGACY_BABYISH_POLICY_MUST_NOT_RUN", runtimeContext: {
    name: "Mara", age: 8, language: "en-GB", everlastingStory: true, chapterNumber: 9,
    customIdea: "an unrelated bakery idea", coreDream: "an untrusted replacement idea", heroState: hero,
    recentChapters: Array.from({ length: 12 }, (_, i) => ({ chapterNumber: i + 1, summary: `summary-${i + 1}` })),
    rollingSummary: "x".repeat(1500),
  } });
  assert.equal(requests.length, 2);
  for (const request of requests) {
    const isPlanning = !request.config.systemInstruction;
    assert.equal(request.model, isPlanning ? STORY_HELPER_MODEL : GEMINI_MODEL);
    assert.equal(request.model, isPlanning ? "gemini-3.5-flash-lite" : "gemini-3.5-flash");
    assert.deepEqual(request.config.thinkingConfig, { thinkingLevel: isPlanning ? "MINIMAL" : "LOW" });
    assert.equal(request.config.temperature, undefined);
    assert.equal(request.config.maxOutputTokens, 4096);
    assert.equal(request.config.responseMimeType, "application/json");
    assert.ok(request.contents.includes("MANDATORY EXACT coreDream / CORE CANON PRIORITY"));
    assert.ok(request.contents.includes(canonFixture().coreDream));
    assert.ok(request.contents.includes("Never replace, dilute, or redirect"));
    assert.ok(request.contents.includes('Requested companions: ["Nia"].'));
    assert.match(request.contents, /Permitted genre-native fictional living cast:/);
    assert.match(request.contents, /Introduce each chosen character by name, role and motive before acting/);
    assert.match(request.contents, /Never invent an unrequested sibling, real person or rescuer/);
    assert.match(request.contents, /Explicit solo=false overrides accompanying helpers; parent exclusions override all cast/);
    assert.match(request.contents, /The child remains the decisive solver/);
    assert.ok(!request.contents.includes('"power-0"'));
    assert.ok(!request.contents.includes('"item-0"'));
    assert.ok(!request.contents.includes('"realm-0"'));
    assert.ok(!request.contents.includes('"seed-0"'));
    assert.ok(request.contents.includes('"power-199"'));
    assert.ok(request.contents.includes('"item-199"'));
    assert.ok(request.contents.includes("brass star compass"));
    assert.ok(!JSON.stringify(request).includes("LEGACY_BABYISH_POLICY_MUST_NOT_RUN"));
    assert.ok(JSON.stringify(request).includes("Saint Angels Stories Dreambrain"));
  }
  const planningLine = requests[0].contents.split("\n").find((line) => line.startsWith("Request context: "));
  const planning = JSON.parse(planningLine.slice("Request context: ".length));
  assert.equal(planning.coreDream, canonFixture().coreDream);
  assert.deepEqual(planning.requestedCompanions, ["Nia"]);
  assert.equal(planning.rollingSummary.length, 800);
  assert.deepEqual(planning.recentChapters.map((chapter) => chapter.chapterNumber), [10, 11, 12]);
  assert.ok(planning.heroState.powers.length <= 8);
  assert.ok(planning.heroState.inventory.length <= 8);
  assert.ok(planning.usedSeedIds.length <= 32);
  assert.ok(planning.recentRealms.length <= 8);
  assert.ok(requests[0].contents.includes('procedural-v1-'));
  assert.equal(result.storyPolicyVersion, DREAMBRAIN_POLICY_VERSION);
  assert.equal(Boolean(result.dreamAdventure.lore), Boolean(result.dreamAdventure.loreId), "only compatible selected lore may supply a factual claim");
  if (result.dreamAdventure.lore) assert.match(result.dreamAdventure.lore.sourceUrl, /^https:\/\//);
  else assert.match(requests[0].contents, /if none is supplied or compatible, state that and never invent a factual claim/);
  assert.equal(result.heroState.chapterNumber, 9);
  assert.ok(result.heroState.powers.includes("power-0"), "normalization must still use the full authoritative input");
  assert.equal(result.heroState.usedSeedIds.length, hero.usedSeedIds.length + 1);
});
