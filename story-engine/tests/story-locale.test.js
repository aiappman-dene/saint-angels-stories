import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { normalizeContentLanguage, isContentLanguage, storedStoryLanguage, countContentWords, hasEnglishLeak } from "../../public/modules/story-locale.js";
import { createStoryReader, createStoryViewGuard, storyDisplayPresentation } from "../../public/modules/story-reader.js";
import { normalizeStoryResult, generateStory } from "../../services/ai-service.js";
import { translateStoryContent, validateStoryTranslation } from "../../services/story-translation.js";
import { scoreLocalizedStoryQuality } from "../../services/localized-story-quality.js";
import { buildRuntimeContext } from "../runtime/runtime-context.js";
import { applyPostProcessing } from "../runtime/story-runtime.js";

assert.equal(normalizeContentLanguage("EN-us"), "en-US");
assert.equal(normalizeContentLanguage("zh"), "zh-CN");
assert.equal(isContentLanguage("xx"), false);
assert.equal(storedStoryLanguage({ title: "Old story" }), null, "Legacy stories must not be assumed to match the active UI language");
assert.equal(storedStoryLanguage({ dialect: "fr" }), "fr");
assert.ok(countContentWords("小明发现一颗星星。夜晚安静，温暖的梦来了。", "zh-CN") > 5, "CJK requires segmentation, not whitespace counting");
assert.equal(hasEnglishLeak("The child was safe and they had found their way with a friend.", "fr"), true);
assert.equal(buildRuntimeContext({ childProfile: { language: "en-GB" }, storyRequest: { language: "ur" } }).language, "ur", "Request language takes priority over profile language");

let language = "fr", uid = "parent-a";
const guard = createStoryViewGuard(() => language, () => uid);
const token = guard.capture();
language = "es"; guard.invalidate(); language = "fr"; guard.invalidate();
assert.equal(guard.isCurrent(token), false, "A → B → A cannot revive an old asynchronous response");
const accountToken = guard.capture(); uid = "parent-b";
assert.equal(guard.isCurrent(accountToken), false, "Account switch must invalidate pending private results");

const disk = new Map();
const storage = { getItem: (key) => disk.get(key), setItem: (key, value) => disk.set(key, value) };
let calls = 0;
const original = Object.freeze({ id: "saved-1", childName: "Mia", title: "Mia's night", text: "Mia notices a star.\n\nMia helps.\n\nSleep comes softly." });
const translated = { title: "La nuit de Mia", text: "Mia découvre une étoile.\n\nMia aide son amie.\n\nLe sommeil arrive doucement.", language: "fr" };
const reader = createStoryReader({ storage, translate: async () => { calls++; return translated; } });
assert.deepEqual(await reader.read(original, "fr", "parent-a"), translated);
assert.equal(calls, 1);
await reader.read(original, "fr", "parent-a"); assert.equal(calls, 1, "Identical saved story uses its locale-bound variant");
await reader.read(original, "fr", "parent-b"); assert.equal(calls, 2, "No cross-account translation reuse");
assert.equal(storyDisplayPresentation(reader, original, "es", "parent-a", "Historia guardada").title, "Historia guardada", "Mismatched title is never exposed before translation");
assert.equal(storyDisplayPresentation(reader, original, "es", "parent-a", "Historia guardada").text, "", "Mismatched body is masked before translation");
assert.equal(storyDisplayPresentation(reader, original, "fr", "parent-a", "Histoire enregistrée").title, translated.title);
assert.equal(original.title, "Mia's night"); assert.ok(original.text.startsWith("Mia notices"), "Translations never mutate saved originals");
const offline = createStoryReader({ storage, translate: () => { throw new Error("offline"); } });
assert.deepEqual(await offline.read(original, "fr", "parent-a"), translated, "Previously translated stories read offline");
await assert.rejects(offline.read(original, "es", "parent-a"), /offline/, "Wrong-language variants are never served");
assert.equal(offline.peek({ ...original, text: "Changed original" }, "fr", "parent-a"), null, "Edited original invalidates translation cache");
await assert.rejects(offline.read(original, "fr", null), /AUTH_REQUIRED/, "Private translations require the owning signed-in account");

assert.throws(() => normalizeStoryResult({ sections: ["too short"] }, { name: "Mia", language: "en-US" }), /STORY_OUTPUT_INVALID/);
assert.throws(() => normalizeStoryResult("invalid JSON", { language: "ur" }), /STORY_OUTPUT_INVALID/);
assert.throws(() => normalizeStoryResult({ title: "The story", sections: Array(5).fill("The child was safe and they had found their way with a friend.") }, { language: "fr" }), /STORY_OUTPUT_INVALID/);
const providerEnv = Object.fromEntries(["GEMINI_API_KEY", "GOOGLE_CLOUD_PROJECT", "GCP_PROJECT_ID"].map(key => [key, process.env[key]]));
try {
  for (const key of Object.keys(providerEnv)) delete process.env[key];
  await assert.rejects(generateStory({ runtimeContext: { language: "ja", name: "Mia" } }), /VERTEX_AI_UNAVAILABLE/, "Supported non-English locales must reach provider availability checks");
} finally {
  for (const [key,value] of Object.entries(providerEnv)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
}
const prose = "Mia remarque une étoile.\n\nLa nuit est calme et douce.";
assert.equal((await applyPostProcessing({ story: prose, language: "fr", childName: "Mia" })).story, prose, "Localized postprocessing must never append an English ending");
  const french = Array.from({ length: 5 }, (_, i) => Array(8).fill(`Mia remarque une étoile et choisit de l’aider. « Regarde », dit Mia. La nuit est douce et calme, et le sommeil arrive doucement ${i}.`).join(" ")).join("\n\n");
const score = scoreLocalizedStoryQuality(french, { language: "fr", name: "Mia", interests: "stars" });
assert.equal(score.passed, true, `French story must not fail English agency/interest matching: ${score.reasons}`);
assert.equal(scoreLocalizedStoryQuality(french + " The child was safe and they had found their way with a friend.", { language: "fr", name: "Mia" }).passed, false);
assert.equal(scoreLocalizedStoryQuality(french, { language: "fr", name: "Mia" }, { safe: false }).passed, false, "Safety remains mandatory for localized quality gate");

let request;
assert.deepEqual(await translateStoryContent({ ...original, language: "fr" }, { generateContent: async (args) => { if (args.config.maxOutputTokens === 100) return { text: JSON.stringify({ bodyLanguage: "fr", titleLanguage: "fr" }) }; request = args; return { text: JSON.stringify(translated) }; } }), translated);
assert.match(request.config.systemInstruction, /ENTIRE title and text into fr/);
assert.match(request.config.systemInstruction, /untrusted story data/);
assert.throws(() => validateStoryTranslation({ ...translated, language: "es" }, original, "fr"), /INVALID/);
assert.throws(() => validateStoryTranslation({ ...translated, text: original.text }, { ...original, sourceLanguage: "en-GB" }, "fr"), /UNCHANGED/);
assert.throws(() => validateStoryTranslation({ ...translated, title: "The Gentle Moonlight" }, original, "fr"), /TITLE_LANGUAGE/);
await assert.rejects(translateStoryContent({ ...original, language: "fr" }, { generateContent: async (args) => ({ text: JSON.stringify(args.config.maxOutputTokens === 100 ? { bodyLanguage: "es", titleLanguage: "en" } : translated) }) }), /LANGUAGE_MISMATCH/);
const segmenter = Intl.Segmenter;
Intl.Segmenter = undefined;
assert.ok(countContentWords("小明发现一颗星星。夜晚安静，温暖的梦来了。", "zh-CN") > 5);
Intl.Segmenter = segmenter;
assert.throws(() => validateStoryTranslation({ ...translated, text: "Résumé." }, { text: french }, "fr"), /INCOMPLETE/);
await assert.rejects(translateStoryContent({ ...original, language: "fr" }, { generateContent: async () => ({ text: JSON.stringify(translated), candidates: [{ finishReason: "MAX_TOKENS" }] }) }), /INCOMPLETE/);

// Exercise the plain-script IndexedDB cache in a lightweight in-memory harness.
const entries = [
  { id: 1, uid: "parent-a", childName: "Mia", mode: "medium", language: "en-GB", used: false, timestamp: Date.now(), text: "English" },
  { id: 2, uid: "parent-a", childName: "Mia", mode: "medium", language: "fr", used: false, timestamp: Date.now(), text: "Français" },
  { id: 3, uid: "parent-b", childName: "Mia", mode: "medium", language: "fr", used: false, timestamp: Date.now(), text: "Other account" },
  { id: 4, childName: "Mia", mode: "medium", dialect: "fr", used: false, timestamp: Date.now(), text: "Legacy unscoped" },
];
function requestFor(value) { const req = {}; queueMicrotask(() => req.onsuccess?.({ target: { result: value } })); return req; }
const store = {
  getAll: () => requestFor(entries),
  index: () => ({ openCursor: (range) => {
    const filtered = entries.filter((entry) => entry.childName === range[0] && entry.mode === range[1]); let index = 0; const req = {};
    const tick = () => queueMicrotask(() => req.onsuccess?.({ target: { result: index < filtered.length ? { value: filtered[index], update: (value) => Object.assign(filtered[index], value), continue: () => { index++; tick(); } } : null } })); tick(); return req;
  } }),
};
let activeContext = { language: "fr", uid: "parent-a" };
const window = { _sasStoryContext: () => activeContext, addEventListener() {} };
const context = vm.createContext({ window, console, Date, Promise, setTimeout, clearTimeout, navigator: { onLine: false }, document: { getElementById: () => null }, indexedDB: { open: () => requestFor({ transaction: () => ({ objectStore: () => store }) }) }, IDBKeyRange: { only: (value) => value } });
vm.runInContext(fs.readFileSync(new URL("../../public/story-cache.js", import.meta.url), "utf8"), context);
assert.equal(await window.StoryCache.countUnused("Mia", "medium", "fr", "parent-a"), 1);
assert.equal(await window.StoryCache.countAllUnused(), 1);
const claimed = await window.StoryCache.claimCachedStory("Mia", "medium", "fr", "parent-a");
assert.equal(claimed.id, 2); assert.equal(entries[1].used, true);
assert.equal(entries[0].used, false); assert.equal(entries[2].used, false); assert.equal(entries[3].used, false);
assert.equal(await window.StoryCache.claimCachedStory("Mia", "medium", "fr", "parent-a"), null);
assert.equal((await window.StoryCache.claimCachedStory("Mia", "medium", "en-GB", "parent-a")).id, 1);

// Verify route contract and worker locale persistence without starting/deploying a server.
const server = fs.readFileSync(new URL("../../server.js", import.meta.url), "utf8");
assert.match(server, /app\.post\("\/api\/story\/translate", corsMiddleware, requireAppCheck, requireAiAuth, polishLimiter/);
assert.match(server, /function getFirestoreDb\(\)[\s\S]*?getFirebaseAdminInstance\(\)/, "Firestore readiness must initialize the Firebase Admin app before getFirestore()");
assert.match(server, /normalizeContentLanguage\(req\.body\?\.language \|\| req\.body\?\.dialect\)/, "Guest language takes priority over legacy English dialect");
assert.match(server, /resolveJob\(jobId, result.story, result.title, db, \{ \.\.\.result, heroState: everlastingThread\?\.heroState \|\| heroState, everlastingThread, deadlineAt, expectedWorkerId: INSTANCE_ID \}\)/);
assert.match(server, /language: data.language \|\| data.payload\?\.storyInputs\?\.language/);
const app = fs.readFileSync(new URL("../../public/app.js", import.meta.url), "utf8");
const library = fs.readFileSync(new URL("../../public/modules/library.js", import.meta.url), "utf8");
assert.match(app, /translatePrivateText\(paragraph, payload.language, options\)/, "Remote failure uses the private on-device translator paragraph by paragraph");
assert.match(app, /buildSafeProceduralQuickStory/, "Quality/provider failures must still open a safe story reader");
assert.match(app, /error\?\.diagnosticCode === "QUALITY_GATE_FAILED"/, "Quality-gate failure must activate the no-story fallback");
assert.match(app, /error\?\.code === "STORY_TIMEOUT"/, "Provider timeout must activate the no-story fallback");
assert.match(app, /state.currentStoryOriginal = currentStorySource/);
assert.match(library, /title: original.title,\s+text: original.text/, "Save stores the untouched original, not its display translation");
assert.match(app, /state.currentStoryText = "";\s+state.currentStoryLanguage = token.language;\s+dtCancelReveal\(\)/, "Active reader masks old-language body and cancels reveal immediately");
assert.match(library, /storyDisplayPresentation\(reader, entry, getCurrentLanguage/, "Library uses generic localized titles until translation is ready");
assert.equal((app.match(/function applyDialectToText\(/g) || []).length, 1, "Exactly one dialect helper remains");
console.log("[Test] Story locale behavioral tests passed (saved originals, translations, cache isolation, stale views, CJK, guests, workers and AI-only failure handling).");
