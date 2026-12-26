import test from "node:test";
import assert from "node:assert/strict";
import {
  buildRecentTheme,
  buildStoryMemoryContext,
  mergeHeroState,
  normalizeRecentThemes,
  normalizeHeroState,
} from "../../services/story-memory.js";

test("recent themes are bounded to the last ten and retain safe signatures", () => {
  const themes = normalizeRecentThemes(Array.from({ length: 12 }, (_, index) => ({
    signature: `theme-${index}`,
    setting: `realm-${index}`,
  })));
  assert.equal(themes.length, 10);
  assert.equal(themes[0].signature, "theme-2");
  assert.equal(themes.at(-1).signature, "theme-11");
});

test("heroState accumulates powers, inventory, and realms without losing prior memory", () => {
  const first = normalizeHeroState({
    childName: "Dimitrie",
    age: "7",
    powers: ["flying"],
    inventory: ["Glowing map to Atlantis"],
    visitedRealms: ["Bedroom & Sky Pirate Ship"],
    activeCliffhanger: "The map points beneath the sea.",
    chapterNumber: 1,
  });
  const second = mergeHeroState(first, {
    powers: ["night-vision"],
    inventory: ["Pearl compass"],
    visitedRealms: ["Sunken Atlantis"],
    activeCliffhanger: "A golden doorway opens in the compass.",
    chapterNumber: 2,
  }, { childName: "Dimitrie", age: "7", chapterNumber: 2 });
  assert.deepEqual(second.powers, ["flying", "night-vision"]);
  assert.deepEqual(second.inventory, ["Glowing map to Atlantis", "Pearl compass"]);
  assert.deepEqual(second.visitedRealms, ["Bedroom & Sky Pirate Ship", "Sunken Atlantis"]);
  assert.equal(second.chapterNumber, 2);
  assert.equal(second.childName, "Dimitrie");
});

test("memory context explicitly requires fresh realms and preserves Everlasting ledger", () => {
  const context = buildStoryMemoryContext({
    recentThemes: [buildRecentTheme({ usedSeed: { setting: "Atlantis", plotFingerprint: "a1" }, title: "First", mode: "adventure" })],
    heroState: { childName: "Dimitrie", powers: ["flying"], visitedRealms: ["Atlantis"], chapterNumber: 2 },
    everlastingStory: true,
  });
  assert.equal(context.recentThemes.length, 1);
  assert.equal(context.heroState.childName, "Dimitrie");
  assert.match(context.rules.join(" "), /fresh realm/i);
});
