import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGlobalDreamVault, getVaultSeedId } from "../../services/global-dream-vault.js";
import { buildDreamAdventure, normalizeDreamConcept, validateDreamConcept } from "../../public/modules/dreambrain.js";

const POLICY = "2026-12-30-adventure-v1";
const safe = value => value !== "unsafe";
const normalize = raw => {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return { category: raw.category, tags: raw.tags };
  if (typeof raw !== "string" || raw === "unsafe") return null;
  const category = raw.includes("space") ? "space" : "nature";
  const tags = raw.includes("moon") ? ["moon", "wonder"] : ["forest", "kindness"];
  return { category, tags };
};
const validate = value => {
  if (!value || typeof value.category !== "string" || !Array.isArray(value.tags)) return null;
  const tags = [...value.tags].sort();
  return { conceptId: hashConcept({ category: value.category, tags }), category: value.category, tags };
};
// Test fixture only: this mirrors the service's closed category/tag projection,
// and is not a claim that arbitrary PII stripping is safe.
const hashConcept = value => {
  const crypto = awaitlessCrypto;
  return crypto.createHash("sha256").update(JSON.stringify({ category: value.category, tags: [...value.tags].sort() })).digest("hex");
};
import crypto from "node:crypto";
const awaitlessCrypto = crypto;

class FakeDoc {
  constructor(store, id) { this.store = store; this.id = id; }
  get path() { return `global_dream_vault/${this.id}`; }
  async get() { const value = this.store.get(this.id); return { exists: value !== undefined, id: this.id, data: () => value }; }
}
class FakeCollection {
  constructor(db, name) { this.db = db; this.name = name; }
  doc(id) { return new FakeDoc(this.db.stores.get(this.name), id); }
  limit(n) { return { get: async () => ({ docs: [...this.db.stores.get(this.name).entries()].slice(0, n).map(([id, value]) => ({ id, data: () => value })) }) }; }
}
class FakeTx {
  constructor(db) { this.db = db; this.ops = []; }
  async get(ref) { assert.equal(this.ops.length, 0, "Firestore requires every transaction read before writes"); return ref.get(); }
  set(ref, value, options = {}) { this.ops.push(() => { const store = ref.store; const old = store.get(ref.id) || {}; store.set(ref.id, options.merge ? { ...old, ...value } : value); }); }
  update(ref, value) { this.ops.push(() => ref.store.set(ref.id, { ...ref.store.get(ref.id), ...value })); }
  commit() { for (const op of this.ops) op(); }
}
class FakeDb {
  constructor() { this.stores = new Map([["global_dream_vault", new Map()], ["jobs", new Map()]]); this.queue = Promise.resolve(); this.transactionCount = 0; }
  collection(name) { if (!this.stores.has(name)) this.stores.set(name, new Map()); return new FakeCollection(this, name); }
  runTransaction(callback) { const run = this.queue.then(async () => { this.transactionCount++; const tx = new FakeTx(this); await callback(tx); tx.commit(); }); this.queue = run.catch(() => {}); return run; }
}
function makeVault(db = new FakeDb()) { return { db, vault: createGlobalDreamVault({ db, isSafe: safe, normalizeConcept: normalize, validateConcept: validate }) }; }
function docFor(db, id) { return db.stores.get("global_dream_vault").get(id); }

 test("requires explicit sharing opt-in and rejects unsafe input without DB access", async () => {
  const { db, vault } = makeVault();
  assert.deepEqual(await vault.recycle({ rawDream: "space moon" }), { ok: false, reason: "not-approved" });
  assert.deepEqual(await vault.recycle({ rawDream: "unsafe", sharingAllowed: true }), { ok: false, reason: "unsafe" });
  assert.equal(db.transactionCount, 0);
});

test("normalizer projects a child-name-like request to closed safe IDs only", async () => {
  const { db, vault } = makeVault();
  const result = await vault.recycle({ rawDream: "space moon childName=Hazel location=home", sharingAllowed: true, identifiers: ["Hazel", "home"] });
  assert.equal(result.ok, true);
  assert.deepEqual(Object.keys(result.concept).sort(), ["category", "conceptId", "tags"]);
  assert.equal(JSON.stringify(result).includes("Hazel"), false);
  assert.equal(JSON.stringify(docFor(db, result.concept.conceptId)).includes("Hazel"), false);
});

test("different children with the same canonical concept deduplicate", async () => {
  const { db, vault } = makeVault();
  const a = await vault.recycle({ rawDream: "space moon child=A", sharingAllowed: true });
  const b = await vault.recycle({ rawDream: "space moon child=B", sharingAllowed: true });
  assert.equal(a.concept.conceptId, b.concept.conceptId);
  assert.equal(docFor(db, a.concept.conceptId).popularityCount, 2);
  assert.equal(Object.keys(docFor(db, a.concept.conceptId)).sort().join(), "category,conceptId,policyVersion,popularityCount,reuseCount,safetyVerified,tags");
});

test("concurrent identical concepts increment atomically", async () => {
  const { db, vault } = makeVault();
  await Promise.all(Array.from({ length: 8 }, () => vault.recycle({ rawDream: "nature forest", sharingAllowed: true })));
  const id = (await vault.recycle({ rawDream: "nature forest", sharingAllowed: true })).concept.conceptId;
  assert.equal(docFor(db, id).popularityCount, 9);
});

test("same private job is idempotent and does not expose marker metadata", async () => {
  const { db, vault } = makeVault();
  const first = await vault.recycle({ rawDream: "space moon", sharingAllowed: true, privateJobRef: "job-1" });
  await vault.recycle({ rawDream: "space moon", sharingAllowed: true, privateJobRef: "job-1" });
  assert.equal(docFor(db, first.concept.conceptId).popularityCount, 1);
  assert.deepEqual(Object.keys(docFor(db, first.concept.conceptId)).sort(), ["category", "conceptId", "policyVersion", "popularityCount", "reuseCount", "safetyVerified", "tags"]);
});

test("read ignores poisoned, extra-field, unsafe, bad-count, and mismatched documents", async () => {
  const { db, vault } = makeVault();
  const good = await vault.recycle({ rawDream: "nature forest", sharingAllowed: true });
  const store = db.stores.get("global_dream_vault");
  store.set("a".repeat(64), { ...docFor(db, good.concept.conceptId), conceptId: "a".repeat(64), extra: "raw PII" });
  store.set("b".repeat(64), { ...docFor(db, good.concept.conceptId), conceptId: "b".repeat(64), popularityCount: -1 });
  store.set("c".repeat(64), { ...docFor(db, good.concept.conceptId), conceptId: "c".repeat(64), safetyVerified: false });
  const result = await vault.read({ limit: 20 });
  assert.deepEqual(result, [good.concept]);
  assert.equal(JSON.stringify(result).includes("raw PII"), false);
});

test("read bounds query and excludes used vault seeds", async () => {
  const { db, vault } = makeVault();
  const first = await vault.recycle({ rawDream: "nature forest", sharingAllowed: true });
  await vault.recycle({ rawDream: "space moon", sharingAllowed: true });
  const seen = await vault.read({ usedSeedIds: [getVaultSeedId(first.concept)], limit: 999 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].conceptId === first.conceptId, false);
});

test("recordReuse is bounded, trusted, and private-job idempotent", async () => {
  const { db, vault } = makeVault();
  const item = await vault.recycle({ rawDream: "space moon", sharingAllowed: true });
  assert.deepEqual(await vault.recordReuse([item.concept], "reuse-1"), { ok: true });
  await vault.recordReuse([item.concept], "reuse-1");
  assert.equal(docFor(db, item.concept.conceptId).reuseCount, 1);
  assert.deepEqual(await vault.recordReuse(Array(6).fill(item.concept)), { ok: false, reason: "bounded" });
});

test("client access to global vault is explicitly denied and owner rules remain", () => {
  const rules = fs.readFileSync(new URL("../../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, /match \/global_dream_vault\/{conceptId} \{[\s\S]*allow read, write: if false;/);
  assert.match(rules, /match \/users\/{userId} \{[\s\S]*allow read: if isOwner\(userId\)/);
});

function realVault(db = new FakeDb()) {
  return { db, vault: createGlobalDreamVault({ db, isSafe: () => true }) };
}

test("real normalizer strips known names and stores only closed vocabulary, never raw hashes", async () => {
  const { db, vault } = realVault();
  const named = await vault.recycle({ rawDream: "Sophia dreams about mermaids", identifiers: ["Sophia"], sharingAllowed: true, privateJobRef: "private-job" });
  const plain = await vault.recycle({ rawDream: "mermaids", sharingAllowed: true });
  assert.equal(named.ok, true);
  assert.equal(named.concept.conceptId, plain.concept.conceptId);
  assert.notEqual(named.concept.conceptId, crypto.createHash("sha256").update("Sophia dreams about mermaids").digest("hex"));
  const doc = docFor(db, named.concept.conceptId);
  assert.deepEqual(doc.tags, ["mermaid"]);
  assert.equal(doc.popularityCount, 2);
  assert.equal(JSON.stringify(doc).includes("Sophia"), false);
  assert.equal(JSON.stringify(doc).includes("private-job"), false);
  assert.deepEqual(validateDreamConcept(normalizeDreamConcept({ category: doc.category, tags: doc.tags })), { category: doc.category, tags: doc.tags });
  assert.deepEqual(await vault.read(), [plain.concept]);
});

test("real normalizer rejects identifiers, location, account/device syntax, unsafe and unknown concepts", async () => {
  const { db, vault } = realVault();
  for (const rawDream of ["Sophia mermaids", "mermaids in New Zealand", "mermaids dene@example.com", "mermaids uid_123", "mermaids Android Pixel 9", "kill the dragon", "an entirely unknown nebularfluff"]) {
    const result = await vault.recycle({ rawDream, sharingAllowed: true });
    assert.equal(result.ok, false, rawDream);
  }
  assert.equal(db.transactionCount, 0);
  assert.equal(db.stores.get("global_dream_vault").size, 0);
});

test("real shared document validation rejects poison despite safetyVerified and correct hashes", async () => {
  const { db, vault } = realVault();
  const good = await vault.recycle({ rawDream: "mermaids", sharingAllowed: true });
  const base = docFor(db, good.concept.conceptId);
  const store = db.stores.get("global_dream_vault");
  for (const changed of [{ ...base, childName: "Sophia" }, { ...base, policyVersion: "old" }, { ...base, safetyVerified: false }, { ...base, popularityCount: 0.5 }, { ...base, tags: ["unrecognized"] }]) {
    store.set(good.concept.conceptId, changed);
    assert.deepEqual(await vault.read(), []);
  }
  store.set(good.concept.conceptId, base);
  assert.deepEqual(await vault.read(), [good.concept]);
});

test("only selected verified recycled concept is counted, duplicates are idempotent and all reads precede writes", async () => {
  const { db, vault } = realVault();
  const mermaid = await vault.recycle({ rawDream: "mermaids", sharingAllowed: true });
  const planet = await vault.recycle({ rawDream: "flying to a new planet", sharingAllowed: true });
  const candidates = await vault.read();
  const chosen = buildDreamAdventure({ recycledConcepts: candidates, random: () => 0, age: 7 });
  assert.equal(chosen.seedId, getVaultSeedId(mermaid.concept));
  assert.deepEqual(await vault.recordReuse([chosen.recycledConcept], "selected-job"), { ok: true });
  assert.equal(docFor(db, mermaid.concept.conceptId).reuseCount, 1);
  assert.equal(docFor(db, planet.concept.conceptId).reuseCount, 0);
  assert.deepEqual(await vault.recordReuse([mermaid.concept, planet.concept, planet.concept], "batch-job"), { ok: true });
  assert.deepEqual(await vault.recordReuse([mermaid.concept, planet.concept], "batch-job"), { ok: true });
  assert.equal(docFor(db, mermaid.concept.conceptId).reuseCount, 2);
  assert.equal(docFor(db, planet.concept.conceptId).reuseCount, 1);
  assert.deepEqual(await vault.read({ usedSeedIds: [getVaultSeedId(mermaid.concept), getVaultSeedId(planet.concept)] }), []);
});
