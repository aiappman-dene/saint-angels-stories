import crypto from "node:crypto";
import { normalizeDreamConcept as defaultNormalizeConcept, validateDreamConcept as defaultValidateConcept, DREAMBRAIN_POLICY_VERSION } from "../public/modules/dreambrain.js";

const COLLECTION = "global_dream_vault";
const POLICY_VERSION = DREAMBRAIN_POLICY_VERSION;
const MAX_LIMIT = 20;
const MAX_BATCH = 5;
const MAX_TAGS = 32;
const MAX_TAG_LENGTH = 80;
const MAX_COUNT = Number.MAX_SAFE_INTEGER;
const SHARED_KEYS = ["conceptId", "category", "tags", "safetyVerified", "policyVersion", "popularityCount", "reuseCount"];

function boundedCount(value) {
  if (!Number.isFinite(value) || !Number.isSafeInteger(value) || value < 0) return null;
  return Math.min(value, MAX_COUNT);
}

function canonicalShape(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (Object.keys(value).sort().join("\u0000") !== "category\u0000tags") return null;
  if (typeof value.category !== "string" || !/^[a-z0-9_-]{1,80}$/.test(value.category)) return null;
  if (!Array.isArray(value.tags) || value.tags.length > MAX_TAGS) return null;
  const tags = [...value.tags];
  if (tags.some(tag => typeof tag !== "string" || tag.length < 1 || tag.length > MAX_TAG_LENGTH || !/^[a-z0-9_-]+$/.test(tag))) return null;
  tags.sort();
  if (new Set(tags).size !== tags.length) return null;
  return Object.freeze({ category: value.category, tags: Object.freeze(tags) });
}

function digest(concept) {
  const canonical = JSON.stringify({ category: concept.category, tags: [...concept.tags].sort() });
  return crypto.createHash("sha256").update(canonical, "utf8").digest("hex");
}

function conceptIdFor(concept) {
  return digest(concept);
}

function seedIdFor(concept) {
  return `vault:${conceptIdFor(concept)}`;
}

function safeLimit(value) {
  if (!Number.isFinite(value)) return 5;
  return Math.max(1, Math.min(MAX_LIMIT, Math.floor(value)));
}

function safeJobRef(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(value) ? value : null;
}

function conceptProjection(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const keys = Object.keys(value).sort().join("\u0000");
  if (keys !== "category\u0000tags" && keys !== "category\u0000conceptId\u0000tags") return null;
  const shaped = canonicalShape({ category: value.category, tags: value.tags });
  if (!shaped) return null;
  if ("conceptId" in value && value.conceptId !== conceptIdFor(shaped)) return null;
  return shaped;
}

function approvedConcept(raw, normalizeConcept, validateConcept, isSafe, identifiers = []) {
  let normalized;
  try { normalized = normalizeConcept(raw, { identifiers }); } catch { return null; }
  const shaped = conceptProjection(normalized);
  if (!shaped) return null;
  let validated;
  try { validated = validateConcept(shaped); } catch { return null; }
  const canonical = conceptProjection(validated);
  if (!canonical || canonical.category !== shaped.category || JSON.stringify(canonical.tags) !== JSON.stringify(shaped.tags)) return null;
  try { if (isSafe(canonical) !== true) return null; } catch { return null; }
  return canonical;
}

function outputConcept(concept) {
  return Object.freeze({ conceptId: conceptIdFor(concept), category: concept.category, tags: [...concept.tags] });
}

function storedDoc(concept, old = {}) {
  const popularity = boundedCount(old.popularityCount) ?? 0;
  const reuse = boundedCount(old.reuseCount) ?? 0;
  return {
    conceptId: conceptIdFor(concept), category: concept.category, tags: [...concept.tags],
    safetyVerified: true, policyVersion: POLICY_VERSION,
    popularityCount: Math.min(MAX_COUNT, popularity + 1), reuseCount: reuse,
  };
}

function validStoredDoc(id, value, validateConcept, normalizeConcept, isSafe) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  if (Object.keys(value).sort().join("\u0000") !== SHARED_KEYS.slice().sort().join("\u0000")) return null;
  if (value.conceptId !== id || typeof value.conceptId !== "string" || !/^[a-f0-9]{64}$/.test(id)) return null;
  if (value.safetyVerified !== true || value.policyVersion !== POLICY_VERSION) return null;
  if (boundedCount(value.popularityCount) === null || boundedCount(value.reuseCount) === null) return null;
  const concept = approvedConcept({ category: value.category, tags: value.tags }, normalizeConcept, validateConcept, isSafe);
  return concept && conceptIdFor(concept) === id ? concept : null;
}

export function getVaultSeedId(concept) {
  const canonical = conceptProjection(concept);
  return canonical ? seedIdFor(canonical) : null;
}

export function createGlobalDreamVault({ db, isSafe, normalizeConcept = defaultNormalizeConcept, validateConcept = defaultValidateConcept } = {}) {
  if (!db || typeof db.collection !== "function" || typeof isSafe !== "function") throw new TypeError("global dream vault dependencies required");
  const collection = db.collection(COLLECTION);

  async function recycle({ rawDream, sharingAllowed = false, identifiers = [], privateJobRef = null } = {}) {
    if (sharingAllowed !== true || !isSafe || typeof normalizeConcept !== "function" || typeof validateConcept !== "function") return { ok: false, reason: "not-approved" };
    let concept;
    try { if (isSafe(rawDream, { identifiers }) !== true) return { ok: false, reason: "unsafe" }; } catch { return { ok: false, reason: "unsafe" }; }
    concept = approvedConcept(rawDream, normalizeConcept, validateConcept, isSafe, identifiers);
    if (!concept) return { ok: false, reason: "invalid-concept" };
    const id = conceptIdFor(concept);
    const ref = collection.doc(id);
    const job = safeJobRef(privateJobRef);
    try {
      let result;
      await db.runTransaction(async tx => {
        if (job) {
          const markerRef = db.collection("jobs").doc(job);
          const marker = await tx.get(markerRef);
          if (marker.exists && marker.data()?.dreamVaultConceptId === id) {
            result = outputConcept(concept);
            return;
          }
          const existing = await tx.get(ref);
          tx.set(ref, storedDoc(concept, existing.exists ? existing.data() : {}), { merge: false });
          tx.set(markerRef, { dreamVaultConceptId: id }, { merge: true });
          result = outputConcept(concept);
          return;
        }
        const existing = await tx.get(ref);
        tx.set(ref, storedDoc(concept, existing.exists ? existing.data() : {}), { merge: false });
        result = outputConcept(concept);
      });
      return { ok: true, concept: result };
    } catch { return { ok: false, reason: "storage" }; }
  }

  async function read({ usedSeedIds = [], limit = 5 } = {}) {
    const wanted = safeLimit(limit);
    const used = new Set(Array.isArray(usedSeedIds) ? usedSeedIds.filter(value => typeof value === "string") : []);
    try {
      const snapshot = await collection.limit(wanted).get();
      const concepts = [];
      for (const doc of snapshot.docs || []) {
        const concept = validStoredDoc(doc.id, doc.data(), validateConcept, normalizeConcept, isSafe);
        if (concept && !used.has(seedIdFor(concept))) concepts.push(outputConcept(concept));
        if (concepts.length >= wanted) break;
      }
      return concepts;
    } catch { return []; }
  }

  async function recordReuse(concepts, privateJobRef = null) {
    if (!Array.isArray(concepts) || concepts.length === 0 || concepts.length > MAX_BATCH) return { ok: false, reason: "bounded" };
    const canonical = concepts.map(value => {
      const shaped = conceptProjection(value);
      return shaped && value.conceptId === conceptIdFor(shaped) ? shaped : null;
    });
    if (canonical.some(value => !value)) return { ok: false, reason: "invalid-concept" };
    const job = safeJobRef(privateJobRef);
    try {
      await db.runTransaction(async tx => {
        let markerRef;
        let marker;
        if (job) { markerRef = db.collection("jobs").doc(job); marker = await tx.get(markerRef); }
        const already = new Set(marker?.exists && Array.isArray(marker.data()?.dreamVaultReuseIds) ? marker.data().dreamVaultReuseIds : []);
        const updates = [];
        for (const concept of canonical) {
          const id = conceptIdFor(concept);
          if (already.has(id)) continue;
          const snap = await tx.get(collection.doc(id));
          const trusted = snap.exists && validStoredDoc(id, snap.data(), validateConcept, normalizeConcept, isSafe);
          if (!trusted) continue;
          const data = snap.data();
          updates.push({ ref: collection.doc(id), reuseCount: Math.min(MAX_COUNT, data.reuseCount + 1) });
          already.add(id);
        }
        for (const update of updates) tx.update(update.ref, { reuseCount: update.reuseCount });
        if (markerRef) tx.set(markerRef, { dreamVaultReuseIds: [...already].slice(-MAX_BATCH) }, { merge: true });
      });
      return { ok: true };
    } catch { return { ok: false, reason: "storage" }; }
  }

  return Object.freeze({ recycle, read, recordReuse });
}

export const GLOBAL_DREAM_VAULT_POLICY_VERSION = POLICY_VERSION;
