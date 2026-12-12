import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import {
  configureProfileLocalization, clearProfileLocalizationCache,
  localizeProfileText, localizeProfileField, translatePrivateText,
  displayProfileInterests, displayProfileDescription, profileLocalizationStatus,
  PROFILE_LANGUAGES,
} from "../../public/modules/profile-localization.js";
import { createProfileLocalizationService, registerProfileLocalizationRoutes } from "../../services/profile-localization.js";
import express from "express";

// Artificial fixtures only. Never use a real child's profile or private text.
function element(tagName = "SPAN") { return { tagName, textContent: "", isConnected: true }; }
function nativePlugin({ detectLanguage = "en", translate, status = "ready" } = {}) {
  return {
    detect: async () => ({ status: "ready", language: detectLanguage }),
    translate: translate || (async () => ({ status, text: "مصنوعی ترجمہ" })),
  };
}
function configure(plugin, extra = {}) {
  configureProfileLocalization({ getUser: () => ({ uid: "synthetic-owner" }), getLanguage: () => "ur", getStatus: null, getNativePlugin: () => plugin, ...extra });
}
function response() {
  return { code: 200, headers: {}, setHeader(key, value) { this.headers[key] = value; }, status(code) { this.code = code; return this; }, json(value) { this.body = value; return this; } };
}
function fakeDb(children = []) {
  const counters = new Map();
  const reads = [];
  return { counters, reads, collection(name) { return { doc(id) {
    const ref = { name, id, async get() { reads.push({ name, id }); return { exists: true, data: () => ({ children }) }; } };
    return ref;
  } }; }, async runTransaction(fn) { return fn({
    async get(ref) { const item = counters.get(ref.id); return { exists: Boolean(item), data: () => item }; },
    set(ref, value) { counters.set(ref.id, value); },
  }); } };
}
function request(input = {}) {
  return { authUser: { uid: "synthetic-owner" }, body: { action: "translate-private-profile", consent: true, language: "ur", field: "interests", childId: "synthetic-child", ...input } };
}

test("common non-personal themes localize to every supported language without native work", async () => {
  for (const language of PROFILE_LANGUAGES) {
    assert.notEqual(localizeProfileText("dinosaurs", language), null);
    assert.notEqual(localizeProfileText("magical adventures", language), null);
    assert.notEqual(profileLocalizationStatus(language), "profile_translation_unavailable");
  }
  assert.equal(localizeProfileText("dinosaurs", "ur"), "ڈائنوسار");
  assert.equal(localizeProfileText("robot, space", "ur"), "روبوٹ، خلا");
  assert.equal(localizeProfileText("مصنوعی نامعلوم متن", "fr"), null);
  assert.equal(localizeProfileText("synthetic free text", "ur"), null);
  assert.equal(localizeProfileField({ name: "Synthetic", interests: ["space"] }, "name", "ur").status, "unavailable");
  configure(null);
  const node = element();
  const child = { name: "Synthetic", interests: ["space"] };
  const before = JSON.stringify(child);
  await displayProfileInterests(node, child);
  assert.equal(node.textContent, "خلا");
  assert.equal(JSON.stringify(child), before);
});

test("arbitrary text translates locally and cache is isolated by owner, source and target", async () => {
  let calls = 0;
  let owner = "synthetic-owner-a";
  const plugin = nativePlugin({ translate: async () => { calls += 1; return { status: "ready", text: "مصنوعی ترجمہ" }; } });
  configure(plugin, { getUser: () => ({ uid: owner }) });
  const first = await translatePrivateText("synthetic descriptive interest", "ur");
  assert.equal(first.status, "ready");
  await translatePrivateText("synthetic descriptive interest", "ur");
  assert.equal(calls, 1);
  await translatePrivateText("different synthetic interest", "ur");
  assert.equal(calls, 2);
  await translatePrivateText("synthetic descriptive interest", "fr");
  assert.equal(calls, 3);
  owner = "synthetic-owner-b";
  await translatePrivateText("synthetic descriptive interest", "ur");
  assert.equal(calls, 4);
});

test("name spans remain exact and are never submitted to the native translator", async () => {
  const translatedInputs = [];
  configure(nativePlugin({ translate: async ({ text }) => { translatedInputs.push(text); return { status: "ready", text: "مصنوعی ترجمہ" }; } }));
  const result = await translatePrivateText("SyntheticName uses an artificial invention", "ur", { preserveNames: ["SyntheticName"] });
  assert.equal(result.status, "ready");
  assert.ok(result.text.startsWith("SyntheticName"));
  assert.ok(translatedInputs.every((text) => !text.includes("SyntheticName")));
});

test("on-device model download status is explicit and a retry can succeed", async () => {
  const states = [];
  let calls = 0;
  configure(nativePlugin({ translate: async ({ allowDownload }) => {
    calls += 1;
    return allowDownload ? { status: "ready", text: "مصنوعی ترجمہ" } : { status: "download-required" };
  } }));
  const translated = await translatePrivateText("synthetic model example", "ur", { onStatus: (status) => states.push(status) });
  assert.equal(translated.status, "ready");
  assert.equal(calls, 2);
  assert.deepEqual(states, ["pending", "downloading", "ready"]);
  clearProfileLocalizationCache();
  const notAllowed = await translatePrivateText("synthetic model example", "ur", { allowDownload: false });
  assert.equal(notAllowed.status, "download-required");
});

test("unknown text never silently displays source and editing controls remain untouched", async () => {
  configure(null);
  const child = { name: "Synthetic", interests: ["synthetic descriptive interest"], appearance: "synthetic description" };
  const before = JSON.stringify(child);
  const node = element();
  await displayProfileInterests(node, child);
  assert.equal(node.textContent, profileLocalizationStatus("ur"));
  assert.ok(!node.textContent.includes(child.interests[0]));
  for (const tag of ["INPUT", "TEXTAREA", "SELECT"]) {
    const edit = element(tag);
    edit.textContent = "synthetic edit text";
    await displayProfileDescription(edit, child);
    assert.equal(edit.textContent, "synthetic edit text");
  }
  assert.equal(JSON.stringify(child), before);
});

test("language, profile source and account changes block stale async display updates", async () => {
  let finish;
  let language = "ur";
  const plugin = nativePlugin({ translate: () => new Promise((resolve) => { finish = resolve; }) });
  configure(plugin, { getLanguage: () => language });
  const child = { interests: ["synthetic source"], name: "Synthetic" };
  const node = element();
  const task = displayProfileInterests(node, child);
  await new Promise((resolve) => setImmediate(resolve));
  language = "fr";
  child.interests = ["different synthetic source"];
  node.textContent = "new rendered content";
  finish({ status: "ready", text: "مصنوعی ترجمہ" });
  await task;
  assert.equal(node.textContent, "new rendered content");
});

test("private helper rejects fake untranslated native output and never uses HTTP", async () => {
  configure(nativePlugin({ translate: async ({ text }) => ({ status: "ready", text }) }));
  assert.equal((await translatePrivateText("synthetic untranslatable text", "ur")).status, "unavailable");
  const source = await readFile(new URL("../../public/modules/profile-localization.js", import.meta.url), "utf8");
  assert.ok(!/\bfetch\s*\(/.test(source));
  assert.ok(!/localStorage|sessionStorage|console\./.test(source));
});

test("remote profile fallback requires auth, consent and explicit enablement", async () => {
  let calls = 0;
  const db = fakeDb([{ id: "synthetic-child", interests: ["synthetic text"] }]);
  const service = createProfileLocalizationService({ getDb: () => db, translate: async () => { calls += 1; return "مصنوعی ترجمہ"; }, enabled: () => false });
  let res = response();
  await service.handler({ body: request().body }, res);
  assert.equal(res.code, 401);
  res = response();
  await service.handler(request({ consent: false }), res);
  assert.equal(res.code, 400);
  res = response();
  await service.handler(request(), res);
  assert.equal(res.code, 503);
  assert.equal(calls, 0);
  assert.equal(db.reads.length, 0);
});

test("remote fallback reads only authenticated owner and caches by source without mutation", async () => {
  const child = { id: "synthetic-child", name: "SyntheticName", interests: ["SyntheticName artificial invention"] };
  const before = JSON.stringify(child);
  const db = fakeDb([child]);
  let calls = 0;
  const service = createProfileLocalizationService({ getDb: () => db, enabled: () => true,
    translate: async ({ text }) => { calls += 1; assert.ok(!text.includes("SyntheticName")); return "__PRIVATE_NAME_0__ مصنوعی ترجمہ"; },
  });
  const res = response();
  await service.handler(request(), res);
  assert.equal(res.code, 200);
  assert.equal(res.body.text, "SyntheticName مصنوعی ترجمہ");
  assert.equal(res.headers["Cache-Control"], "private, no-store");
  await service.handler(request(), response());
  assert.equal(calls, 1);
  assert.equal(db.reads[0].id, "synthetic-owner");
  assert.equal(JSON.stringify(child), before);
  child.interests = ["SyntheticName altered synthetic interest"];
  await service.handler(request(), response());
  assert.equal(calls, 2);
  const invalid = response();
  await service.handler(request({ uid: "someone-else" }), invalid);
  assert.equal(invalid.code, 400);
});

test("remote durable owner cap bounds repeated changing source and fields are allowlisted", async () => {
  const child = { id: "synthetic-child", interests: ["synthetic text 0"] };
  const db = fakeDb([child]);
  let calls = 0;
  const service = createProfileLocalizationService({ getDb: () => db, enabled: () => true, translate: async () => { calls += 1; return "مصنوعی ترجمہ"; } });
  for (let index = 0; index < 12; index += 1) {
    child.interests = [`synthetic text ${index}`];
    const res = response();
    await service.handler(request(), res);
    assert.equal(res.code, 200);
  }
  child.interests = ["synthetic cap overflow"];
  const res = response();
  await service.handler(request(), res);
  assert.equal(res.code, 429);
  assert.equal(calls, 12);
  const forbidden = response();
  await service.handler(request({ field: "name" }), forbidden);
  assert.equal(forbidden.code, 400);
});

test("route authentication remains mandatory and malformed bodies use private generic errors", async (t) => {
  const app = express();
  let verifications = 0;
  registerProfileLocalizationRoutes(app, { getDb: () => fakeDb(),
    verifyIdToken: async () => { verifications += 1; return { uid: "synthetic-owner" }; },
    verifyAppCheck: async () => {},
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/profile/localize`;
  let res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(request().body) });
  assert.equal(res.status, 401);
  assert.equal(verifications, 0);
  res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer synthetic-token", "X-Firebase-AppCheck": "synthetic-appcheck" }, body: "{synthetic malformed body" });
  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { status: "invalid-request" });
  assert.equal(res.headers.get("cache-control"), "private, no-store");
});

test("native plugin validates Urdu, closes resources and never logs private text", async () => {
  const java = await readFile(new URL("../../android/app/src/main/java/com/saintangelsstories/app/PrivateTranslationPlugin.java", import.meta.url), "utf8");
  assert.ok(java.includes('@CapacitorPlugin(name = "PrivateTranslation")'));
  assert.ok(java.includes('"hi", "ur"'));
  assert.ok(java.includes("TranslateLanguage.fromLanguageTag"));
  assert.ok(java.includes("LanguageIdentification.getClient()"));
  assert.ok(java.includes("downloadModelIfNeeded"));
  assert.ok(java.includes("builder.requireWifi()"));
  assert.ok(java.includes("identifier.close()"));
  assert.ok(java.includes("translator.close()"));
  assert.ok(java.includes("handleOnDestroy"));
  assert.ok(java.includes("MAX_ACTIVE = 2"));
  assert.ok(!/Log\.|System\.(out|err)|printStackTrace|https?:\/\//.test(java));
});
