import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readAccessibilityPreferences, writeAccessibilityPreferences } from "../../public/modules/accessibility.js";
import { validateOtaManifest } from "../ota-manifest.mjs";

function storage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  };
}

test("Dyslexic preference persists on and off", () => {
  const local = storage();
  writeAccessibilityPreferences(local, { dyslexia: true, neuro: false });
  assert.deepEqual(readAccessibilityPreferences(local), { dyslexia: true, neuro: false });
  writeAccessibilityPreferences(local, { dyslexia: false, neuro: false });
  assert.deepEqual(readAccessibilityPreferences(local), { dyslexia: false, neuro: false });
});

test("Neurodivergent preference persists independently", () => {
  const local = storage();
  writeAccessibilityPreferences(local, { dyslexia: false, neuro: true });
  assert.deepEqual(readAccessibilityPreferences(local), { dyslexia: false, neuro: true });
});

test("both modes can be enabled together and profile aliases normalize", async () => {
  const local = storage();
  writeAccessibilityPreferences(local, { dyslexia: true, neuro: true });
  assert.deepEqual(readAccessibilityPreferences(local), { dyslexia: true, neuro: true });
  const { normalizeAccessibilityProfile } = await import("../../public/modules/accessibility.js");
  assert.deepEqual(normalizeAccessibilityProfile({ dyslexiaMode: true, neurodivergentMode: true }), { dyslexia: true, neuro: true });
});

test("backend carries and adapts both accessibility flags", async () => {
  const [server, prompt, app, css] = await Promise.all([
    readFile(new URL("../../server.js", import.meta.url), "utf8"),
    readFile(new URL("../../services/ai-service.js", import.meta.url), "utf8"),
    readFile(new URL("../../public/app.js", import.meta.url), "utf8"),
    readFile(new URL("../../public/styles/app-rebuild.css", import.meta.url), "utf8"),
  ]);
  assert.match(app, /payload\.dyslexiaMode = payload\.dyslexiaFriendly/);
  assert.match(app, /payload\.neurodivergentMode = payload\.neurodivergentFriendly/);
  assert.match(server, /body\("dyslexiaFriendly"\)\.optional\(\)\.isBoolean\(\)/);
  assert.match(server, /body\("neurodivergentFriendly"\)\.optional\(\)\.isBoolean\(\)/);
  assert.match(server, /body\("dyslexiaMode"\)\.optional\(\)\.isBoolean\(\)/);
  assert.match(server, /body\("neurodivergentMode"\)\.optional\(\)\.isBoolean\(\)/);
  assert.match(server, /dyslexiaFriendly: cleanAccessibility\.dyslexia/);
  assert.match(server, /neurodivergentFriendly: cleanAccessibility\.neurodivergent/);
  assert.match(server, /dyslexiaMode: cleanAccessibility\.dyslexia/);
  assert.match(server, /neurodivergentMode: cleanAccessibility\.neurodivergent/);
  assert.match(prompt, /DYSLEXIA MODE:.*10–15 words.*2–3 sentences.*familiar everyday vocabulary.*chronological flow/s);
  assert.match(prompt, /NEURODIVERGENT MODE:.*sudden loud noises.*startling surprises.*chaotic plot twists.*overwhelming sensory descriptions.*autistic, ADHD, and sensory-sensitive children/s);
  assert.match(css, /font-family: \"OpenDyslexic\", \"Lexend Reading\", Verdana/);
  assert.match(css, /letter-spacing: 0\.06em/);
  assert.match(css, /word-spacing: 0\.16em/);
  assert.match(css, /line-height: 1\.85/);
  assert.match(css, /background: #FAF6EE !important; color: #1F2421/);
  assert.match(css, /body\.neuro \*, body\.neuro \*::before, body\.neuro \*::after/);
});

test("OTA manifest accepts a secure production bundle", () => {
  const manifest = validateOtaManifest({
    version: "2026.12.15+42",
    url: "https://cdn.example.com/updates/saint-angels-stories.zip",
    sha256: "a".repeat(64),
    size: 1234,
    appId: "com.saintangelsstories.app",
    channel: "production",
  });
  assert.equal(manifest.sha256, "a".repeat(64));
});

test("OTA manifest rejects insecure, incomplete, or wrong-app payloads", () => {
  for (const change of [
    { url: "http://cdn.example.com/app.zip" },
    { sha256: "not-a-hash" },
    { size: 0 },
    { appId: "com.example.other" },
    { channel: "preview" },
  ]) {
    assert.throws(() => validateOtaManifest({
      version: "2026.12.15",
      url: "https://cdn.example.com/app.zip",
      sha256: "a".repeat(64),
      size: 1234,
      appId: "com.saintangelsstories.app",
      channel: "production",
      ...change,
    }));
  }
});
