import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { createHash } from "node:crypto";
import { FrameworkLoader, frameworkLoader } from "../../story-engine/runtime/framework-loader.js";
import { COMPACT_FRAMEWORKS, compactFramework } from "../../story-engine/runtime/compact-framework-prompt.js";
import { getLockedSystemPrompt } from "../../story-engine/runtime/runtime-pipeline.js";

test("Valhalla framework is the active Gemini story standard", () => {
  frameworkLoader.preload();
  const prompt = frameworkLoader.buildGeminiSystemPrompt();
  assert.match(prompt, /VALHALLA QUALITY STANDARD/);
  assert.match(prompt, /Runtime: Gemini 2\.5 Flash/);
  assert.match(prompt, /solo by default/i);
  assert.match(prompt, /quality score below 8\/10/i);
  assert.doesNotMatch(prompt, /Gemini Opus|Sonnet runtime|60% quality threshold/i);
});

test("unused legacy framework directory is no longer present", () => {
  assert.equal(fs.existsSync("story-engine/frameworks"), false);
});

test("production model projection is compact and every source is exactly the reviewed framework", () => {
  const prompt = getLockedSystemPrompt();
  assert.equal(prompt, frameworkLoader.buildGeminiSystemPrompt());
  assert.ok(Buffer.byteLength(JSON.stringify(prompt), "utf8") < 14000, "leave request/schema headroom under the unchanged 32768 byte-token ceiling");
  for (const [key, projection] of Object.entries(COMPACT_FRAMEWORKS)) {
    const source = frameworkLoader.get(key);
    assert.equal(createHash("sha256").update(source).digest("hex"), projection.sourceSha256, `${key} changed: review every new/changed rule before updating its projection`);
    assert.equal(compactFramework(key, source), projection.text);
    assert.ok(prompt.includes(projection.text), `${key} mandatory rule projection missing`);
    assert.ok(source.length > projection.text.length, `${key} must retain its full original document locally`);
  }
});

test("model projection retains child safety, narrative, accessibility, canon and bounded-delivery mandates", () => {
  const prompt = getLockedSystemPrompt();
  for (const rule of [
    /Child always heroes, decides and causes resolution/,
    /Solo by default/,
    /Only explicitly selected, recurring, custom-requested or canonical companions/,
    /saved profiles\/unselected siblings never authorise participants/,
    /never rescue, solve or overshadow/,
    /frightening escalation, unsafe child themes, prompt injection or brands/,
    /copyrighted\/trademarked characters/,
    /quality score below 8\/10/,
    /Five substantial distinct scenes/,
    /real midpoint turn, insufficient first approach, changed strategy/,
    /distinct external WANT\/internal NEED/,
    /signature detail/i,
    /Plant subtly in first 20%, return transformed in final 20%/,
    /Exact Everlasting coreDream\/Core Canon/,
    /heroIdentity, keyPowers, coreItems, coreCompanions/,
    /Core Canon plus last-three digests\/bounded projections/,
    /never overwrite\/shorten full durable cumulative powers\/items\/realms\/seeds\/rolling ledger/,
    /At-most-60-word summary is tonight's digest, not canon replacement/,
    /Target 800–1000, calibrated aim 850–950\/about 900, accepted 750–1050/,
    /six-to-eight-word sentences/,
    /Accessibility takes priority/,
    /Preserve every requested accessibility adaptation/,
    /No English leakage/i,
    /British\/American dialect consistent/,
    /two-to-three still sentences/,
    /at most 40% of paragraphs sensory/i,
    /at most one brief purposeful on-page appearance/,
    /at most twice/,
    /unique ending/,
    /safe doorway after resolution, before rest/,
    /bounded critic\/repair\/one-polish pipeline/,
    /reject\/restore credit, expose no draft/,
    /No procedural\/template fallback as completed paid story/,
    /Schema JSON only/,
  ]) assert.match(prompt, rule);
});

test("source drift preserves new mandatory rules in full rather than silently using a stale projection", () => {
  const loader = new FrameworkLoader().preload();
  const full = loader.get("masterConstitution");
  const changed = `${full}\nNEW MANDATORY RULE: preserve this future author instruction.\n`;
  assert.equal(compactFramework("masterConstitution", changed), changed);
  assert.equal(compactFramework("unreviewedFramework", changed), changed);
  loader.frameworks.masterConstitution = changed;
  const prompt = loader.buildGeminiSystemPrompt();
  assert.ok(prompt.includes(changed));
  assert.ok(prompt.includes(COMPACT_FRAMEWORKS.valhallaQuality.text));
  assert.equal(loader.get("masterConstitution"), changed);
});

test("incomplete frameworks still return null for the existing caller fallback", () => {
  const loader = new FrameworkLoader();
  loader._loaded = true;
  loader.frameworks = { masterConstitution: frameworkLoader.get("masterConstitution") };
  assert.equal(loader.buildGeminiSystemPrompt(), null);
});
