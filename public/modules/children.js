// =============================================================================
// Child Management � child profiles, hero series, and the child form.
// Depends on: app-state.js, i18n.js, toast.js, utils.js, story-engine.js,
//             Firebase Firestore CDN
// Callbacks injected via configure(): updateHomeChildCard, updateStreakDisplay,
//   renderLibrary, renderChildrenList, renderDialectControls,
//   ensureTrialInitialised, renderTrialState, normalizeDialect
// =============================================================================

import {
  doc,
  getDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  deleteField,
  runTransaction,
} from "../vendor/firebase/10.12.5/firebase-firestore.js";
import { db } from "../firebase-init.js?v=20260611a";
import { state } from "./app-state.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";
import { formatName } from "./utils.js";
import { siblingRelation } from "./story-engine.js?v=20261209f";
import { isInputSafe } from "./safety.js?v=20260611a";
import { normalizeEverlastingThread, normalizeEverlastingHeroState, normalizeRecentChapters } from "./everlasting-engine.js?v=20261228b";

// Callbacks wired up after all modules load
let _updateHomeChildCard = null;
let _updateStreakDisplay = null;
let _renderLibrary = null;
let _renderChildrenList = null;
let _renderDialectControls = null;
let _ensureTrialInitialised = null;
let _renderTrialState = null;
let _normalizeDialect = null;
let saveChildInFlight = false;

function createChildId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `child-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function configure({
  updateHomeChildCard,
  updateStreakDisplay,
  renderLibrary,
  renderChildrenList,
  renderDialectControls,
  ensureTrialInitialised,
  renderTrialState,
  normalizeDialect,
}) {
  _updateHomeChildCard = updateHomeChildCard;
  _updateStreakDisplay = updateStreakDisplay;
  _renderLibrary = renderLibrary;
  _renderChildrenList = renderChildrenList;
  _renderDialectControls = renderDialectControls;
  _ensureTrialInitialised = ensureTrialInitialised;
  _renderTrialState = renderTrialState;
  _normalizeDialect = normalizeDialect;
}

// =============================================================================
// Child profile helpers
// =============================================================================

export function getSelectedChild() {
  const index = state.selectedChildIndex;
  if (index < 0 || index >= state.cachedChildren.length) return {};

  const child = state.cachedChildren[index] || {};
  const interestsArray = Array.isArray(child.interests)
    ? child.interests
    : String(child.interests || "")
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);

  return {
    ...child,
    name: child.name || t("child_fallback_name"),
    age: Number(child.age) || 5,
    gender: (child.gender || "neutral").toLowerCase(),
    interests: interestsArray,
    appearance: child.appearance || "",
    appearanceProfile: normalizeAppearanceProfile(child.appearanceProfile),
  };
}

const APPEARANCE_OPTIONS = {
  skinTone: ["light", "warm", "medium", "deep", "very-deep"],
  hairColor: ["black", "brown", "dark-brown", "blonde", "red", "other"],
  hairStyle: ["straight", "wavy", "curly", "coily", "short", "long", "covered"],
  eyes: ["brown", "dark-brown", "hazel", "blue", "green", "grey"],
  glasses: ["yes", "no"],
};

export function normalizeAppearanceProfile(profile = {}) {
  const source = profile && typeof profile === "object" ? profile : {};
  const pick = (key, fallback = "") => APPEARANCE_OPTIONS[key].includes(String(source[key] || "")) ? String(source[key]) : fallback;
  return {
    skinTone: pick("skinTone"),
    hairColor: pick("hairColor"),
    hairStyle: pick("hairStyle"),
    eyes: pick("eyes"),
    glasses: pick("glasses", "no"),
  };
}

export function appearancePrompt(profile = {}) {
  const normalized = normalizeAppearanceProfile(profile);
  const labels = Object.entries(normalized).filter(([, value]) => value && value !== "no").map(([key, value]) => key + ": " + value);
  return labels.join(", ");
}

const RANDOM_CHILD_NAMES = {
  boy: ["Leo", "Milo", "Theo", "Sam", "Arlo"],
  girl: ["Mia", "Luna", "Ivy", "Evie", "Nora"],
};

/** Create a non-persistent child so a parent can explore without onboarding. */
export function createRandomChild() {
  const gender = Math.random() > 0.5 ? "boy" : "girl";
  const names = RANDOM_CHILD_NAMES[gender];
  const child = {
    name: names[Math.floor(Math.random() * names.length)],
    age: String(4 + Math.floor(Math.random() * 7)),
    gender,
    interests: ["magical adventures", gender === "boy" ? "space" : "fairies"],
    appearance: "",
    pet: "",
    bestFriend: "",
    favToy: "",
    isGuestChild: true,
  };
  state.cachedChildren = [child];
  state.selectedChildIndex = 0;
  state.guestChildMode = true;
  _updateHomeChildCard?.();
  _updateStreakDisplay?.();
  _renderLibrary?.();
  return child;
}

export function selectChild(index) {
  state.selectedChildIndex = index;
  _updateHomeChildCard?.();
  _updateStreakDisplay?.();
  _renderLibrary?.();
  _renderChildrenList?.();
  renderHeroSiblings();
  updateHeroSeriesLabel();
}

export function buildPersonalWorld(child) {
  const w = {};
  if (child.pet) w.pet = child.pet;
  if (child.bestFriend) w.bestFriend = child.bestFriend;
  if (child.favToy) w.favToy = child.favToy;
  return Object.keys(w).length ? w : undefined;
}

/**
 * Append gender and sibling context to the interests string so the AI
 * system prompt can personalise + age-match naturally. Kept within the
 * server's 200-char limit.
 */
export function enrichInterestsWithContext(baseInterests, child, explicitSiblings = null) {
  const gender = (child.gender || "").toLowerCase();
  const genderLabel = gender === "girl" ? "girl" : gender === "boy" ? "boy" : "";
  const allSiblings = Array.isArray(explicitSiblings) ? explicitSiblings : getSiblingsFor(child);
  const named = allSiblings.slice(0, 4);
  const extras = allSiblings.length - named.length;
  const siblingText = named
    .map((s) => {
      const rel = siblingRelation(s, gender);
      return s.age ? `${rel} ${formatName(s.name)} (${s.age})` : `${rel} ${formatName(s.name)}`;
    })
    .join(", ") + (extras > 0 ? `, +${extras} more` : "");

  let out = baseInterests || "";
  if (genderLabel) out = `${genderLabel}; ${out}`;
  if (siblingText) out = `${out}; siblings: ${siblingText}`;
  return out.slice(0, 200);
}

/**
 * Return the other registered children as "siblings" for story context.
 * Excludes the selected child, keeps name/age/gender only.
 */
export function getSiblingsFor(child) {
  if (!child || !child.name) return [];
  return state.cachedChildren
    .filter((c) => c && c.name && c.name !== child.name)
    .map((c) => ({
      name: c.name,
      age: Number(c.age) || null,
      gender: (c.gender || "neutral").toLowerCase(),
    }));
}

/**
 * Render the Hero-mode sibling tickboxes for the currently selected child.
 * Hidden if there are no other children registered.
 */
export function renderHeroSiblings() {
  const wrap = document.getElementById("heroSiblingsWrap");
  const list = document.getElementById("heroSiblings");
  if (!wrap || !list) return;

  const child = getSelectedChild();
  const siblings = getSiblingsFor(child);

  const selectedNames = new Set(Array.from(list.querySelectorAll('input:checked'), (box) => box.value));
  list.innerHTML = "";
  if (!child.name || child.name === t("child_fallback_name") || siblings.length === 0) {
    wrap.classList.add("hidden");
    return;
  }

  wrap.classList.remove("hidden");
  siblings.forEach((s) => {
    const rel = t(s.gender === "boy" ? "child_sibling_brother" : s.gender === "girl" ? "child_sibling_sister" : "child_sibling_neutral");
    const label = document.createElement("label");
    label.className = "sibling-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.value = s.name;
    cb.dataset.age = String(s.age || "");
    cb.dataset.gender = s.gender || "neutral";
    cb.checked = selectedNames.has(s.name);
    const nameSpan = document.createElement("span");
    nameSpan.textContent = t("child_include_sibling", { name: formatName(s.name) });
    const metaSpan = document.createElement("span");
    metaSpan.className = "sibling-meta";
    metaSpan.textContent = s.age ? `(${rel}, ${s.age})` : `(${rel})`;
    label.appendChild(cb);
    label.appendChild(nameSpan);
    label.appendChild(metaSpan);
    list.appendChild(label);
  });
}

/** Return the names of siblings currently ticked in the Hero form. */
export function getTickedHeroSiblings() {
  const list = document.getElementById("heroSiblings");
  if (!list) return [];
  const boxes = list.querySelectorAll('input[type="checkbox"]:checked');
  return Array.from(boxes).map((cb) => ({
    name: cb.value,
    age: Number(cb.dataset.age) || null,
    gender: cb.dataset.gender || "neutral",
  }));
}

/** Update the series label + reset button for the currently selected child. */
export function updateHeroSeriesLabel() {
  const label = document.getElementById("heroSeriesLabel");
  const resetBtn = document.getElementById("heroSeriesResetBtn");
  if (!label || !resetBtn) return;

  const child = getSelectedChild();
  if (!child.name || child.name === t("child_fallback_name")) {
    label.textContent = t("series_start");
    resetBtn.classList.add("hidden");
    return;
  }
  const series = state.cachedSeries[child.name];
  const nightCount = series?.nightCount || 0;
  if (nightCount === 0) {
    label.textContent = t("series_new", { name: formatName(child.name) });
    resetBtn.classList.add("hidden");
  } else {
    const nextNight = nightCount + 1;
    const title = series?.lastTitle ? t("series_last", { title: series.lastTitle }) : "";
    label.textContent = t("series_night", { night: nextNight, name: formatName(child.name), last: title });
    resetBtn.classList.remove("hidden");
  }
}

/** Reset the series counter for the selected child (local + Firestore). */
export async function resetHeroSeries() {
  const child = getSelectedChild();
  if (!child.name || child.name === t("child_fallback_name")) return;
  if (!confirm(t("series_reset_confirm", { name: formatName(child.name) }))) return;

  delete state.cachedSeries[child.name];
  updateHeroSeriesLabel();

  if (!state.currentUser) return;
  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { [`series.${child.name}`]: null });
  } catch (e) {
    console.error("Reset series failed:", e);
  }
}

/** After a successful Hero generation, persist the next series state. */
export async function advanceHeroSeries(childName, title, storyText) {
  if (!state.currentUser || !childName) return;
  const prev = state.cachedSeries[childName] || { nightCount: 0 };
  const summary = String(storyText || "").slice(0, 400);
  const next = {
    nightCount: (prev.nightCount || 0) + 1,
    lastTitle: title || prev.lastTitle || "",
    lastSummary: summary,
    lastSavedAt: new Date().toISOString(),
  };
  state.cachedSeries[childName] = next;
  updateHeroSeriesLabel();

  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { [`series.${childName}`]: next });
  } catch (e) {
    console.error("Advance series failed:", e);
  }
}

// =============================================================================
// Child form (add / edit)
// =============================================================================

// Index of the child currently being edited, or null for "add new" mode.
let editingChildIndex = null;

export function getChildEditIndex() {
  return editingChildIndex;
}

export function setEditMode(index) {
  editingChildIndex = index;
  const saveBtn   = document.getElementById("saveChildBtn");
  const cancelBtn = document.getElementById("cancelEditBtn");
  const heading   = document.getElementById("childFormHeading");
  if (saveBtn) {
    saveBtn.dataset.i18n = index === null ? "save_child" : "update_child";
    saveBtn.textContent = t(saveBtn.dataset.i18n);
  }
  if (cancelBtn) cancelBtn.classList.toggle("hidden", index === null);
  if (heading) {
    heading.dataset.i18n = index === null ? "add_child_heading" : "edit_child_heading";
    heading.textContent = t(heading.dataset.i18n);
  }
}

export function clearChildForm() {
  document.getElementById("childName").value = "";
  document.getElementById("childAge").value = "";
  document.getElementById("childGender").value = "";
  document.getElementById("childInterests").value = "";
  const ap  = document.getElementById("childAppearance"); if (ap)  ap.value  = "";
  const pet = document.getElementById("childPet");        if (pet) pet.value = "";
  const bf  = document.getElementById("childBestFriend"); if (bf)  bf.value  = "";
  const toy = document.getElementById("childFavToy");     if (toy) toy.value = "";
  ["childSkinTone", "childHairColor", "childHairStyle", "childEyeColour", "childGlasses"].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ""; });
}

export function cancelEditChild() {
  clearChildForm();
  setEditMode(null);
}

export async function saveChild() {
  if (saveChildInFlight) return;
  if (!state.currentUser) {
    showToast(t("child_login_required"), "error");
    return;
  }

  const name         = document.getElementById("childName")?.value.trim() || "";
  const ageInput     = document.getElementById("childAge")?.value.trim() || "";
  const genderValue  = (document.getElementById("childGender")?.value || "neutral").trim().toLowerCase();
  const gender       = ["girl", "boy", "neutral"].includes(genderValue) ? genderValue : "neutral";
  const interestsInput = document.getElementById("childInterests")?.value.trim() || "";
  const appearance   = (document.getElementById("childAppearance")?.value || "").trim().slice(0, 200);
  const appearanceProfile = normalizeAppearanceProfile({
    skinTone: document.getElementById("childSkinTone")?.value,
    hairColor: document.getElementById("childHairColor")?.value,
    hairStyle: document.getElementById("childHairStyle")?.value,
    eyes: document.getElementById("childEyeColour")?.value,
    glasses: document.getElementById("childGlasses")?.value,
  });
  const pet          = (document.getElementById("childPet")?.value || "").trim().slice(0, 60);
  const bestFriend   = (document.getElementById("childBestFriend")?.value || "").trim().slice(0, 60);
  const favToy       = (document.getElementById("childFavToy")?.value || "").trim().slice(0, 60);

  const interests    = interestsInput.split(",").map((i) => i.trim().toLowerCase()).filter(Boolean);
  const safeInterests = interests.length ? interests : ["fun adventures"];
  const ageNumber    = Number(ageInput);
  const age          = ageInput && !Number.isNaN(ageNumber) && ageNumber >= 1 && ageNumber <= 18
    ? String(ageNumber)
    : null;

  if (!name) {
    showToast(t("child_name_required"), "error");
    return;
  }

  // Safety check — name and free-text fields must be family-safe
  const fieldsToCheck = [name, appearance, pet, bestFriend, favToy, interestsInput].filter(Boolean);
  if (fieldsToCheck.some(f => !isInputSafe(f))) {
    showToast(t("child_safe"), "error");
    return;
  }

  const MAX_CHILDREN = 4;
  if (editingChildIndex === null && state.cachedChildren.length >= MAX_CHILDREN) {
    showToast(t("alert_max_children", { max: MAX_CHILDREN }), "error");
    return;
  }

  const previousRecord = editingChildIndex === null ? null : state.cachedChildren[editingChildIndex];
  const nextRecord = {
    id: previousRecord?.id || createChildId(),
    name,
    age,
    gender: gender || "neutral",
    interests: safeInterests,
    appearance: appearance || "",
    appearanceProfile,
    pet: pet || "",
    bestFriend: bestFriend || "",
    favToy: favToy || "",
    includeClassicTales: previousRecord?.includeClassicTales !== false,
  };

  const wasEditing = editingChildIndex !== null;
  saveChildInFlight = true;
  const saveButton = document.getElementById("saveChildBtn");
  if (saveButton) saveButton.disabled = true;
  try {
    const userRef = doc(db, "users", state.currentUser.uid);

    // A skipped random child is session-only. Replace it with the real profile.
    if (state.guestChildMode) {
      state.cachedChildren = [];
      state.selectedChildIndex = 0;
      state.guestChildMode = false;
      editingChildIndex = null;
    }

    let updated;
    if (editingChildIndex === null) {
      updated = [...state.cachedChildren, nextRecord].slice(0, 4);
      await setDoc(userRef, { children: updated }, { merge: true });
    } else {
      const prev    = state.cachedChildren[editingChildIndex] || {};
      updated = state.cachedChildren.map((c, i) => (i === editingChildIndex ? nextRecord : c));
      const updates = { children: updated };
      // Migrate per-child keys when a child is renamed
      if (prev.name && prev.name !== name) {
        const prevStreak = state.cachedStreaks[prev.name];
        const prevSeries = state.cachedSeries[prev.name];
        updates[`streaks.${prev.name}`] = null;
        updates[`series.${prev.name}`]  = null;
        if (prevStreak) updates[`streaks.${name}`] = prevStreak;
        if (prevSeries) updates[`series.${name}`]  = prevSeries;
        updates.library = state.cachedLibrary.map((e) =>
          e.childName === prev.name ? { ...e, childName: name } : e
        );
      }
      await setDoc(userRef, updates, { merge: true });
    }

    // Update the in-memory profile immediately so the UI cannot appear to lose a saved child.
    state.cachedChildren = updated || state.cachedChildren;
    clearChildForm();
    setEditMode(null);
    await loadChildren();
    const savedIndex = state.cachedChildren.findIndex((child) => child?.name === name);
    if (savedIndex >= 0) state.selectedChildIndex = savedIndex;
    _renderChildrenList?.();

    if (state.cachedChildren.length === 1) state.selectedChildIndex = 0;
    state.guestChildMode = false;
    showToast(t(wasEditing ? "child_updated" : "child_saved"), "success");
  } catch (error) {
    console.error("Save child failed:", error);
    showToast(t("alert_save_child_fail"), "error");
  } finally {
    saveChildInFlight = false;
    if (saveButton) saveButton.disabled = false;
  }
}

window.addEventListener("sas:languagechange", () => {
  setEditMode(editingChildIndex);
  renderHeroSiblings();
  updateHeroSeriesLabel();
});

export async function loadChildren(snap) {
  if (!state.currentUser) return;

  try {
    const userSnap = snap || await getDoc(doc(db, "users", state.currentUser.uid));
    if (!userSnap.exists()) return;

    const data = userSnap.data();
    state.cachedChildren        = Array.isArray(data.children)
      ? data.children.slice(0, 4).map((child) => ({
          ...child,
          id: child?.id || createChildId(),
        }))
      : [];
    state.cachedEverlastingThreads = {};
    await Promise.all(state.cachedChildren.map(async (child) => {
      if (!child?.id) return;
      try {
        const threadSnap = await getDoc(doc(db, "users", state.currentUser.uid, "children", child.id, "everlastingThread", "current"));
        if (threadSnap.exists()) state.cachedEverlastingThreads[child.id] = normalizeEverlastingThread(threadSnap.data(), child);
      } catch (error) {
        console.warn("Everlasting thread load skipped:", error?.code || error?.message || error);
      }
    }));
    state.guestChildMode       = false;
    state.cachedStreaks          = data.streaks && typeof data.streaks === "object" ? data.streaks : {};
    state.cachedLibrary         = Array.isArray(data.library) ? data.library : [];
    state.cachedSeries          = data.series && typeof data.series === "object" ? data.series : {};
    state.cachedTrial           = data.trial && typeof data.trial === "object" ? data.trial : null;
    state.cachedDialect         = _normalizeDialect
      ? _normalizeDialect(data.storyLocale || data.storyDialect)
      : (data.storyLocale || data.storyDialect || "en-GB");
    state.cachedIsPremium       = !!(data.isPremium || data.isSubscribed);
    state.cachedStoriesRemaining = typeof data.storiesRemaining === "number" ? data.storiesRemaining : 0;
    state.shareAnonymousThemes  = data.shareAnonymousThemes === true;
    state.includeClassicTales  = data.includeClassicTales !== false;
    state.storySensitivity = data.storySensitivity && typeof data.storySensitivity === "object"
      ? {
          avoidTopics: Array.isArray(data.storySensitivity.avoidTopics)
            ? data.storySensitivity.avoidTopics.filter((topic) => typeof topic === "string").slice(0, 12)
            : [],
          gentleOnly: data.storySensitivity.gentleOnly === true,
        }
      : { avoidTopics: [], gentleOnly: false };
    state.cachedContinuation    = data.continuation && typeof data.continuation === "object"
      ? data.continuation
      : null;
    await window.OfflineLibrary?.sync?.(state.currentUser.uid, state.cachedLibrary);

    await _ensureTrialInitialised?.();

    // Clamp selected index
    if (state.selectedChildIndex >= state.cachedChildren.length) {
      state.selectedChildIndex = Math.max(0, state.cachedChildren.length - 1);
    }

    _renderTrialState?.();
    _updateHomeChildCard?.();
    _updateStreakDisplay?.();
    _renderLibrary?.();
    _renderDialectControls?.();
  } catch (error) {
    console.error("Load children failed:", error.code || error.message);
    if (!Array.isArray(state.cachedChildren)) state.cachedChildren = [];
    if (typeof state.cachedStreaks !== "object" || state.cachedStreaks === null) state.cachedStreaks = {};
    if (!Array.isArray(state.cachedLibrary)) state.cachedLibrary = [];
    // Auth token refresh on load causes transient permission-denied — not a real connection error
    const code = error.code || "";
    const silentCodes = ["permission-denied", "unauthenticated", "cancelled", "aborted"];
    if (!silentCodes.includes(code)) {
      showToast(t("data_load_failed"), "info");
    }
  }
}

// =============================================================================
// Continuation sync — Firestore-backed cloud continuation storage
// =============================================================================

/**
 * Persist continuation state to Firestore (authoritative) + localStorage (offline cache).
 * Called by app.js when the user taps "Continue Tomorrow".
 */
export async function saveContinuationToFirestore(continuationData) {
  state.cachedContinuation = continuationData;
  // Keep localStorage as offline cache
  try { localStorage.setItem("continuationState", JSON.stringify(continuationData)); } catch {}

  if (!state.currentUser) return;
  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { continuation: continuationData });
    if (continuationData?.childId) {
      await saveEverlastingThread(continuationData.childId, {
        ...state.cachedEverlastingThreads[continuationData.childId],
        paused: false,
        updatedAt: new Date().toISOString(),
        continuitySummary: continuationData.summary || "",
        pendingChapter: continuationData,
      });
    }
  } catch (e) {
    console.error("Continuation save failed:", e.code || e.message);
  }
}

/**
 * Clear continuation from Firestore + localStorage + state after it's been used.
 */
export async function clearContinuationFromFirestore() {
  state.cachedContinuation = null;
  try { localStorage.removeItem("continuationState"); } catch {}

  if (!state.currentUser) return;
  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { continuation: deleteField() });
  } catch (e) {
    console.error("Continuation clear failed:", e.code || e.message);
  }
}

function everlastingThreadRef(childId) {
  if (!state.currentUser || !childId) return null;
  return doc(db, "users", state.currentUser.uid, "children", String(childId), "everlastingThread", "current");
}

export async function saveEverlastingThread(childId, threadData, { authoritative = false } = {}) {
  if (!childId) return;
  const child = state.cachedChildren.find(item => item.id === childId) || { id: childId };
  const cached = state.cachedEverlastingThreads[childId] || {};
  if (Number(threadData.chapterCount || 0) < Number(cached.chapterCount || 0) && threadData.chapterCount != null) return;
  state.cachedEverlastingThreads[childId] = normalizeEverlastingThread({ ...cached, ...threadData }, child);
  try { localStorage.setItem(`everlastingThread:${childId}`, JSON.stringify(state.cachedEverlastingThreads[childId])); } catch {}
  const ref = everlastingThreadRef(childId);
  // A completed worker already committed this thread transactionally. Cache it,
  // but do not send a stale client snapshot back over the authoritative ledger.
  if (ref && !authoritative) {
    const candidate = state.cachedEverlastingThreads[childId];
    const committed = await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(ref);
      const current = normalizeEverlastingThread(snapshot.exists() ? snapshot.data() : {}, child);
      const next = candidate.chapterCount >= current.chapterCount ? candidate : current;
      const canon = current.chapterCount ? current.coreCanon : next.coreCanon;
      const merged = normalizeEverlastingThread({ ...next, coreCanon: canon,
        heroState: normalizeEverlastingHeroState(next.heroState, { previous: current.heroState, coreCanon: canon }),
        recentChapters: normalizeRecentChapters([...current.recentChapters, ...next.recentChapters]),
        ...(Object.hasOwn(threadData, "paused") ? { paused: threadData.paused === true } : {}),
        ...(Object.hasOwn(threadData, "pendingChapter") && candidate.chapterCount >= current.chapterCount ? { pendingChapter: threadData.pendingChapter } : {}),
      }, child);
      transaction.set(ref, merged, { merge: true });
      return merged;
    });
    state.cachedEverlastingThreads[childId] = committed;
    try { localStorage.setItem(`everlastingThread:${childId}`, JSON.stringify(committed)); } catch {}
  }
}

export async function setEverlastingThreadPaused(childId, paused) {
  await saveEverlastingThread(childId, { paused: Boolean(paused), updatedAt: new Date().toISOString() });
}

export async function resetEverlastingThread(childId) {
  const next = { childId, paused: false, chapterCount: 0, continuitySummary: "", chapters: [], updatedAt: new Date().toISOString() };
  state.cachedEverlastingThreads[childId] = next;
  state.cachedContinuation = null;
  try { localStorage.removeItem(`everlastingThread:${childId}`); } catch {}
  const ref = everlastingThreadRef(childId);
  if (ref) await setDoc(ref, next);
  if (state.currentUser) await updateDoc(doc(db, "users", state.currentUser.uid), { continuation: deleteField() });
}

export async function deleteEverlastingThread(childId) {
  delete state.cachedEverlastingThreads[childId];
  if (state.cachedContinuation?.childId === childId) state.cachedContinuation = null;
  try { localStorage.removeItem(`everlastingThread:${childId}`); } catch {}
  const ref = everlastingThreadRef(childId);
  if (ref) await deleteDoc(ref);
}
