import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildEndlessEverlastingRequest, updateEverlastingThreadFromResult } from "../../public/modules/everlasting-engine.js";

const app = fs.readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
const ai = fs.readFileSync(new URL("../../services/ai-service.js", import.meta.url), "utf8");
const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");

test("Sleepy Story is a distinct imaginative pipeline and never consumes generic hot-cache prose", () => {
  assert.match(app, /mode !== "sleepy" && !hasSensitivityPreferences/);
  assert.match(app, /mode === "sleepy"\n\s*\? "sleepy"/);
  assert.match(ai, /SLEEPY STORY CONTRACT \(HARD\)/);
  assert.match(ai, /four clearly ordered phases/);
  assert.match(server, /validateSleepyStoryContract/);
  assert.match(server, /storyInputs\.mode === "sleepy"/);
});

test("Sleepy reader keeps its mode while Everlasting uses adventure reveal cadence", () => {
  assert.match(app, /input\?\.everlastingStory === true\n\s*\? "everlasting"/);
  assert.match(app, /if \(mode === "everlasting"\) return "adventure"/);
  assert.match(app, /mode === "sleepy"\n\s*\? "sleepy"/);
});

test("Everlasting Night 1 has an API-compatible payload and Night 2 preserves canon", () => {
  const child = { id: "child-1", name: "Dimitrie", age: 7, interests: ["wizard"] };
  const night1 = buildEndlessEverlastingRequest({ child, worldLabel: "Wizard Academy", dreamInput: "being a wizard" });
  assert.equal(night1.mode, "long-surprise");
  assert.equal(night1.everlastingStory, true);
  assert.equal(night1.chapterNumber, 1);
  assert.equal(night1.coreDream, "being a wizard");
  assert.ok(night1.coreCanon);
  assert.ok(night1.heroState);
  assert.ok(JSON.stringify(night1).length < 9500);

  const night1Result = {
    title: "Dimitrie and the Lantern Spell",
    continuitySummary: "Dimitrie learned the lantern spell and found a silver bridge.",
    doorwayDiscovery: "The silver bridge leads to the dragon library.",
    usedSeed: { seedId: "wizard-1", setting: "Wizard Academy" },
    heroState: { powers: ["lantern spell"], inventory: ["silver wand"], visitedRealms: ["Wizard Academy"] },
    dreamAdventure: { cohesion: { primaryWorld: "Wizard Academy", route: ["Academy", "Bridge", "Dragon Library"], causalRule: "Each spell reveals the next safe path.", supportingCast: [] } },
  };
  const thread = updateEverlastingThreadFromResult({ previous: null, request: night1, result: night1Result, child });
  const night2 = buildEndlessEverlastingRequest({ child, rawThread: thread });
  assert.equal(night2.chapterNumber, 2);
  assert.equal(night2.coreDream, "being a wizard");
  assert.match(night2._seriesContextOverride, /Resume:/);
  assert.ok(night2.usedSeedIds.includes("wizard-1"));
});

test("Everlasting duplicate completion cannot replace a newer night", () => {
  const prior = { childId: "child-1", chapterCount: 2, coreCanon: { coreDream: "being a wizard" }, heroState: { chapterNumber: 2 }, recentChapters: [] };
  const stale = updateEverlastingThreadFromResult({ previous: prior, request: { chapterNumber: 2 }, result: { heroState: { chapterNumber: 2 } }, child: { id: "child-1", name: "Dimitrie", age: 7 } });
  assert.equal(stale.chapterCount, 2);
  assert.equal(stale.coreCanon.coreDream, "being a wizard");
});
