import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { frameworkLoader } from "../../story-engine/runtime/framework-loader.js";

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
