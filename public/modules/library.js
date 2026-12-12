// =============================================================================
// Story Library — visual bookshelf, story covers, save/delete, keepsake support.
// Depends on: app-state.js, i18n.js, toast.js, utils.js, Firebase Firestore CDN
// Callbacks injected via configure(): displayStory, enterReadingMode
// =============================================================================

import {
  doc,
  updateDoc,
  arrayUnion,
  arrayRemove,
} from "../vendor/firebase/10.12.5/firebase-firestore.js";
import { db } from "../firebase-init.js?v=20260611a";
import { state } from "./app-state.js";
import { t, getCurrentLanguage } from "./i18n.js";
import { showToast } from "./toast.js";
import { formatName } from "./utils.js";
import { storedStoryLanguage, normalizeContentLanguage } from "./story-locale.js";
import { createStoryReader, createStoryViewGuard, storyDisplayPresentation } from "./story-reader.js";

let _displayStory = null;
let _enterReadingMode = null;
let librarySaveInFlight = false;
let _translateStory = null;
let storage = null;
try { storage = localStorage; } catch {}
const reader = createStoryReader({ translate: (...args) => _translateStory?.(...args), storage });
const readGuard = createStoryViewGuard(getCurrentLanguage, () => state.currentUser?.uid || null);
let renderEpoch = 0;

export function getSavedStoryTitle(entry) {
  return storyDisplayPresentation(reader, entry, getCurrentLanguage(), state.currentUser?.uid, t("story_saved_title")).title;
}
export async function translateStoryForReading(entry, language = getCurrentLanguage()) {
  return reader.read(entry, language, state.currentUser?.uid);
}
window.addEventListener("sas:languagechange", () => {
  readGuard.invalidate();
  renderLibrary();
});

export function configure({ displayStory, enterReadingMode, translateStory }) {
  _translateStory = translateStory;
  _displayStory = displayStory;
  _enterReadingMode = enterReadingMode;
}

export function formatSavedDate(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString(getCurrentLanguage(), { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

// =============================================================================
// Story Cover System — deterministic gradient + motif per story
// =============================================================================

const COVER_PALETTES = {
  sleepy:       { from: "#1a0a4a", via: "#2d1b69", to: "#0f0b1f", accent: "#7b61ff", motif: "🌙" },
  adventure:    { from: "#0a2a4a", via: "#1a4a6a", to: "#0f1f3f", accent: "#3cd2be", motif: "⭐" },
  hero:         { from: "#2a0a1a", via: "#4a1a3a", to: "#1a0a2a", accent: "#ff6ec7", motif: "✨" },
  feelings:     { from: "#1a2a0a", via: "#2a4a1a", to: "#0f1f0a", accent: "#4cdb93", motif: "💚" },
  today:        { from: "#2a1a0a", via: "#4a3a1a", to: "#1f0f0a", accent: "#f6c453", motif: "🌅" },
  "family-magic": { from: "#1a0a2a", via: "#3a1a5a", to: "#0a0a1f", accent: "#ff6ec7", motif: "💜" },
  keepsake:     { from: "#1a1000", via: "#3a2800", to: "#0f0a00", accent: "#f6c453", motif: "⭐" },
  random:       { from: "#0a1a2a", via: "#1a2a4a", to: "#0a0f1f", accent: "#7b61ff", motif: "🌟" },
  create:       { from: "#0a2a1a", via: "#1a4a3a", to: "#0a1f14", accent: "#3cd2be", motif: "✨" },
  quick:        { from: "#1a0a3a", via: "#2a1a5a", to: "#0f0a2a", accent: "#9f7dff", motif: "🌙" },
};

const INTEREST_TINTS = {
  dragons:      "#ff6b35",
  space:        "#4fc3f7",
  fairies:      "#ff80ab",
  dinosaurs:    "#81c784",
  pirates:      "#a1887f",
  ocean:        "#26c6da",
  animals:      "#aed581",
  magic:        "#ce93d8",
  superheroes:  "#ef9a9a",
  princesses:   "#f48fb1",
  robots:       "#80cbc4",
  sport:        "#ffcc02",
};

const AGE_BAND_LABELS = {
  young: "library_age_young",
  middle: "library_age_middle",
  older: "library_age_older",
};

const MODE_LABELS = {
  sleepy:         "library_mode_sleepy",
  adventure:      "library_mode_adventure",
  hero:           "library_mode_hero",
  feelings:       "library_mode_feelings",
  today:          "library_mode_today",
  "family-magic": "library_mode_family_magic",
  keepsake:       "library_mode_keepsake",
  random:         "library_mode_random",
  create:         "library_mode_create",
  quick:          "library_mode_quick",
};

function getCoverPalette(mode, interests = []) {
  const base = COVER_PALETTES[mode] || COVER_PALETTES.random;
  const interest = Array.isArray(interests) ? interests[0] : "";
  const tint = INTEREST_TINTS[interest] || null;
  return { ...base, tint };
}

function buildCoverArt(palette, title) {
  const { from, via, to, accent, motif, tint } = palette;

  // Generate 3-6 decorative stars/particles
  const particles = Array.from({ length: 5 }, (_, i) => {
    const x = 10 + (i * 17) + Math.floor((title.charCodeAt(i % title.length) || 65) % 22);
    const y = 8 + (i * 12) + Math.floor((title.charCodeAt((i + 2) % title.length) || 65) % 28);
    const size = 0.7 + (i % 3) * 0.25;
    const opacity = 0.3 + (i % 4) * 0.12;
    return `<span class="cover-particle" style="left:${x}%;top:${y}%;font-size:${size}em;opacity:${opacity}">★</span>`;
  }).join("");

  const gradient = tint
    ? `linear-gradient(145deg, ${from} 0%, ${tint}22 50%, ${to} 100%)`
    : `linear-gradient(145deg, ${from} 0%, ${via} 55%, ${to} 100%)`;

  return `
    <div class="cover-art" style="background:${gradient}">
      <div class="cover-glow" style="background:radial-gradient(ellipse at 60% 35%, ${accent}28 0%, transparent 70%)"></div>
      ${particles}
      <span class="cover-motif">${motif}</span>
    </div>
  `;
}

// =============================================================================
// Render — premium visual bookshelf
// =============================================================================

export function renderLibrary() {
  const epoch = ++renderEpoch;
  const language = getCurrentLanguage();
  const uid = state.currentUser?.uid;
  const list = document.getElementById("libraryList");
  const hint = document.getElementById("libraryHint");
  if (!list) return;

  const child = state.cachedChildren[state.selectedChildIndex] || {};
  const name = child.name;
  const childInterests = Array.isArray(child.interests) ? child.interests : [];

  const items = (name && name !== "a little one")
    ? state.cachedLibrary
        .filter((s) => s && s.childName === name)
        .sort((a, b) => {
          // Keepsakes always float to top
          if (a.isKeepsake && !b.isKeepsake) return -1;
          if (!a.isKeepsake && b.isKeepsake) return 1;
          return String(b.savedAt || "").localeCompare(String(a.savedAt || ""));
        })
    : [];

  list.innerHTML = "";

  if (items.length === 0) {
    if (hint) hint.textContent = "";
    const emptyDiv = document.createElement("div");
    emptyDiv.className = "library-empty";
    emptyDiv.innerHTML = name
      ? `<div class="library-empty-icon">📚</div>
         <h2>${t("library_empty_title")}</h2>
         <p>${t("library_empty_hint")}</p>
         <button class="btn primary" data-action="navigate" data-arg="home">${t("library_create_first")}</button>`
      : `<div class="library-empty-icon">📚</div>
         <h2>${t("library_empty_title")}</h2>
         <p>${t("library_add_hint")}</p>
         <button class="btn primary" data-action="navigate" data-arg="children">${t("library_add_child")}</button>`;
    list.appendChild(emptyDiv);
    return;
  }

  if (hint) {
    const ks = items.filter(i => i.isKeepsake).length;
    const regular = items.length - ks;
    const parts = [];
    if (regular > 0) parts.push(t(regular === 1 ? "library_count_story" : "library_count_stories", { count: regular }));
    if (ks > 0) parts.push(t(ks === 1 ? "library_count_keepsake" : "library_count_keepsakes", { count: ks }));
    hint.textContent = t("library_child_summary", { name: formatName(name), counts: parts.join(" · ") });
  }

  items.forEach((item) => {
    const mode = item.mode || "random";
    const interests = item.interests || childInterests;
    const palette = getCoverPalette(mode, interests);
    const modeLabel = t(MODE_LABELS[mode] || "library_mode_random");
    const ageBandLabel = AGE_BAND_LABELS[item.ageBand] ? t(AGE_BAND_LABELS[item.ageBand]) : "";
    const title = getSavedStoryTitle(item);
    const dateStr = formatSavedDate(item.savedAt);
    const isKeepsake = !!item.isKeepsake;

    const card = document.createElement("div");
    card.className = `story-book-card${isKeepsake ? " story-book-keepsake" : ""}`;
    card.dataset.id = item.id;

    card.innerHTML = `
      ${buildCoverArt(palette, title)}
      <div class="story-book-info">
        <div class="story-book-badges">
          <span class="story-book-badge mode-badge">${modeLabel}</span>
          <span class="story-book-badge">${t("story_ai_generated")}</span>
          ${ageBandLabel ? `<span class="story-book-badge age-badge">${ageBandLabel}</span>` : ""}
          ${isKeepsake ? `<span class="story-book-badge keepsake-badge">${t("library_mode_keepsake")}</span>` : ""}
        </div>
        <h3 class="story-book-title"></h3>
        <p class="story-book-meta">${dateStr}</p>
      </div>
      <div class="story-book-actions">
        <button type="button" class="story-book-read-btn" aria-label="${t("library_read_aria")}">
          <span>▶</span> ${t("library_read")}
        </button>
        ${!isKeepsake ? `<button type="button" class="story-book-del-btn" aria-label="${t("library_remove_aria")}">✕</button>` : ""}
      </div>
    `;

    card.querySelector(".story-book-title").textContent = title;
    card.querySelector(".story-book-read-btn").addEventListener("click", () => reReadFromLibrary(item.id));
    const delBtn = card.querySelector(".story-book-del-btn");
    if (delBtn) delBtn.addEventListener("click", (e) => { e.stopPropagation(); deleteFromLibrary(item.id); });

    list.appendChild(card);
  });

  // Translate in a bounded queue through the same private, authenticated AI
  // route used for reading. Originals remain visible and stored unchanged.
  if (uid && _translateStory) {
    let next = 0;
    const refreshTitles = async () => {
      while (next < items.length && epoch === renderEpoch && language === getCurrentLanguage() && uid === state.currentUser?.uid) {
        const item = items[next++];
        try {
          const translated = await reader.read(item, language, uid);
          if (epoch !== renderEpoch || language !== getCurrentLanguage() || uid !== state.currentUser?.uid) return;
          const card = [...list.children].find((node) => node.dataset.id === String(item.id));
          if (card) card.querySelector(".story-book-title").textContent = translated.title;
          window.dispatchEvent(new CustomEvent("sas:storytitlechange", { detail: { id: item.id } }));
        } catch { /* Offline: keep the saved original, never discard the story. */ }
      }
    };
    void refreshTitles();
    void refreshTitles();
  }
}

// =============================================================================
// Save / delete
// =============================================================================

export async function saveStoryToLibrary({ childName, title, text, mode, ageBand, interests, isKeepsake, usedSeed, language, sourceEntryId }) {
  if (!state.currentUser || !childName || !text) return false;

  if (state.cachedLibrary.some((s) => s.id === sourceEntryId || (s.childName === childName && s.text === text))) return false;

  const entry = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    childName,
    title: title || t("your_story"),
    text,
    language: normalizeContentLanguage(language || state.currentStoryLanguage || getCurrentLanguage()),
    mode: mode || "random",
    ageBand: ageBand || "",
    interests: interests || [],
    isKeepsake: !!isKeepsake,
    savedAt: new Date().toISOString(),
    usedSeed: usedSeed && typeof usedSeed === "object" ? usedSeed : null,
  };

  state.cachedLibrary = [entry, ...state.cachedLibrary];
  renderLibrary();

  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { library: arrayUnion(entry) });
    await window.OfflineLibrary?.sync?.(state.currentUser.uid, state.cachedLibrary);
    return true;
  } catch (error) {
    console.error("Library save failed:", error.code || error.message);
    state.cachedLibrary = state.cachedLibrary.filter((s) => s.id !== entry.id);
    renderLibrary();
    showToast(t("library_save_error"), "info");
    return false;
  }
}

export async function saveCurrentStoryToLibrary() {
  const btn = document.getElementById("saveToLibraryBtn");
  if (librarySaveInFlight) return;
  if (!state.currentStoryText || !state.currentStoryChildName) {
    showToast(t("library_choose_child"), "error");
    return;
  }

  const dupe = state.cachedLibrary.find(
    (s) => s.id === state.currentStorySourceEntryId || (s.childName === state.currentStoryChildName && s.text === state.currentStoryText)
  );
  if (dupe) {
    showToast(t("library_duplicate"), "info");
    return;
  }

  const child = state.cachedChildren.find(c => c.name === state.currentStoryChildName) || {};
  // Saving a display translation must never replace the generated original.
  const original = state.currentStoryOriginal || { title: state.currentStoryTitle, text: state.currentStoryText, language: state.currentStoryLanguage };

  librarySaveInFlight = true;
  if (btn) btn.disabled = true;
  try {
    const ok = await saveStoryToLibrary({
      childName: state.currentStoryChildName,
      title: original.title,
      text: original.text,
      mode: state.currentStoryMode || "random",
      ageBand: state.currentStoryAgeBand || "",
      interests: Array.isArray(child.interests) ? child.interests : [],
      usedSeed: state.currentStoryUsedSeed,
      language: storedStoryLanguage(original) || state.currentStoryLanguage,
      sourceEntryId: state.currentStorySourceEntryId,
    });

    if (ok) {
      state.currentStorySourceEntryId = state.cachedLibrary.find((entry) => entry.childName === state.currentStoryChildName && entry.text === original.text)?.id || null;
      showToast(t("library_story_saved"), "success");
      setTimeout(() => showToast(t("library_sweet_dreams", { name: state.currentStoryChildName }), "success"), 1800);
      if (btn) btn.textContent = t("library_saved");
    } else {
      showToast(t("library_save_failed"), "error");
      if (btn) btn.disabled = false;
    }
  } finally {
    librarySaveInFlight = false;
  }
}

export async function deleteFromLibrary(id) {
  if (!state.currentUser || !id) return;
  const entry = state.cachedLibrary.find((s) => s.id === id);
  if (!entry) return;
  if (entry.isKeepsake) {
    showToast(t("library_permanent"), "info");
    return;
  }
  if (!confirm(t("library_remove_confirm", { title: getSavedStoryTitle(entry) }))) return;

  const prev = state.cachedLibrary;
  state.cachedLibrary = state.cachedLibrary.filter((s) => s.id !== id);
  renderLibrary();

  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { library: arrayRemove(entry) });
    await window.OfflineLibrary?.sync?.(state.currentUser.uid, state.cachedLibrary);
  } catch (error) {
    console.error("Library delete failed:", error);
    state.cachedLibrary = prev;
    renderLibrary();
    showToast(t("alert_remove_story_fail"), "error");
  }
}

export async function reReadFromLibrary(id) {
  const entry = state.cachedLibrary.find((s) => s.id === id);
  if (!entry) return;
  readGuard.invalidate();
  const token = readGuard.capture();
  const context = { childName: entry.childName, mode: entry.mode, ageBand: entry.ageBand, sourceEntry: entry, sourceEntryId: entry.id, usedSeed: entry.usedSeed };
  try {
    if (!reader.peek(entry, token.language, token.uid)) showToast(t("story_translating"), "info");
    const translated = await reader.read(entry, token.language, token.uid);
    if (!readGuard.isCurrent(token) || !state.cachedLibrary.some((story) => story.id === id)) return;
    _displayStory?.(translated.title, translated.text, { ...context, language: translated.language });
    _enterReadingMode?.();
  } catch {
    if (!readGuard.isCurrent(token)) return;
    showToast(t("story_translation_unavailable"), "info");
    // Explicit original-language reading is available offline. Never silently
    // pretend an untranslated original is in the newly selected language.
    if (confirm(t("story_read_original_confirm"))) {
      if (!readGuard.isCurrent(token)) return;
      _displayStory?.(entry.title || t("story_untitled"), entry.text, { ...context, language: storedStoryLanguage(entry), originalLanguage: true });
      _enterReadingMode?.();
    }
  }
}
