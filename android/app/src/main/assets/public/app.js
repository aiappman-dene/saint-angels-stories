
// =============================================================================
// 🔥 FIREBASE SETUP (MUST BE AT VERY TOP)
// =============================================================================

// ✅ Import from firebase-init.js — unified single instance for all tabs
// All Firebase functions exported from one source to prevent instance duplication
import {
  auth,
  authReady,
  db,
  onAuthStateChanged,
  doc,
  getDoc,
  updateDoc,
  setDoc,
  collection,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  serverTimestamp,
  getAppCheckToken,
  collectAuthDiagnostics,
} from "./firebase-init.js?v=20260611a";

// Magical loading experience — owns its DOM/CSS/timers. See public/components/loading.js
import { start as dtLoadingStart, stop as dtLoadingStop } from "./components/loading.js";
// Line-by-line story reveal — owns DOM, CSS transitions, reduced-motion handling.
import {
  revealStory as dtRevealStory,
  cancelReveal as dtCancelReveal,
  getActiveReveal as dtGetActiveReveal
} from "./components/story-reveal.js?v=20261209f";

import { getCurrentLanguage, setCurrentLanguage, t, applyUILanguage, getLanguageLabel, LS_LANG_KEY, SUPPORTED_LANGUAGES, RTL_LANGUAGES } from './modules/i18n.js';
import { pick, formatName } from './modules/utils.js';
import { isInputSafe } from './modules/safety.js?v=20260611a';
import { buildSeriesContinuationContext, getAgeGroup, buildSafeProceduralQuickStory } from './modules/story-engine.js?v=20261209f';
import { buildEndlessEverlastingRequest, buildEverlastingApiPayload, normalizeEverlastingThread, updateEverlastingThreadFromResult } from './modules/everlasting-engine.js?v=20261228b';
import { state } from './modules/app-state.js';
import { readAccessibilityPreferences, writeAccessibilityPreferences, normalizeAccessibilityProfile } from './modules/accessibility.js';
import { normalizeContentLanguage, storedStoryLanguage, isEnglishContent } from './modules/story-locale.js';
import { createStoryViewGuard } from './modules/story-reader.js';
import { showToast } from './modules/toast.js';
import { createStoryRequestError, withStoryTokenTimeout, storyRequestErrorFromResponse, storyRequestMessageKey } from './modules/story-request-errors.js';
import { updateStreakDisplay, recordStreakForChild, showMilestoneCelebration, todayKey, dayDiff, configure as configureStreaks } from './modules/streaks.js?v=20261209f';
import { renderLibrary, saveStoryToLibrary, saveCurrentStoryToLibrary, deleteFromLibrary, reReadFromLibrary, formatSavedDate, getSavedStoryTitle, translateStoryForReading, configure as configureLibrary } from './modules/library.js?v=20261209f';
import { signup, login, logout as authLogout, resetPassword, sendPhoneCode, verifyPhoneCode, deleteAccount, closeDeleteModal, confirmDeleteAccount } from './modules/auth.js?v=20261209f';
import { getSelectedChild, selectChild, createRandomChild, buildPersonalWorld, enrichInterestsWithContext, getSiblingsFor, renderHeroSiblings, getTickedHeroSiblings, updateHeroSeriesLabel, resetHeroSeries, advanceHeroSeries, getChildEditIndex, setEditMode, clearChildForm, cancelEditChild, saveChild, loadChildren, saveContinuationToFirestore, clearContinuationFromFirestore, saveEverlastingThread, setEverlastingThreadPaused, resetEverlastingThread, deleteEverlastingThread, appearancePrompt, configure as configureChildren } from './modules/children.js?v=20261209f';
import { configureProfileLocalization, displayProfileInterests, translatePrivateText } from './modules/profile-localization.js?v=20261209f';
import { generateDreamIdea } from './modules/dreambrain.js';

// =============================================================================
// APP CONFIGURATION
// =============================================================================

const APP_VERSION = String(window.SAINT_ANGELS_APP_VERSION || "2026.12.29");

// Display-only names stay in memory, never in HTML interpolation or attributes.
const upsellChildNames = new WeakMap();

let isGenerating = false;
let loadingInterval = null;
let lastGenerationTime = 0;
const COOLDOWN_MS = 5000;

// showToast — imported from ./modules/toast.js
// logout    — imported from ./modules/auth.js
window.logout = () => authLogout();

// Lightweight fetch wrapper to capture failing API requests and log headers
// and App Check tokens for mobile diagnostics. Logs are written to
// `localStorage.dt-last-fetch-error` and `localStorage.dt-last-request-headers`.
(() => {
  const _origFetch = window.fetch.bind(window);
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    // Instrument local API calls and the configured Cloud Run API endpoint.
    const shouldInstrument = url.startsWith('/') || url.includes(window.location.hostname) || url.includes('/api');
    if (!shouldInstrument || url.includes('/api/story/translate')) return _origFetch(input, init);

    // Never persist authorization, attestation tokens or family content in diagnostics.
    try { localStorage.removeItem('dt-last-request-headers'); } catch {}

    try {
      const res = await _origFetch(input, init);
      if (!res.ok) {
        try { localStorage.setItem('dt-last-fetch-error', JSON.stringify({ time: new Date().toISOString(), path: new URL(url, location.href).pathname, status: res.status })); } catch (e) {}
      }
      return res;
    } catch (err) {
      try { localStorage.setItem('dt-last-fetch-error', JSON.stringify({ time: new Date().toISOString(), url, error: String(err), userAgent: navigator.userAgent })); } catch (e) {}
      throw err;
    }
  };

  // Expose a quick diagnostic trigger for manual testing
  window.dtCollectClientDiagnostics = async () => {
    try {
      const diag = await collectAuthDiagnostics().catch(() => null);
      // Also capture current auth.currentUser and userAgent
      try { localStorage.setItem('dt-last-client-diagnostic', JSON.stringify({ diag, userAgent: navigator.userAgent })); } catch (e) {}
      return diag;
    } catch (e) { return { error: String(e) }; }
  };
})();

// =============================================================================
// Welcome Screen Logic
// =============================================================================
async function showWelcomeScreenIfNeeded(user, userSnap) {
  if (!user || !userSnap || !userSnap.exists()) return false;
  try {
    const data = userSnap.data();
    if (data.welcomeShown) return false;

    // Show welcome screen
    document.querySelectorAll('.page').forEach(p => p.classList.add('hidden'));
    const welcomePage = document.getElementById('pageWelcome');
    if (welcomePage) welcomePage.classList.remove('hidden');
    document.getElementById('bottomNav')?.classList.add('hidden');

    // Animate floating stars
    setupWelcomeStars();

    // Set flag in Firebase immediately
    const userDocRef = doc(db, "users", user.uid);
    await updateDoc(userDocRef, { welcomeShown: true });

    // Button handler
    const btn = document.getElementById('welcomeBeginBtn');
    if (btn) {
      btn.onclick = async () => {
        console.log("[Welcome] Begin button clicked");
        welcomePage.classList.add('hidden');
        
        // Show loading while we prepare the next view
        dtLoadingStart(t('loading_magic', 'Preparing your magical world...'));
        
        try {
          // Since we're here, the user is new or hasn't finished onboarding
          const { isNewUser } = await loadUserProfile(userSnap);
          if (isNewUser) {
            navigateTo("language");
          } else {
            await loadChildren(userSnap);
            navigateTo('home');
          }
        } catch (err) {
          console.error("[Welcome] Error during onboarding:", err);
          navigateTo('home'); // Fallback to home
        } finally {
          dtLoadingStop();
        }
      };
    }
    return true;
  } catch (err) {
    console.warn("[Auth] Welcome screen check skipped:", err.code || err.message || err);
    return false;
  }
}

function setupWelcomeStars() {
  const starsEl = document.querySelector('.welcome-stars');
  if (!starsEl) return;
  starsEl.innerHTML = '';
  for (let i = 0; i < 18; i++) {
    const star = document.createElement('span');
    star.textContent = '★';
    star.style.left = Math.random() * 98 + '%';
    star.style.bottom = Math.random() * 60 + 10 + 'px';
    star.style.fontSize = (0.9 + Math.random() * 0.7) + 'em';
    star.style.opacity = (0.5 + Math.random() * 0.5).toFixed(2);
    star.style.animationDelay = (Math.random() * 3.5) + 's';
    starsEl.appendChild(star);
  }
}
// =============================================================================
// Teddy Currency System — Frontend Logic
// =============================================================================
let teddyCount = null;
let teddyLastReset = null;
let monthlyStoriesRemaining = null;
let bonusStoriesRemaining = null;
let stagingTestStoriesRemaining = null;
let teddyGlowTimeout = null;

async function fetchTeddyCount() {
  if (!state.currentUser) return;
  try {
    const headers = await buildAuthenticatedJsonHeaders();
    const res = await fetch(`${API_BASE}/api/teddy-topup`, { method: "GET", headers });
    if (!res.ok) throw new Error("Failed to fetch teddies");
    const data = await res.json();
    teddyCount = data.teddies_remaining;
    monthlyStoriesRemaining = Number.isFinite(Number(data.monthly_remaining)) ? Number(data.monthly_remaining) : null;
    bonusStoriesRemaining = Number.isFinite(Number(data.bonus_credits)) ? Number(data.bonus_credits) : null;
    stagingTestStoriesRemaining = Number.isFinite(Number(data.staging_test_credits)) ? Number(data.staging_test_credits) : 0;
    teddyLastReset = data.teddies_last_reset;
    // Trust the server on premium status (accounts for dev bypass + subscriptions)
    if (data.is_premium === true) {
      state.cachedIsPremium = true;
    }
    updateTeddyCounterUI();
  } catch (e) {
    teddyCount = null;
    updateTeddyCounterUI();
  }
}

function updateTeddyCounterUI() {
  const teddyBtn = document.getElementById("addTeddiesBtn");
  const teddySpan = document.getElementById("teddyCount");
  if (!teddyBtn || !teddySpan) return;
  teddySpan.textContent = teddyCount == null ? "--" : teddyCount;
  teddyBtn.disabled = false; // Teddy Bear tokens are now available
  // Glow effect
  if (!teddyBtn.querySelector('.teddy-glow')) {
    const glow = document.createElement('span');
    glow.className = 'teddy-glow';
    teddyBtn.appendChild(glow);
  }
  // Low/zero teddy messages
  if (teddyCount !== null && teddyCount <= 3) {
    teddyBtn.dataset.i18nTitle = teddyCount === 0 ? "home_no_stories" : "home_low_stories";
    teddyBtn.title = t(teddyBtn.dataset.i18nTitle);
    teddyBtn.style.filter = teddyCount === 0 ? 'grayscale(0.7)' : '';
  } else {
    teddyBtn.dataset.i18nTitle = "home_stories_remaining";
    teddyBtn.title = t("home_stories_remaining");
    teddyBtn.style.filter = '';
  }
}

function animateTeddySparkle() {
  const teddyBtn = document.getElementById("addTeddiesBtn");
  if (!teddyBtn) return;
  let sparkle = teddyBtn.querySelector('.teddy-sparkle');
  if (!sparkle) {
    sparkle = document.createElement('span');
    sparkle.className = 'teddy-sparkle';
    sparkle.textContent = '✨';
    teddyBtn.appendChild(sparkle);
  }
  sparkle.style.opacity = 1;
  sparkle.style.animation = 'teddySparkle 1.2s ease-in-out';
  setTimeout(() => { sparkle.style.opacity = 0; }, 1200);
}

// Call this after login and after every story generation/top-up/reset
async function refreshTeddyState(animated = false) {
  await fetchTeddyCount();
  if (animated) animateTeddySparkle();
}

// (onAuthStateChanged handler moved above, see initialization section)
// =============================================================================
// Saint Angels Stories — Frontend Application
// =============================================================================
// Accessibility Modes: Dyslexia Friendly & Neurodivergent Friendly
// =============================================================================
const accessibilityPreferences = { dyslexia: false, neuro: false };

function loadAccessibilityPreferences() {
  try {
    Object.assign(accessibilityPreferences, readAccessibilityPreferences(localStorage));
  } catch {
    // Storage may be unavailable; the controls still work for this session.
  }
}

loadAccessibilityPreferences();

function isDyslexiaModeEnabled() {
  return accessibilityPreferences.dyslexia;
}

function isNeuroModeEnabled() {
  return accessibilityPreferences.neuro;
}

function setAccessibilityMode(mode, enabled) {
  if (!(mode in accessibilityPreferences)) return;
  accessibilityPreferences[mode] = Boolean(enabled);
  try {
    // Persist off as well as on; never let a legacy value resurrect the mode.
    writeAccessibilityPreferences(localStorage, accessibilityPreferences);
  } catch {}
  if (state.currentUser) {
    void setDoc(doc(db, "users", state.currentUser.uid), { accessibility: {
      ...accessibilityPreferences,
      dyslexiaMode: accessibilityPreferences.dyslexia,
      neurodivergentMode: accessibilityPreferences.neuro,
    } }, { merge: true }).catch((error) => {
      console.warn("Accessibility preference save failed:", error?.code || error?.message || error);
    });
  }
  applyAccessibilityState();
}

function applyAccessibilityState() {
  const dyslexiaOn = isDyslexiaModeEnabled();
  const neuroOn = isNeuroModeEnabled();
  document.body.classList.toggle("dyslexia", dyslexiaOn);
  document.body.classList.toggle("neuro", neuroOn);
  const readingMode = document.getElementById("readingMode");
  if (readingMode) {
    readingMode.classList.toggle("dyslexia", dyslexiaOn);
    readingMode.classList.toggle("neuro", neuroOn);
  }
  const dyslexiaToggle = document.getElementById("dyslexiaToggle");
  const neuroToggle = document.getElementById("neuroToggle");
  if (dyslexiaToggle) dyslexiaToggle.checked = dyslexiaOn;
  if (neuroToggle) neuroToggle.checked = neuroOn;
  dyslexiaToggle?.closest(".toggle-label")?.classList.toggle("active", dyslexiaOn);
  neuroToggle?.closest(".toggle-label")?.classList.toggle("active", neuroOn);
  const dyslexiaBtn = document.getElementById("toggleDyslexiaFont");
  if (dyslexiaBtn) {
    dyslexiaBtn.classList.toggle("active", dyslexiaOn);
    dyslexiaBtn.setAttribute("aria-pressed", String(dyslexiaOn));
  }
  // Let an in-flight reveal stop its timers as soon as calm mode is enabled.
  window.dispatchEvent(new CustomEvent("dt-accessibility-change", {
    detail: { dyslexia: dyslexiaOn, neuro: neuroOn }
  }));
}

window.addEventListener("storage", (event) => {
  if (event.key === null || ["dt-dyslexia", "dt-neuro", "readingDyslexia"].includes(event.key)) {
    loadAccessibilityPreferences();
    applyAccessibilityState();
  }
});

document.addEventListener('DOMContentLoaded', () => {
  const inspireDreamButton = document.getElementById('inspireDreamButton');
  const everlastingInterestInput = document.getElementById('everlastingInterestInput');
  if (inspireDreamButton && everlastingInterestInput) {
    inspireDreamButton.addEventListener('click', () => {
      everlastingInterestInput.value = generateDreamIdea();
      everlastingInterestInput.dispatchEvent(new Event('input', { bubbles: true }));
      everlastingInterestInput.focus();
    });
  }
  const dyslexiaToggle = document.getElementById('dyslexiaToggle');
  const neuroToggle = document.getElementById('neuroToggle');
  const readingToggle = document.getElementById("readingModeToggle");

  try {
    if (!localStorage.getItem("dt-reading-mode")) {
      localStorage.setItem("dt-reading-mode", "auto");
    }
  } catch {}

  // =============================
  // READING MODE TOGGLE
  // =============================
  if (readingToggle) {
    // Load saved state
    readingToggle.checked = getReadingMode() === "tap";

    // Save on change
    readingToggle.addEventListener("change", () => {
      setReadingMode(readingToggle.checked ? "tap" : "auto");
    });
  }

  // Load saved state
  applyAccessibilityState();
  // Toggle handlers
  if (dyslexiaToggle) {
    dyslexiaToggle.addEventListener('change', () => {
      setAccessibilityMode("dyslexia", dyslexiaToggle.checked);
    });
  }
  if (neuroToggle) {
    neuroToggle.addEventListener('change', () => {
      setAccessibilityMode("neuro", neuroToggle.checked);
    });
  }
});
// =============================================================================
// Custom Story — Magical Adventures & Help Stories UI Logic
// =============================================================================
document.addEventListener('DOMContentLoaded', () => {
  // Magical Adventure example cards
  document.querySelectorAll('.adventure-card').forEach(btn => {
    btn.addEventListener('click', e => {
      const idea = btn.getAttribute('data-prompt') || btn.textContent;
      submitCustomStoryIdea(idea, 'adventure');
    });
  });
  // Magical Adventure open input
  const advInput = document.getElementById('customAdventureInput');
  const advGo = document.getElementById('customAdventureGo');
  if (advInput && advGo) {
    advGo.addEventListener('click', () => {
      const idea = advInput.value.trim();
      if (idea) submitCustomStoryIdea(idea, 'adventure');
    });
    advInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const idea = advInput.value.trim();
        if (idea) submitCustomStoryIdea(idea, 'adventure');
      }
    });
  }
  // Magical Help situation cards
  document.querySelectorAll('.help-card').forEach(btn => {
    if (btn.classList.contains('help-card-other')) return;
    btn.addEventListener('click', e => {
      const situation = btn.getAttribute('data-situation') || btn.textContent;
      submitCustomStoryIdea(situation, 'help');
    });
  });
  // Magical Help open input
  const helpInput = document.getElementById('customHelpInput');
  const helpGo = document.getElementById('customHelpGo');
  if (helpInput && helpGo) {
    helpGo.addEventListener('click', () => {
      const situation = helpInput.value.trim();
      if (situation) submitCustomStoryIdea(situation, 'help');
    });
    helpInput.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        const situation = helpInput.value.trim();
        if (situation) submitCustomStoryIdea(situation, 'help');
      }
    });
  }
});

/**
 * Submits a custom story idea or situation for instant generation.
 * @param {string} idea - The idea or situation text.
 * @param {string} type - 'adventure' or 'help'.
 */
function submitCustomStoryIdea(idea, type) {
  if (!idea) return;
  // For help stories, flag as therapeutic mode
  if (type === 'help') {
    window.handleGenerate && handleGenerate({ mode: 'therapeutic', situation: idea });
  } else {
    // Adventure: treat as custom idea
    window.handleGenerate && handleGenerate({ mode: 'custom', idea });
  }
}

window.toggleFeelings = function () {
  const section = document.getElementById("feelingsSection");
  if (!section) return;
  section.classList.toggle("hidden");
};

// Big Feelings removed from UI — kept internally for feelings chips / startFeeling()
// titleKey/subKey reference i18n keys so cards re-render in the active language
const STORY_TYPES = [
  { type: "sleepy",       icon: "🌙", titleKey: "home_card_quick_title", subKey: "home_card_quick_sub" },
  { type: "adventure",    icon: "🏰", titleKey: "home_card_adventure_title", subKey: "home_card_adventure_sub" },
  { type: "hero",         icon: "💫", titleKey: "home_card_sleepy_title", subKey: "home_card_sleepy_sub" },
  { type: "family-magic", icon: "👨‍👩‍👧‍👦", titleKey: "home_card_family_title", subKey: "home_card_family_sub", badgeKey: "home_card_new" },
];

function renderStoryCards() {
  const container = document.getElementById("quickGrid");
  if (!container) return;

  container.replaceChildren();

  STORY_TYPES.forEach((card) => {
    const btn = document.createElement("button");
    btn.className = "story-mode-card";
    btn.type = "button";

    const iconEl = document.createElement("div");
    iconEl.className = "story-mode-icon";
    iconEl.textContent = card.icon;

    const contentEl = document.createElement("div");
    contentEl.className = "story-mode-content";

    const headerEl = document.createElement("div");
    headerEl.className = "story-mode-header";

    const titleEl = document.createElement("h3");
    titleEl.dataset.i18n = card.titleKey;
    titleEl.textContent = t(card.titleKey);
    headerEl.appendChild(titleEl);

    if (card.badgeKey) {
      const badgeEl = document.createElement("span");
      badgeEl.className = "mode-badge";
      badgeEl.dataset.i18n = card.badgeKey;
      badgeEl.textContent = t(card.badgeKey);
      headerEl.appendChild(badgeEl);
    }

    const subEl = document.createElement("p");
    subEl.dataset.i18n = card.subKey;
    subEl.textContent = t(card.subKey);

    contentEl.appendChild(headerEl);
    contentEl.appendChild(subEl);

    btn.appendChild(iconEl);
    btn.appendChild(contentEl);

    btn.addEventListener("click", () => selectStoryType(card.type));
    container.appendChild(btn);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyUILanguage();
  renderStoryCards();
});

window.selectStoryType = function (type) {
  if (type === "hero") {
    window.startHeroStory();
    return;
  }
  if (type === "sleepy") {
    window.startSleepyStory();
    return;
  }
  if (type === "adventure") {
    window.startAdventureStory();
    return;
  }
  if (type === "family-magic") {
    window.startFamilyMagicStory();
    return;
  }
  if (type === "feelings") {
    toggleFeelings();
  }
};

window.startCustomStory = function () {
  const idea = document.getElementById("storyInput")?.value?.trim();

  if (!idea) {
    showToast(t("home_story_idea_required"), "info");
    return;
  }

  handleGenerate({
    mode: "custom",
    idea
  });
};

window.startHeroStory = function () {
  handleGenerate({
    mode: "hero"
  });
};

window.skipChildProfile = function () {
  createRandomChild();
  navigateTo("home");
  showToast(t("home_random_hero_ready"), "success");
};

window.startSleepyStory = function () {
  handleGenerate({
    mode: "sleepy"
  });
};

window.startAdventureStory = function () {
  handleGenerate({
    mode: "long-surprise"
  });
};

window.startFamilyMagicStory = function () {
  const child = getSelectedChild();
  if (!child || !child.name || child.name === t("child_fallback_name")) {
    showToast(t("alert_add_child"), "error");
    return;
  }

  if (child.familyMagic?.enabled) {
    // Already onboarded — go straight to story generation
    handleGenerate({ mode: "family-magic" });
  } else {
    showFamilyMagicOnboarding();
  }
};

function showFamilyMagicOnboarding() {
  const modal = $("familyMagicModal");
  if (!modal) return;

  // Reopen the saved family setup when it exists. The selected child is always the hero.
  const child = getSelectedChild();
  const saved = child?.familyMagic?.enabled ? child.familyMagic : {};
  const hero = child?.name && child.name !== t("child_fallback_name")
    ? [{ kind: "child", childId: child.id || child.name, childName: child.name, relationship: "child", name: child.name }]
    : [];
  const savedChildren = (saved.childParticipants || [])
    .map((name) => state.cachedChildren.find((c) => c.name === name))
    .filter((profile) => profile && profile.id !== child?.id && profile.name !== child?.name)
    .slice(0, 3)
    .map((profile) => ({ kind: "child", childId: profile.id || profile.name, childName: profile.name, relationship: "child", name: formatName(profile.name) }));
  _fmMembers = [...hero, ...savedChildren, ...(saved.familyMembers || [])];
  const feelingEl = $("fmCozyFeeling");
  const placeEl = $("fmMagicalPlace");
  if (feelingEl) feelingEl.value = saved.favoriteCozyFeeling || "";
  if (placeEl) placeEl.value = saved.favoriteMagicalPlace || "";
  modal.querySelectorAll(".fm-comfort-item").forEach((btn) => { const selected = (saved.comfortItems || []).includes(btn.dataset.item); btn.classList.toggle("selected", selected); btn.setAttribute("aria-pressed", String(selected)); });

  renderFamilyChildList();
  modal.classList.remove("hidden");
  modal.setAttribute("aria-hidden", "false");
}

window.closeFamilyMagicModal = function () {
  const modal = $("familyMagicModal");
  if (modal) {
    modal.classList.add("hidden");
    modal.setAttribute("aria-hidden", "true");
  }
};

// Family member dynamic list state
let _fmMembers = [];

function familyMagicMembersReset() {
  const hero = getSelectedChild();
  _fmMembers = hero?.name && hero.name !== t("child_fallback_name")
    ? [{ kind: "child", childName: hero.name, relationship: "child", name: hero.name }]
    : [];
  renderFamilyMemberList();
}

window.addFamilyMember = function () {
  const relEl = $("fmRelationship");
  const nameEl = $("fmMemberName");
  const rel = (relEl?.value || "").trim();
  const name = (nameEl?.value || "").trim();

  if (!rel || !name) {
    showToast(t("family_relationship_name_required"), "info");
    return;
  }
  if (_fmMembers.length >= 8) {
    showToast(t("family_member_limit"), "info");
    return;
  }

  _fmMembers.push({ relationship: rel.slice(0, 30), name: name.slice(0, 30) });
  if (relEl) relEl.value = "";
  if (nameEl) nameEl.value = "";
  renderFamilyMemberList();
};

window.removeFamilyMember = function (index) {
  _fmMembers.splice(index, 1);
  renderFamilyMemberList();
};

function renderFamilyChildList() {
  const list = $("fmChildList");
  if (!list) return;
  list.replaceChildren();
  const selected = new Set(_fmMembers.filter((m) => m.kind === "child").map((m) => m.childId || m.childName));
  const hero = getSelectedChild();
  state.cachedChildren.slice(0, 4).forEach((child) => {
    if (!child?.name) return;
    const childId = child.id || child.name;
    const isHero = childId === (hero?.id || hero?.name);
    const label = document.createElement("label");
    label.className = "fm-child-option";
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = selected.has(childId) || isHero;
    if (isHero) cb.disabled = true;
    cb.addEventListener("change", () => {
      _fmMembers = _fmMembers.filter((m) => m.kind !== "child" || (m.childId || m.childName) !== childId);
      if (cb.checked) _fmMembers.push({ kind: "child", childId, childName: child.name, relationship: "child", name: child.name });
      renderFamilyMemberList();
    });
    label.setAttribute("aria-label", t(isHero ? "family_include_hero" : "family_include_child", { name: formatName(child.name) }));
    label.append(cb, document.createTextNode(" " + t(isHero ? "family_include_hero" : "family_include_child", { name: formatName(child.name) })));
    list.appendChild(label);
  });
}

function renderFamilyMemberList() {
  const list = $("fmMemberList");
  if (!list) return;
  list.replaceChildren();

  _fmMembers.forEach((m, i) => {
    const chip = document.createElement("div");
    chip.className = "fm-member-chip";
    const span = document.createElement("span");
    span.textContent = `${m.kind === "child" ? t("family_relationship_child") : m.relationship} — ${m.kind === "child" ? formatName(m.name) : m.name}`;
    const removeBtn = document.createElement("button");
    removeBtn.setAttribute("aria-label", t("remove"));
    removeBtn.textContent = "✕";
    removeBtn.addEventListener("click", () => removeFamilyMember(i));
    chip.appendChild(span);
    chip.appendChild(removeBtn);
    list.appendChild(chip);
  });
}

window.saveFamilyMagicSetup = async function () {
  if (!state.currentUser) return;

  const modal = $("familyMagicModal");
  const feelingEl = $("fmCozyFeeling");
  const placeEl = $("fmMagicalPlace");

  const comfortItems = [];
  modal?.querySelectorAll(".fm-comfort-item.selected").forEach((btn) => {
    comfortItems.push(btn.dataset.item);
  });

  const familyMagic = {
    enabled: true,
    familyMembers: _fmMembers.filter((m) => m.kind !== "child"),
    childParticipants: _fmMembers
      .filter((m) => m.kind === "child")
      .map((m) => state.cachedChildren.find((c) => (c.id || c.name) === (m.childId || m.childName))?.name || m.childName)
      .filter(Boolean)
      .slice(0, 4),
    comfortItems,
    favoriteCozyFeeling:  (feelingEl?.value || "").trim().slice(0, 100),
    favoriteMagicalPlace: (placeEl?.value || "").trim().slice(0, 100),
  };

  // Save to the current child's Firestore record
  const child = getSelectedChild();
  if (!child?.name) return;

  const updatedChildren = state.cachedChildren.map((c) =>
    (c.id || c.name) === (child.id || child.name) ? { ...c, familyMagic } : c
  );

  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, { children: updatedChildren });
    state.cachedChildren = updatedChildren;
    showToast(t("family_participants_saved"), "success");
    closeFamilyMagicModal();
    // Launch story immediately after saving
    handleGenerate({ mode: "family-magic" });
  } catch (err) {
    console.error("Family Magic save failed:", err.code || err.message);
    showToast(t("family_save_failed"), "info");
  }
};

window.toggleFmComfortItem = function (btn) {
  const selected = !btn.classList.contains("selected");
  btn.classList.toggle("selected", selected);
  btn.setAttribute("aria-pressed", String(selected));
};

window.startFeeling = function (situation) {
  handleGenerate({
    mode: "therapeutic",
    situation
  });
};

let _everlastingSetupWorld = "toyland";

window.openEverlastingSetup = function (world = "toyland") {
  _everlastingSetupWorld = world;
  const modal = document.getElementById("everlastingSetupModal");
  const child = getSelectedChild();
  const childLabel = document.getElementById("everlastingSetupChild");
  if (childLabel) childLabel.textContent = child?.name ? t("story_for", { name: formatName(child.name) }) : "";
  document.querySelectorAll(".everlasting-world-choice").forEach((button) => {
    button.classList.toggle("selected", button.dataset.world === _everlastingSetupWorld);
    button.setAttribute("aria-pressed", String(button.dataset.world === _everlastingSetupWorld));
  });
  if (modal) {
    modal.classList.remove("hidden");
    modal.setAttribute("aria-hidden", "false");
    const interestInput = document.getElementById("everlastingInterestInput");
    if (interestInput) interestInput.value = "";
    interestInput?.focus();
  }
};

window.closeEverlastingSetup = function () {
  const modal = document.getElementById("everlastingSetupModal");
  if (modal) { modal.classList.add("hidden"); modal.setAttribute("aria-hidden", "true"); }
};

window.startEverlastingStory = function ({ worldLabel = "", interest = "" } = {}) {
  const child = getSelectedChild();
  if (!child?.id || !child.name || child.name === t("child_fallback_name")) {
    showToast(t("alert_add_child"), "error");
    return;
  }
  if (!String(worldLabel || interest || "").trim()) {
    showToast(t("alert_add_idea"), "error");
    return;
  }
  const request = buildEndlessEverlastingRequest({
    child,
    rawThread: state.cachedEverlastingThreads?.[child.id],
    worldLabel,
    dreamInput: interest,
    formatNameFn: formatName,
  });
  handleGenerate(request);
};

window.confirmEverlastingSetup = function () {
  const interest = document.getElementById("everlastingInterestInput")?.value?.trim() || "";
  const selectedWorldLabel = Array.from(document.querySelectorAll(".everlasting-world-choice"))
    .find((button) => button.dataset.world === _everlastingSetupWorld)
    ?.textContent?.trim() || _everlastingSetupWorld;
  window.closeEverlastingSetup();
  window.startEverlastingStory({ worldLabel: selectedWorldLabel, interest });
};

window.startWorld = function (world) {
  window.openEverlastingSetup(world);
};

// Production-quality bedtime story generator
// =============================================================================

window.addEventListener("error", () => {
  hideLoading();
  setGeneratingState(false);
});
window.addEventListener("unhandledrejection", () => {
  hideLoading();
  setGeneratingState(false);
});

// =============================================================================
// API
// =============================================================================

// Native Android builds inject the Cloud Run URL through runtime-config.js.
// Empty is retained for local same-origin development only.
const API_BASE = String(window.API_BASE_URL || "").replace(/\/$/, "");
const IS_NATIVE_ANDROID = window.SaintAngelsNative?.isAndroid?.() === true;

configureProfileLocalization({
  getUser: () => state.currentUser,
  getLanguage: getCurrentLanguage,
  getHeaders: buildAuthenticatedJsonHeaders,
  getChildren: () => state.cachedChildren,
  apiBase: API_BASE,
});

// =============================================================================
// App State — all mutable session state lives in the shared state object.
// Modules import { state } from './modules/app-state.js' and mutate properties.
// =============================================================================

const TRIAL_DAYS = 7;
const TRIAL_STORY_CAP = 7;

const DIALECT_BRITISH = "en-GB";
const DIALECT_AMERICAN = "en-US";
const LEGACY_DIALECT_BRITISH = "british";
const LEGACY_DIALECT_AMERICAN = "american";
const DIALECT_ALIASES = {
  [DIALECT_BRITISH.toLowerCase()]: DIALECT_BRITISH,
  [LEGACY_DIALECT_BRITISH]: DIALECT_BRITISH,
  [DIALECT_AMERICAN.toLowerCase()]: DIALECT_AMERICAN,
  [LEGACY_DIALECT_AMERICAN]: DIALECT_AMERICAN,
};
const DIALECT_PAIRS = [
  ["favourite", "favorite"],
  ["favourited", "favorited"],
  ["favour", "favor"],
  ["favouring", "favoring"],
  ["colour", "color"],
  ["colours", "colors"],
  ["honour", "honor"],
  ["honours", "honors"],
  ["neighbour", "neighbor"],
  ["neighbours", "neighbors"],
  ["centre", "center"],
  ["centres", "centers"],
  ["theatre", "theater"],
  ["theatres", "theaters"],
  ["travelling", "traveling"],
  ["travelled", "traveled"],
  ["traveller", "traveler"],
  ["travellers", "travelers"],
  ["realise", "realize"],
  ["realised", "realized"],
  ["realising", "realizing"],
  ["realises", "realizes"],
  ["recognise", "recognize"],
  ["recognised", "recognized"],
  ["recognising", "recognizing"],
  ["recognises", "recognizes"],
  ["organise", "organize"],
  ["organised", "organized"],
  ["organising", "organizing"],
  ["organises", "organizes"],
  ["apologise", "apologize"],
  ["apologised", "apologized"],
  ["apologising", "apologizing"],
  ["apologises", "apologizes"],
  ["prioritise", "prioritize"],
  ["prioritised", "prioritized"],
  ["prioritising", "prioritizing"],
  ["prioritises", "prioritizes"],
  ["cosy", "cozy"],
  ["cosier", "cozier"],
  ["cosiest", "coziest"],
  ["grey", "gray"],
  ["mum", "mom"],
  ["pyjama", "pajama"],
  ["pyjamas", "pajamas"],
];

// =============================================================================
// Utility
// =============================================================================

function $(id) {
  return document.getElementById(id);
}

async function buildAuthenticatedJsonHeaders({ requireAuth = false, requiredAppCheck = false, forceRefresh = false } = {}) {
  const headers = { "Content-Type": "application/json" };

  if (requireAuth) {
    if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
    try {
      await withStoryTokenTimeout(async () => {
        await authReady;
        if (typeof auth.authStateReady === "function") await auth.authStateReady();
      }, "STORY_AUTH_REQUIRED");
      const user = auth.currentUser;
      if (!user || user.uid !== state.currentUser?.uid) throw createStoryRequestError("STORY_AUTH_REQUIRED", "AUTH_MISSING");
      let idToken;
      try {
        idToken = await withStoryTokenTimeout(() => user.getIdToken(forceRefresh), "STORY_AUTH_TOKEN_FAILED");
      } catch (error) {
        if (forceRefresh || navigator.onLine === false) throw error;
        idToken = await withStoryTokenTimeout(() => user.getIdToken(true), "STORY_AUTH_TOKEN_FAILED");
      }
      if (typeof idToken !== "string" || !idToken.trim() || user !== auth.currentUser || user.uid !== state.currentUser?.uid) throw createStoryRequestError("STORY_AUTH_TOKEN_FAILED", "AUTH_TOKEN_FAILED");
      headers.Authorization = `Bearer ${idToken}`;
    } catch (error) {
      if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
      if (error?.code === "STORY_AUTH_REQUIRED" || error?.code === "STORY_AUTH_TOKEN_FAILED") throw error;
      throw createStoryRequestError("STORY_AUTH_TOKEN_FAILED", ["auth/id-token-expired", "auth/user-token-expired"].includes(error?.code)
        ? "AUTH_TOKEN_EXPIRED" : "AUTH_TOKEN_FAILED");
    }
  } else if (state.currentUser) {
    try {
      const idToken = await state.currentUser.getIdToken();
      if (idToken) headers.Authorization = `Bearer ${idToken}`;
    } catch (error) {
      console.error("Fetching auth token failed:", error.code || error.message);
    }
  }

  try {
    const acToken = requiredAppCheck
      ? await withStoryTokenTimeout(() => getAppCheckToken({ forceRefresh, required: true }), "STORY_APP_CHECK_TOKEN_FAILED")
      : await getAppCheckToken();
    if (requiredAppCheck && (typeof acToken !== "string" || !acToken.trim())) throw createStoryRequestError("STORY_APP_CHECK_REQUIRED", "APP_CHECK_MISSING");
    if (acToken) headers["X-Firebase-AppCheck"] = acToken;
  } catch (error) {
    if (requiredAppCheck) {
      if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
      throw createStoryRequestError(error?.code === "STORY_APP_CHECK_REQUIRED" ? error.code : "STORY_APP_CHECK_TOKEN_FAILED", error?.code === "STORY_APP_CHECK_REQUIRED" ? "APP_CHECK_MISSING" : "APP_CHECK_TOKEN_FAILED");
    }
  }

  if (requireAuth && (navigator.onLine === false || !auth.currentUser || auth.currentUser.uid !== state.currentUser?.uid)) {
    throw createStoryRequestError(navigator.onLine === false ? "STORY_OFFLINE" : "STORY_AUTH_REQUIRED", navigator.onLine === false ? "OFFLINE" : "AUTH_MISSING");
  }
  return headers;
}

function normalizeDialect(value) {
  const key = String(value || "").trim().toLowerCase();
  return DIALECT_ALIASES[key] || DIALECT_BRITISH;
}

function getCurrentDialect() {
  return normalizeDialect(state.cachedDialect);
}

function getDialectLabel(dialect = getCurrentDialect()) {
  return t(dialect === DIALECT_AMERICAN ? "dialect_american" : "dialect_british");
}

// =============================================================================
// Anonymous shared themes — broad keywords only, never child or family data.
// =============================================================================

async function getGlobalIdeaInspiration(ageGroup, language) {
  try {
    const q = query(
      collection(db, "globalKeywords"),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => String(d.data()?.keyword || "").trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 5);
  } catch {
    return [];
  }
}


let languageWriteQueue = Promise.resolve();

function saveLanguageToFirestore(langCode) {
  // Always persist locally first — instant, works offline, survives CSP issues
  try { localStorage.setItem(LS_LANG_KEY, langCode); } catch {}
  languageWriteQueue = languageWriteQueue.catch(() => {}).then(async () => {
    if (!state.currentUser) return;
    try {
      // Use shared db instance from firebase-init.js (never create new instance)
      await setDoc(doc(db, "users", state.currentUser.uid), { language: langCode }, { merge: true });
    } catch (err) {
      console.error("Failed to save language preference:", err);
    }
  });
  return languageWriteQueue;
}

async function loadUserProfile(snap) {
  if (!state.currentUser) return { isNewUser: false };
  try {
    // If snap is provided, use it; otherwise fetch it (fallback)
    const userSnap = snap || await getDoc(doc(db, "users", state.currentUser.uid));
    
    if (!userSnap.exists()) {
      // Brand new user — show language screen
      return { isNewUser: true };
    }
    const data = userSnap.data();
    const profileAccessibility = normalizeAccessibilityProfile(data.accessibility);
    Object.assign(accessibilityPreferences, profileAccessibility);
    try { writeAccessibilityPreferences(localStorage, accessibilityPreferences); } catch {}
    applyAccessibilityState();
    // language === null means signup created the doc but the user hasn't
    // chosen a language yet — treat as new user and show the language screen.
    if (data.language === null) {
      return { isNewUser: true };
    }
    if (data.language && SUPPORTED_LANGUAGES.includes(data.language)) {
      setCurrentLanguage(data.language);
      // Keep state.cachedDialect in sync for en-GB/en-US
      if (data.language === "en-US") state.cachedDialect = "en-US";
      else state.cachedDialect = "en-GB";
    } else {
      // Existing user with no language set — default silently
      setCurrentLanguage("en-GB");
      void saveLanguageToFirestore("en-GB");
    }
    return { isNewUser: false };
  } catch (err) {
    console.error("loadUserProfile failed:", err.code || err.message);
    showToast(t("profile_load_failed"), "info");
    return { isNewUser: false };
  }
}

function matchReplacementCase(source, replacement) {
  if (source.toUpperCase() === source) return replacement.toUpperCase();
  if (source[0] && source[0] === source[0].toUpperCase()) {
    return replacement.charAt(0).toUpperCase() + replacement.slice(1);
  }
  return replacement;
}


function applyDialectToText(text, dialect = getCurrentDialect()) {
  if (!text) return "";
  // Dialect substitution only applies to English variants
  if (!["en-GB", "en-US"].includes(dialect)) return String(text);

  const replacements = DIALECT_PAIRS
    .map(([british, american]) => dialect === DIALECT_AMERICAN ? [british, american] : [american, british])
    .sort((a, b) => b[0].length - a[0].length);

  return replacements.reduce((result, [from, to]) => {
    const pattern = new RegExp(`\\b${from}\\b`, "gi");
    return result.replace(pattern, (match) => matchReplacementCase(match, to));
  }, String(text));
}

function renderDialectControls() {
  const dialect = getCurrentDialect();
  const britishBtn = $("dialectBritishBtn");
  const americanBtn = $("dialectAmericanBtn");
  const status = $("dialectStatus");

  if (britishBtn) {
    const active = dialect === DIALECT_BRITISH;
    britishBtn.classList.toggle("active", active);
    britishBtn.classList.toggle("secondary", active);
    britishBtn.classList.toggle("ghost", !active);
    britishBtn.setAttribute("aria-pressed", String(active));
  }

  if (americanBtn) {
    const active = dialect === DIALECT_AMERICAN;
    americanBtn.classList.toggle("active", active);
    americanBtn.classList.toggle("secondary", active);
    americanBtn.classList.toggle("ghost", !active);
    americanBtn.setAttribute("aria-pressed", String(active));
  }

  if (status) {
    status.textContent = t("dialect_status", { dialect: t(dialect === DIALECT_AMERICAN ? "dialect_american" : "dialect_british") });
  }
}

async function saveStoryDialect(nextDialect) {
  const normalized = normalizeDialect(nextDialect);
  if (normalized === state.cachedDialect) {
    renderDialectControls();
    return;
  }

  const previousDialect = state.cachedDialect;
  state.cachedDialect = normalized;
  renderDialectControls();

  if (!state.currentUser) return;

  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    await updateDoc(userRef, {
      storyDialect: normalized,
      storyLocale: normalized,
    });
  } catch (error) {
    state.cachedDialect = previousDialect;
    renderDialectControls();
    console.error("Saving dialect preference failed:", error);
    showToast(t("alert_lang_save_fail"), "error");
  }
}



// =============================================================================
// Paid access state (no free trial)
// =============================================================================

function daysBetween(isoA, isoB) {
  const a = new Date(isoA).getTime();
  const b = new Date(isoB).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((b - a) / (1000 * 60 * 60 * 24));
}

/** Initialise the paid-access state on first login. */
async function ensureTrialInitialised() {
  state.cachedTrial = {
    startedAt: new Date().toISOString(),
    storiesUsed: 0,
    status: "paid",
  };
}

/** Returns the current paid-access state for the user. */
function getTrialStatus() {
  return { active: false, expired: false, paid: true, daysLeft: Infinity, storiesLeft: Infinity };
}

function updatePackVisibility() {
  const packBtn = document.getElementById("packBtn");
  if (!packBtn) return;
  const show = state.cachedIsPremium && state.cachedStoriesRemaining <= 5;
  packBtn.classList.toggle("hidden", !show);
}

function renderPremiumUI() {
  // Premium status UI removed — not displayed in the app
}

/** Update access UI from the current paid-access state. */
function renderTrialState() {
  renderPremiumUI();
  updatePackVisibility();

  const banner = $("trialBanner");
  const paywall = $("paywallCard");
  if (!banner || !paywall) return;

  const status = getTrialStatus();

  // Paid users: no banner, no paywall
  if (status.paid) {
    banner.classList.add("hidden");
    paywall.classList.add("hidden");
    lockLongHeroOption(false);
    return;
  }

  // Expired: hide banner, show paywall, lock long hero
  if (status.expired) {
    banner.classList.add("hidden");
    paywall.classList.remove("hidden");
    lockLongHeroOption(true);
    return;
  }

  // Unpaid access: show the paywall and lock the long hero
  paywall.classList.add("hidden");
  lockLongHeroOption(true);
  const warn = status.daysLeft <= 2 || status.storiesLeft <= 2;
  banner.classList.toggle("warning", warn);
  banner.textContent = t("access_subscribe_banner");
  banner.classList.remove("hidden");
}

/** Disable or enable the "Long" option in the Hero length dropdown. */
function lockLongHeroOption(locked) {
  const select = $("heroLength");
  if (!select) return;
  const longOpt = select.querySelector('option[value="long"]');
  if (!longOpt) return;
  if (locked) {
    longOpt.disabled = true;
    longOpt.classList.add("option-locked");
    longOpt.dataset.i18n = "access_long_locked";
    longOpt.textContent = t("access_long_locked");
    // If currently selected, fall back to medium
    if (select.value === "long") select.value = "medium";
  } else {
    longOpt.disabled = false;
    longOpt.classList.remove("option-locked");
    longOpt.dataset.i18n = "access_long";
    longOpt.textContent = t("access_long");
  }
}

function isReadingModeOpen() {
  const readingMode = $("readingMode");
  return !!readingMode && !readingMode.classList.contains("hidden");
}

/** Decrement local teddy count after a successful generation and refresh from server. */
async function recordStoryUsed() {
  // Optimistic local decrement for instant UI feedback
  if (teddyCount !== null && teddyCount > 0) {
    teddyCount -= 1;
    updateTeddyCounterUI();
  }
  // Re-fetch authoritative count from server in background
  try {
    await fetchTeddyCount();
  } catch (_) {
    // Non-critical — UI already updated optimistically
  }
}

async function verifyNativePurchase(purchase) {
  if (!IS_NATIVE_ANDROID || !state.currentUser || !purchase?.purchaseToken || !purchase?.productId) return false;
  const products = { monthly_subscription_599: "subscription", starter_3_stories_099: "pack" };
  if (!Object.prototype.hasOwnProperty.call(products, purchase.productId)) throw new Error("GOOGLE_PLAY_PRODUCT_INVALID");
  if (window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED !== true) throw new Error("GOOGLE_PLAY_BILLING_DISABLED");
  if (purchase.packageName && purchase.packageName !== "com.saintangelsstories.app") throw new Error("GOOGLE_PLAY_PACKAGE_INVALID");
  const user = state.currentUser;
  const token = await user.getIdToken();
  const appCheckToken = await getAppCheckToken();
  if (!token || !appCheckToken) throw new Error("GOOGLE_PLAY_AUTH_REQUIRED");
  if (state.currentUser !== user) throw new Error("GOOGLE_PLAY_ACCOUNT_CHANGED");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  let response, data;
  try {
    response = await fetch(`${API_BASE}/api/google-play/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "X-Firebase-AppCheck": appCheckToken },
      signal: controller.signal,
      body: JSON.stringify({
        productId: purchase.productId,
        purchaseToken: purchase.purchaseToken,
        packageName: "com.saintangelsstories.app",
        purchaseType: products[purchase.productId],
      }),
    });
    data = await response.json();
  } finally { clearTimeout(timeout); }
  if (!response.ok) throw new Error(data?.error || "GOOGLE_PLAY_VERIFICATION_PENDING");
  if (state.currentUser !== user) throw new Error("GOOGLE_PLAY_ACCOUNT_CHANGED");
  const balances = ["monthlyRemaining", "bonusCredits", "starterCredits"];
  if (!data || !balances.some(key => data[key] !== undefined) || balances.some(key => data[key] !== undefined && (!Number.isFinite(Number(data[key])) || Number(data[key]) < 0))) {
    throw new Error("GOOGLE_PLAY_BALANCE_INVALID");
  }
  if (Number.isFinite(Number(data.monthlyRemaining))) monthlyStoriesRemaining = Number(data.monthlyRemaining);
  if (Number.isFinite(Number(data.bonusCredits))) bonusStoriesRemaining = Number(data.bonusCredits);
  teddyCount = Number(monthlyStoriesRemaining || 0) + Number(bonusStoriesRemaining || 0) + Number(data.starterCredits || 0);
  updateTeddyCounterUI();
  await window.SaintAngelsBilling.clearPendingPurchase?.({ purchaseToken: purchase.purchaseToken });
  return true;
}

async function flushPendingGooglePlayPurchases({ restore = false } = {}) {
  if (!IS_NATIVE_ANDROID || !state.currentUser || window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED !== true) return { verified: 0, pending: 0, disabled: true };
  const summary = { verified: 0, pending: 0, partial: false };
  try {
    const result = restore
      ? await window.SaintAngelsBilling.restorePurchases()
      : await window.SaintAngelsBilling.getPendingPurchases();
    const purchases = Array.isArray(result) ? result : (result?.purchases || []);
    summary.partial = result?.partial === true || (Array.isArray(result?.errors) && result.errors.length > 0);
    for (const purchase of purchases) {
      try {
        if (await verifyNativePurchase(purchase)) summary.verified += 1;
        else summary.pending += 1;
      } catch {
        summary.pending += 1;
        console.warn("[GooglePlay] pending verification deferred; purchase remains saved.");
      }
    }
    await fetchTeddyCount();
  } catch {
    summary.partial = true;
    console.warn("[GooglePlay] pending purchase scan failed; purchases remain saved.");
  }
  if (restore && (summary.pending || summary.partial)) showToast(t("purchase_restore_partial"), "info");
  return summary;
}

window.restoreGooglePlayPurchases = () => flushPendingGooglePlayPurchases({ restore: true });

async function handleSubscribe(type = "subscription") {
  const isSub = type === "subscription";
  const btn = isSub
    ? $("subscribeBtn")
    : ($("oneOffBtn") || $("authOneOffBtn"));
  const originalKey = btn?.dataset.i18n || (isSub ? "subscribe_home_btn" : "oneoff_home_btn");
  if (btn) { btn.disabled = true; btn.dataset.i18n = "purchase_loading"; btn.textContent = t("purchase_loading"); }

  let nativePurchaseReceived = false;
  try {
    if (typeof window.requireParentalGate !== "function" || !window.requireParentalGate("make a purchase")) return;
    if (!["subscription", "pack", "oneoff"].includes(type)) throw new Error("GOOGLE_PLAY_PRODUCT_TYPE_INVALID");
    if (IS_NATIVE_ANDROID && window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED !== true) {
      showToast(t("purchase_billing_unavailable"), "info");
      return;
    }
    const token = state.currentUser ? await state.currentUser.getIdToken() : null;

    if (IS_NATIVE_ANDROID) {
      const billing = window.SaintAngelsBilling;
      if (typeof billing?.purchase !== "function") {
        showToast(t("purchase_billing_unavailable"), "info");
        return;
      }
      if (!token) {
        showToast(t("purchase_login_required"), "info");
        return;
      }
      const user = state.currentUser;
      if (!user.uid || !window.crypto?.subtle) throw new Error("GOOGLE_PLAY_ACCOUNT_BINDING_UNAVAILABLE");
      const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(user.uid));
      const obfuscatedAccountId = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
      if (state.currentUser !== user) throw new Error("GOOGLE_PLAY_ACCOUNT_CHANGED");
      const nativePurchaseType = type === "pack" || type === "oneoff" ? "topup" : "subscription";
      const purchase = await billing.purchase({ type: nativePurchaseType, obfuscatedAccountId });
      nativePurchaseReceived = !!purchase?.purchaseToken;
      if (!await verifyNativePurchase(purchase)) throw new Error("GOOGLE_PLAY_VERIFICATION_PENDING");
      trackEvent("google_play_purchase_verified", { type });
      showToast(t("purchase_verified"), "success");
      return;
    }

    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;

    const res = await fetch(`${API_BASE}/api/checkout`, {
      method: "POST",
      headers,
      body: JSON.stringify({ type }),
    });
    const data = await res.json();

    if (res.status === 401 && type !== "oneoff") {
      showToast(t("purchase_oneoff_login_required"), "info");
      return;
    }

    if (data.url) {
      trackEvent("checkout_started", { type });
      window.location.href = data.url;
    } else if (data.disabled) {
      showPaymentComingSoon();
    } else {
      throw new Error(data.error || "No checkout URL returned");
    }
  } catch (err) {
    console.warn("[GooglePlay] checkout did not complete verification.");
    if (IS_NATIVE_ANDROID) showToast(t(nativePurchaseReceived ? "purchase_verification_pending" : "purchase_not_completed"), "info");
    else showPaymentComingSoon();
  } finally {
    if (btn) { btn.disabled = false; btn.dataset.i18n = originalKey; btn.textContent = t(originalKey); }
  }
}

function getGuestCheckoutSessionFromUrl() {
  const params = new URLSearchParams(window.location.search || "");
  const paid = params.get("paid");
  const cs = params.get("cs");
  if (paid === "oneoff" && cs) return cs;
  return null;
}

function showSoftPremiumUpsell(childName, starter = null) {
  const existing = document.getElementById("softUpsellCard");
  if (existing) existing.remove();

  const card = document.createElement("div");
  card.id = "softUpsellCard";
  card.className = "guest-soft-upsell";
  card.innerHTML = `
    <div class="guest-soft-upsell-glow" aria-hidden="true"></div>
    <div class="guest-soft-upsell-stars" aria-hidden="true">★ ✦ ★</div>
    <div class="guest-soft-upsell-content">
      <div class="guest-soft-upsell-text">
        <p class="guest-soft-upsell-title" data-i18n="upsell_taste_title">${t("upsell_taste_title")}</p>
        <p class="guest-soft-upsell-subtitle"></p>
      </div>
      <div class="guest-soft-upsell-actions">
        ${starter?.remaining > 0 ? `<button id="starterNextBtn" class="btn primary" data-i18n="continue_sequel_btn">${t("continue_sequel_btn")}</button>` : ""}
        <button id="softUpsellClose" class="btn secondary" data-i18n="upsell_later">${t("upsell_later")}</button>
        <button id="softUpsellBuy" class="btn primary" data-i18n="purchase_monthly_price">${t("purchase_monthly_price")}</button>
      </div>
    </div>
  `;
  upsellChildNames.set(card, childName);
  card.querySelector(".guest-soft-upsell-subtitle").textContent = t("upsell_taste_copy", { name: childName || t("your_child") });
  document.body.appendChild(card);
  card.querySelector("#starterNextBtn")?.addEventListener("click", () => {
    card.remove();
    openGuestOneoffPrompt(starter.sessionId);
  });
  card.querySelector("#softUpsellClose")?.addEventListener("click", () => card.remove());
  card.querySelector("#softUpsellBuy")?.addEventListener("click", () => {
    card.remove();
    handleSubscribe("subscription");
  });
}

function openGuestOneoffPrompt(sessionId) {
  if (!sessionId) return;
  const existing = document.getElementById("guestOneoffModal");
  if (existing) existing.remove();

  const modal = document.createElement("div");
  modal.id = "guestOneoffModal";
  modal.className = "guest-oneoff-modal";
  modal.innerHTML = `
    <div class="guest-oneoff-panel">
      <div class="guest-oneoff-panel-stars" aria-hidden="true">★ ✦ ★</div>
      <h3 class="guest-oneoff-title">${t("guest_payment_confirmed")}</h3>
      <p class="guest-oneoff-subtitle">${t("guest_story_for")}</p>

      <label class="guest-oneoff-label" for="guestChildName">${t("guest_name_label")}</label>
      <input id="guestChildName" class="guest-oneoff-input" type="text" maxlength="50" placeholder="${t("name_example")}" />

      <label class="guest-oneoff-label" for="guestChildGender">${t("guest_gender_label")}</label>
      <select id="guestChildGender" class="guest-oneoff-input">
        <option value="girl">${t("gender_girl")}</option>
        <option value="boy">${t("gender_boy")}</option>
        <option value="neutral">${t("guest_gender_other")}</option>
      </select>

      <div class="guest-oneoff-actions">
        <button id="guestOneoffLater" class="btn secondary">${t("guest_later")}</button>
        <button id="guestOneoffGenerate" class="btn primary">${t("guest_create")}</button>
      </div>
      <p id="guestOneoffStatus" class="guest-oneoff-status" aria-live="polite"></p>
    </div>
  `;

  document.body.appendChild(modal);

  modal.querySelector("#guestOneoffLater")?.addEventListener("click", () => modal.remove());
  modal.querySelector("#guestOneoffGenerate")?.addEventListener("click", async () => {
    const name = (modal.querySelector("#guestChildName")?.value || "").trim();
    const gender = modal.querySelector("#guestChildGender")?.value || "neutral";
    const requestToken = { ...storyLocaleGuard.capture(), displayRevision: storyDisplayRevision };
    const genBtn = modal.querySelector("#guestOneoffGenerate");
    const laterBtn = modal.querySelector("#guestOneoffLater");
    const panel = modal.querySelector(".guest-oneoff-panel");
    const statusEl = modal.querySelector("#guestOneoffStatus");
    const phases = [
      t("loading_phase_1"),
      t("loading_phase_2"),
      t("loading_phase_3"),
    ];
    let phaseIndex = 0;
    let phaseTimer = null;
    if (!name) {
      showToast(t("guest_name_required"), "info");
      return;
    }

    try {
      // Show loading state inside the modal so user sees feedback immediately
      if (genBtn) { genBtn.disabled = true; genBtn.textContent = t("guest_writing"); }
      if (laterBtn) laterBtn.disabled = true;
      if (panel) panel.style.opacity = "0.8";
      if (statusEl) {
        statusEl.textContent = phases[0];
        statusEl.classList.add("active");
      }
      phaseTimer = setInterval(() => {
        phaseIndex = (phaseIndex + 1) % phases.length;
        if (statusEl) statusEl.textContent = phases[phaseIndex];
      }, 2600);

      const payload = {
        checkoutSessionId: sessionId,
        name,
        gender,
        language: requestToken.language,
        dialect: requestToken.language,
      };

      const _guestAcToken = await getAppCheckToken().catch(() => null);
      const _guestHeaders = { "Content-Type": "application/json" };
      if (_guestAcToken) _guestHeaders["X-Firebase-AppCheck"] = _guestAcToken;

      let res;
      let lastErr;
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          res = await fetchWithTimeout(
            `${API_BASE}/api/guest/generate-oneoff`,
            {
              method: "POST",
              headers: _guestHeaders,
              body: JSON.stringify(payload),
            },
            150000
          );
          break;
        } catch (err) {
          lastErr = err;
          const msg = String(err?.message || "");
          const isTransient = msg.includes("timed out") || msg.includes("Failed to fetch") || msg.includes("NetworkError");
          if (!isTransient || attempt === 2) throw err;
        }
      }
      if (!res) throw lastErr || new Error(t("story_guest_error"));

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error || "Could not generate your one-off story.");
      }

      const starterRemaining = Number(data.starterStoriesRemaining ?? 0);
      if (starterRemaining <= 0) {
        localStorage.removeItem("dt-guest-oneoff-cs");
        state.guestOneoffSessionId = null;
      } else {
        localStorage.setItem("dt-guest-oneoff-cs", sessionId);
        state.guestOneoffSessionId = sessionId;
      }
      modal.remove();

      const prepared = await prepareGeneratedStory(data, { ...requestToken, childName: name });
      if (!prepared) return;
      displayStory(prepared.title, prepared.text, { childName: name, mode: "random", language: prepared.language, sourceEntry: prepared.sourceEntry, usedSeed: data.usedSeed });
      enterReadingMode();
      showSoftPremiumUpsell(name, starterRemaining > 0 ? { sessionId, remaining: starterRemaining } : null);
    } catch (error) {
      const msg = String(error?.message || "");
      const paymentError = /payment|checkout|purchase validation/i.test(msg);
      if (paymentError) {
        showToast(t("story_guest_payment_error"), "error");
      } else {
        showToast(t("story_guest_error"), "error");
      }
    } finally {
      if (phaseTimer) clearInterval(phaseTimer);
      // If generation fails and modal is still open, restore controls.
      if (modal.isConnected) {
        if (genBtn) { genBtn.disabled = false; genBtn.textContent = t("guest_create"); }
        if (laterBtn) laterBtn.disabled = false;
        if (panel) panel.style.opacity = "1";
        if (statusEl) {
          statusEl.classList.remove("active");
          statusEl.textContent = "";
        }
      }
      hideLoading();
    }
  });
}

function showPaymentComingSoon() {
  const el = document.createElement("div");
  el.className = "card coming-soon-toast";
  el.style.cssText = "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);z-index:9999;padding:14px 24px;text-align:center;";
  el.dataset.i18n = "purchase_coming_soon";
  el.textContent = t("purchase_coming_soon");
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function showUpsell(childName) {
  document.querySelector(".upsell-card")?.remove();

  const el = document.createElement("div");
  el.className = "upsell-card";
  el.innerHTML = `
    <div class="upsell-overlay" aria-hidden="true"></div>
    <div class="upsell-panel card">
      <div class="upsell-stars" aria-hidden="true">★ ✦ ★</div>
      <h2 class="upsell-title"></h2>
      <p class="upsell-copy" data-i18n="upsell_copy">${t("upsell_copy")}</p>
      <p class="upsell-meta" data-i18n="upsell_meta">${t("upsell_meta")}</p>
      <div class="upsell-actions">
        <button class="btn primary btn-lg" id="upsellOneOffBtn" data-i18n="upsell_oneoff">${t("upsell_oneoff")}</button>
        <button class="btn secondary btn-lg" id="upsellSubBtn" data-i18n="upsell_subscription">${t("upsell_subscription")}</button>
      </div>
      <button class="btn ghost" id="upsellDismissBtn" data-i18n="upsell_later">${t("upsell_later")}</button>
    </div>
  `;

  upsellChildNames.set(el, childName);
  el.querySelector(".upsell-title").textContent = t("upsell_title", { name: childName || t("your_little_one") });
  document.body.appendChild(el);
  el.querySelector("#upsellOneOffBtn").addEventListener("click", () => { el.remove(); handleSubscribe("oneoff"); });
  el.querySelector("#upsellSubBtn").addEventListener("click", () => { el.remove(); handleSubscribe("subscription"); });
  el.querySelector("#upsellDismissBtn").addEventListener("click", () => el.remove());
}


// =============================================================================
// Story Formatting
// =============================================================================

function formatStory(text) {
  if (!text) return "";
  const blocks = String(text)
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .split(/\n\s*\n+/)
    .map((block) => block.trim())
    .filter(Boolean);
  const paragraphs = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter(Boolean);
    let prose = [];
    const flush = () => { if (prose.length) paragraphs.push(prose.join(" ")); prose = []; };
    for (const line of lines) {
      const dialogue = /^(?:[\"“‘'—-]|[^:]{1,40}:\s*[\"“‘'])/.test(line);
      if (dialogue) { flush(); paragraphs.push(line); } else prose.push(line);
    }
    flush();
  }
  return paragraphs
    .map((p) => p.replace(/\s+([,.;!?])/g, "$1").replace(/\s{2,}/g, " ").trim())
    .filter(Boolean)
    .join("\n\n");
}

// =============================================================================
// Reading Mode
// =============================================================================

// =============================================================================
// Story Sharing — warm, sentimental export via Web Share API or clipboard
// =============================================================================

async function shareStory() {
  const title = state.currentStoryTitle || t("your_story");
  const text = state.currentStoryText || "";
  const childName = state.currentStoryChildName;

  const approved = state.cachedLibrary.some(
    (entry) => entry.id === state.currentStorySourceEntryId || (entry.childName === childName && entry.text === text)
  );
  if (!approved) {
    showToast(t("story_share_review_first"), "info");
    return;
  }

  if (!text) {
    showToast(t("story_share_empty"), "info");
    return;
  }

  // Sentimental intro line, not a promotional tagline
  const intro = childName
    ? t("story_share_intro_child", { name: childName })
    : t("story_share_intro");

  const fullText = `${intro}\n"${title}"\n\n${text}`;

  // Native Web Share API (Android share sheet, iOS sheet, etc.)
  if (navigator.share) {
    try {
      await navigator.share({
        title: `"${title}" — Saint Angels Stories`,
        text: fullText.slice(0, 3000), // keep within share sheet limits
      });
      trackEvent("story_shared", { method: "native", childName });
      return;
    } catch (err) {
      if (err.name === "AbortError") return; // user cancelled — not an error
      // Fall through to clipboard
    }
  }

  // Clipboard fallback
  try {
    await navigator.clipboard.writeText(fullText);
    showToast(t("story_share_copied"), "success");
    trackEvent("story_shared", { method: "clipboard", childName });
  } catch {
    showToast(t("story_share_copy_hint"), "info");
  }
}

function enterReadingMode() {
  const readingMode = $("readingMode");
  const readingTitle = $("readingTitle");
  const readingText = $("readingText");
  const saveBtn = $("saveProgressBtn");
  const child = getSelectedChild();
  if (!readingMode || !readingTitle || !readingText) return;

  if (readingMode.classList.contains("hidden")) {
    state.readerReturnPage = state.currentPage && state.currentPage !== "story" ? state.currentPage : (state.readerReturnPage || "home");
  }
  // The reader is a full-screen presentation, not a second page layered over
  // the current page. Hide every app page while it is open so the home screen
  // (or a wizard/library page) can never show through behind the story.
  for (const id of [...ALL_PAGES, "pageWelcome", "pageHero"]) {
    const page = $(id);
    if (page) page.classList.add("hidden");
  }
  state.currentPage = "story";
  $("bottomNav")?.classList.add("hidden");

  readingTitle.textContent = state.currentStoryTitle || t("your_story");
  renderStoryWithReveal(formatStory(state.currentStoryText), getReadingMode());

  // Continuation is a subscription-only feature — hide the button for guests and oneoff users
  if (saveBtn) {
    const isQuick = state.currentStoryMode === "quick";
    const isOneoff = state.currentStoryIsOneoff === true;
    saveBtn.classList.toggle("hidden", isQuick || !state.cachedIsPremium || isOneoff);
  }

  // Share button — shown for any AI-generated story (not Quick Story placeholder)
  const shareBtn = $("shareStoryBtn");
  if (shareBtn) {
    shareBtn.classList.toggle("hidden", !state.currentStoryText || state.currentStoryMode === "quick");
  }

  const saveLibraryBtn = $("saveToLibraryBtn");
  if (saveLibraryBtn) {
    const originalText = state.currentStoryOriginal?.text || state.currentStoryText;
    const saved = state.cachedLibrary.some((entry) => entry.id === state.currentStorySourceEntryId || (entry.childName === state.currentStoryChildName && entry.text === originalText));
    saveLibraryBtn.classList.toggle("hidden", !state.currentStoryText || !state.currentStoryChildName);
    saveLibraryBtn.textContent = saved ? `✓ ${t("library_saved")}` : t("story_save_to_library");
    saveLibraryBtn.disabled = saved;
  }

  // Restore saved preferences (dark mode + dyslexia font) before showing
  if (localStorage.getItem("readingDark") === "1") {
    readingMode.classList.add("dark");
  }
  applyAccessibilityState();

  readingMode.classList.remove("hidden");
  document.body.style.overflow = "hidden"; // Prevent background scroll
  window.SaintAngelsNative?.keepAwake?.();
  trackEvent("story_read", { childName: child?.name, mode: state.currentStoryMode });

  // Restore saved scroll position
  const saved = localStorage.getItem("readingScroll");
  if (saved && !isNaN(saved)) {
    readingMode.scrollTop = parseInt(saved, 10);
  }

  // Record streak for the selected child (the "listened" moment)
  if (child?.name && child.name !== t("child_fallback_name")) {
    recordStreakForChild(child.name);
  }
}

function exitReadingMode() {
  const readingMode = $("readingMode");
  if (!readingMode) return;

  // Persist scroll position
  localStorage.setItem("readingScroll", readingMode.scrollTop || 0);
  readingMode.classList.add("hidden");
  document.body.style.overflow = ""; // Restore scroll
  const returnPage = state.readerReturnPage || "home";
  state.readerReturnPage = null;
  // navigateTo() is the single owner of restoring the underlying app page.
  // Do not reveal pages here first, otherwise a back transition can briefly
  // render two pages on slower Android WebViews.
  navigateTo(returnPage);
  window.SaintAngelsNative?.allowSleep?.();
}

function setupReadingModeEvents() {
  const backBtn = $("backFromReading");
  const toggleBtn = $("toggleReadingMode");
  const dyslexiaBtn = $("toggleDyslexiaFont");
  const readTogetherBtn = $("toggleReadTogether");
  const saveProgressBtn = $("saveProgressBtn");
  const readingMode = $("readingMode");
  if (!readingMode) return;

  if (backBtn) {
    backBtn.addEventListener("click", () => exitReadingMode());
  }

  if (toggleBtn) {
    toggleBtn.addEventListener("click", () => {
      readingMode.classList.toggle("dark");
      localStorage.setItem("readingDark", readingMode.classList.contains("dark") ? "1" : "0");
    });
  }

  if (dyslexiaBtn) {
    dyslexiaBtn.addEventListener("click", () => {
      setAccessibilityMode("dyslexia", !isDyslexiaModeEnabled());
    });
  }

  if (readTogetherBtn) {
    if (localStorage.getItem("readingTogether") === "1") {
      readingMode.classList.add("read-together");
      readTogetherBtn.classList.add("active");
    }
    readTogetherBtn.addEventListener("click", () => {
      readingMode.classList.toggle("read-together");
      const on = readingMode.classList.contains("read-together");
      localStorage.setItem("readingTogether", on ? "1" : "0");
      readTogetherBtn.classList.toggle("active", on);
    });
  }

  if (saveProgressBtn) {
    saveProgressBtn.addEventListener("click", async () => {
      // Continuation is a premium (subscription) feature only
      if (!state.cachedIsPremium) {
        showSoftPremiumUpsell(state.currentStoryChildName);
        return;
      }

      localStorage.setItem("readingScroll", readingMode.scrollTop || 0);

      const text = state.currentStoryText || "";
      const words = text.trim().split(/\s+/).filter(Boolean);
      // Compact ~150-word narrative summary — enough context for a rich sequel
      const summaryWords = Math.min(180, Math.floor(words.length / 3));
      const summary = words.slice(0, summaryWords).join(" ") + (summaryWords < words.length ? "…" : "");

      const child = getSelectedChild();
      // Pull the full profile (raw cache has pet, bestFriend, favToy etc.)
      const rawChild = state.cachedChildren[state.selectedChildIndex] || {};

      // Build the richest possible character list from everything we know
      const characters = [rawChild.pet, rawChild.bestFriend, rawChild.favToy]
        .filter(Boolean)
        .map(s => String(s).trim().slice(0, 40));

      // Derive emotional tone from mode so the sequel starts in the right register
      const TONE_BY_MODE = {
        sleepy: "calm and dreamy",
        hero: "adventurous and brave",
        feelings: "warm and reflective",
        today: "personal and real",
        "family-magic": "magical and family-centred",
        adventure: "exciting and wonder-filled",
        random: "magical and warm",
      };
      const emotionalTone = TONE_BY_MODE[state.currentStoryMode] || "magical and warm";

      const continuation = {
        childId: child.id || "",
        title: state.currentStoryTitle || "",
        summary,
        language: state.currentStoryLanguage,
        childName: state.currentStoryChildName || "",
        mode: state.currentStoryMode || "hero",
        ageBand: state.currentStoryAgeBand || "",
        savedAt: new Date().toISOString(),
        recurringCharacters: characters,
        emotionalTone,
        interests: Array.isArray(child.interests) ? child.interests.slice(0, 5) : [],
        seriesContinuityData: {
          age: child.age || rawChild.age || 5,
          gender: child.gender || rawChild.gender || "neutral",
          world: state.currentStoryMode || "hero",
        },
      };

      // Firestore-backed sync — survives reinstalls and device switches
      await saveContinuationToFirestore(continuation);

      saveProgressBtn.textContent = t("story_continuation_saved");
      saveProgressBtn.disabled = true;
      setTimeout(() => {
        saveProgressBtn.textContent = t("continue_tomorrow");
        saveProgressBtn.disabled = false;
      }, 3000);

      updateContinueSection();
    });
  }

  // Share button
  const shareStoryBtn = $("shareStoryBtn");
  if (shareStoryBtn) {
    shareStoryBtn.addEventListener("click", () => shareStory());
  }

  // Escape key closes reading mode
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !readingMode.classList.contains("hidden")) {
      exitReadingMode();
    }
  });
}

// =============================================================================
// Analytics — fire-and-forget event ping
// =============================================================================

// Generation may remain synchronous when durable Cloud Tasks routing is disabled.
// Leave a bounded transport margin beyond the server's 180-second deadline.
// Merges Content-Type into headers automatically; throws a clear error on timeout.
async function fetchWithTimeout(url, options = {}, timeoutMs = 195000) {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(options.headers || {}),
      },
    });
  } catch (err) {
    if (err.name === "AbortError") throw createStoryRequestError("STORY_TIMEOUT", "TIMEOUT");
    throw createStoryRequestError("STORY_NETWORK_ERROR", "NETWORK_ERROR");
  } finally {
    clearTimeout(id);
  }
}

// Poll /api/job/:jobId until the story is ready (max 5 min).
// First check fires after 800ms so a fast lean job is visible quickly,
// then every 1500ms — short enough to feel snappy, long enough to avoid
// thrashing Firestore reads.
async function pollJob(jobId, maxWaitMs = 5 * 60 * 1000, ownerUid = state.currentUser?.uid || null) {
  const start = Date.now();
  let delay = 800;
  while (Date.now() - start < maxWaitMs) {
    if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
    await new Promise((r) => setTimeout(r, delay));
    if (ownerUid !== (state.currentUser?.uid || null)) throw Object.assign(new Error("Story account changed"), { storyStale: true });
    delay = 1500;
    try {
      const headers = await buildAuthenticatedJsonHeaders({ requireAuth: true, requiredAppCheck: true });
      const res = await fetch(`${API_BASE}/api/job/${jobId}`, { headers });
      if (res.status === 401 || res.status === 403) {
        throw Object.assign(storyRequestErrorFromResponse(res.status, await res.json().catch(() => ({}))), { terminal: true });
      }
      const data = await res.json();
      if (data.status === "done") return data;
      if (["failed", "expired", "refundPending"].includes(data.status)) {
        const diagnosticCode = String(data.failureCode || data.failureDetails?.at?.(-1)?.code || "")
          .replace(/[^A-Z0-9_:-]/gi, "").slice(0, 48) || null;
        throw Object.assign(createStoryRequestError("STORY_REQUEST_FAILED", "REQUEST_FAILED"), {
          terminal: true,
          diagnosticCode,
        });
      }
      // status === "pending" — keep polling
    } catch (err) {
      if (err.storyStale || err.terminal || err.code?.startsWith("STORY_")) throw err;
      // Network blip — keep trying
    }
  }
  throw new Error("AI story generation unavailable");
}

// When the phone wakes and the app becomes visible again, resume polling
// any in-progress job rather than leaving the user on a blank loading screen.
// Guards against the main flow's pollJob() also resolving simultaneously: whoever
// removes "dt-pending-job" from localStorage first is the one that displays the
// story — JS is single-threaded so this check+remove is atomic across microtasks.
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible") return;
  const pendingJobId = localStorage.getItem("dt-pending-job");
  if (!pendingJobId || !generationInProgress) return;
  let pending;
  try { pending = JSON.parse(localStorage.getItem("dt-pending-job-context") || "null"); } catch {}
  if (!pending || pending.jobId !== pendingJobId || pending.uid !== (state.currentUser?.uid || null)) return;

  try {
    const data = await pollJob(pendingJobId, 5 * 60 * 1000, pending.uid);
    // If the main flow already handled this job while we were polling, bail.
    // localStorage ops are synchronous; this check is safe across concurrent microtasks.
    if (!localStorage.getItem("dt-pending-job")) return;
    localStorage.removeItem("dt-pending-job");
    if (data?.story) {
      const prepared = await prepareGeneratedStory(data, pending.token);
      if (!prepared) return;
      if (pending.request?.everlastingStory && pending.childId) {
        const child = state.cachedChildren.find(item => item.id === pending.childId) || pending.child;
        const next = updateEverlastingThreadFromResult({ previous: state.cachedEverlastingThreads[pending.childId], request: pending.request, result: data, child });
        await saveEverlastingThread(pending.childId, next, { authoritative: Boolean(data.everlastingThread) });
      }
      localStorage.removeItem("dt-active-story-idempotency");
      displayStory(prepared.title, prepared.text, { childName: pending.childName, mode: pending.mode, language: prepared.language, sourceEntry: prepared.sourceEntry, usedSeed: data.usedSeed, _keepOneoffFlag: true });
      enterReadingMode();
    }
  } catch (error) {
    if (error.terminal) {
      localStorage.removeItem("dt-pending-job");
      localStorage.removeItem("dt-active-story-idempotency");
    }
    showToast(t("story_server_retry"), "info", 7000);
  } finally {
    document.body.style.overflow = "";
    document.getElementById("story-loading")?.classList.add("hidden");
    generationInProgress = false;
    setGeneratingState(false);
  }
});

function trackEvent(event, data = {}) {
  try {
    (async () => {
      const headers = { "Content-Type": "application/json" };
      if (state.currentUser) {
        try {
          const tok = await state.currentUser.getIdToken();
          if (tok) headers["Authorization"] = `Bearer ${tok}`;
        } catch {}
      }
      fetch(`${API_BASE}/track`, {
        method: "POST",
        headers,
        body: JSON.stringify({ event, data, ts: Date.now() }),
      }).catch(() => {});
    })();
  } catch {}
}

// =============================================================================
// Return User Detection
// =============================================================================

function checkReturnUser() {
  try {
    const lastVisit = localStorage.getItem("dt-last-visit");
    const today = new Date().toDateString();
    if (!lastVisit) {
      trackEvent("first_open");
    } else if (lastVisit !== today) {
      trackEvent("returned_next_day");
      // Show a warm welcome-back toast after the home page settles
      setTimeout(() => {
        const child = getSelectedChild();
        const name = child?.name && child.name !== t("child_fallback_name") ? ` ${child.name}` : "";
        const toast = document.createElement("div");
        toast.style.cssText =
          "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);" +
          "background:rgba(30,20,60,0.97);color:#fff;border:1px solid rgba(255,208,96,0.4);" +
          "border-radius:20px;padding:12px 22px;font-size:14px;font-weight:600;" +
          "z-index:9999;white-space:nowrap;box-shadow:0 4px 20px rgba(0,0,0,0.45);" +
          "text-align:center;";
        toast.textContent = t("welcome_back", { name: name.trim() || t("your_child") });
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 5000);
      }, 1800);
    }
    localStorage.setItem("dt-last-visit", today);
  } catch {}
}

// =============================================================================
// Hot Story Cache (localStorage, 10-min TTL)
// Serves the 2nd+ surprise story INSTANTLY — zero loading time.
// After each generated story, a replacement is silently pre-generated
// so the next tap feels like magic.
// =============================================================================

const HOT_CACHE_TTL = 10 * 60 * 1000; // 10 minutes

function _hotKey(childName, length, language = getCurrentLanguage(), uid = state.currentUser?.uid || "") {
  return `dt-hot-v2-${JSON.stringify([uid, childName, length, language])}`;
}
function getHotCachedStory(childName, length, language = getCurrentLanguage()) {
  try {
    const parsed = JSON.parse(localStorage.getItem(_hotKey(childName, length, language)) || "null");
    if (!parsed || parsed.language !== language || parsed.uid !== state.currentUser?.uid || Date.now() - parsed.ts > HOT_CACHE_TTL) return null;
    return parsed;
  } catch { return null; }
}
function saveHotCachedStory(childName, length, title, text, language = getCurrentLanguage(), uid = state.currentUser?.uid) {
  if (!uid) return;
  try { localStorage.setItem(_hotKey(childName, length, language, uid), JSON.stringify({ title, text, language, uid, ts: Date.now() })); } catch {}
}
function clearHotCachedStory(childName, length, language = getCurrentLanguage()) {
  try { localStorage.removeItem(_hotKey(childName, length, language)); } catch {}
}
async function preloadHotStory() {
  // Do not spend a story credit for speculative background generations.
  // Explicit generation is the only source of new paid stories.
}

// =============================================================================
// =============================================================================
// Onboarding Wizard (new users: name → age/gender → interests → first story)
// =============================================================================

const _wizardData = { name: "", age: 5, gender: "", interests: [] };

function wizardNext(step) {
  if (step === 1) {
    const nameVal = ($("wizardName")?.value || "").trim();
    if (!nameVal) return;
    if (!isClientInputSafe(nameVal)) { showSafetyMessage(); return; }
    _wizardData.name = nameVal;
    const displays = document.querySelectorAll("#wizardNameDisplay, #wizardNameDisplay3");
    displays.forEach((el) => { el.textContent = nameVal; });
    refreshWizardLabels();
    $("wizardStep1")?.classList.add("hidden");
    $("wizardStep2")?.classList.remove("hidden");
    _wizardDots(2);
  } else if (step === 2) {
    const age = parseInt($("wizardAge")?.value || "5");
    if (!age || age < 1 || age > 18) return;
    _wizardData.age = age;
    $("wizardStep2")?.classList.add("hidden");
    $("wizardStep3")?.classList.remove("hidden");
    _wizardDots(3);
  }
}
window.wizardNext = wizardNext;

function wizardSelectGender(btn) {
  document.querySelectorAll(".wizard-gender-btn").forEach((b) => b.classList.remove("selected"));
  btn.classList.add("selected");
  _wizardData.gender = btn.dataset.gender || "";
  const btn2 = $("wizardNext2");
  const age = parseInt($("wizardAge")?.value || "0");
  if (btn2) btn2.disabled = !(age >= 1 && age <= 18);
}
window.wizardSelectGender = wizardSelectGender;

function wizardToggleChip(chip) {
  const interest = chip.dataset.interest;
  if (!interest) return;
  const idx = _wizardData.interests.indexOf(interest);
  if (idx === -1) {
    _wizardData.interests.push(interest);
    chip.classList.add("selected");
  } else {
    _wizardData.interests.splice(idx, 1);
    chip.classList.remove("selected");
  }
  chip.setAttribute("aria-pressed", String(chip.classList.contains("selected")));
  const btn3 = $("wizardNext3");
  if (btn3) btn3.disabled = _wizardData.interests.length === 0;
}
window.wizardToggleChip = wizardToggleChip;

function _wizardDots(active) {
  for (let i = 1; i <= 3; i++) {
    const dot = $(`wDot${i}`);
    if (!dot) continue;
    dot.classList.toggle("active", i === active);
    dot.classList.toggle("done", i < active);
    dot.setAttribute("aria-label", t("wizard_progress", { step: i, total: 3 }));
    if (i === active) dot.setAttribute("aria-current", "step");
    else dot.removeAttribute("aria-current");
  }
}

const WIZARD_INTERESTS = {
  dinosaurs: "🦖", space: "🌟", fairies: "✨", animals: "🐾",
  pirates: "⚓", dragons: "🐉", mermaids: "🧜", superheroes: "🦸",
  princesses: "👑", robots: "🤖", magic: "🏰", sport: "⚽",
};

function refreshWizardLabels() {
  // The static bootstrap owns translated slot headings; update only their name
  // nodes so reordering translations never destroy IDs or alter family names.
  document.querySelectorAll("#wizardNameDisplay, #wizardNameDisplay3").forEach((span) => {
    span.textContent = _wizardData.name || "";
  });
  // Older markup did not have slots. Render its variable headings safely.
  document.querySelectorAll('#pageWizard [data-i18n="wizard_age_title"], #pageWizard [data-i18n="wizard_love_title"]').forEach((heading) => {
    heading.textContent = t(heading.dataset.i18n, { name: _wizardData.name || t("your_child") });
  });
  document.querySelectorAll("#wizardChips [data-interest]").forEach((chip) => {
    const interest = chip.dataset.interest;
    if (!Object.prototype.hasOwnProperty.call(WIZARD_INTERESTS, interest)) return;
    // Keep canonical data-interest and existing selection intact.
    chip.dataset.i18n = `interest_${interest}`;
    chip.textContent = `${WIZARD_INTERESTS[interest]} ${t(`interest_${interest}`)}`;
    chip.setAttribute("aria-pressed", String(chip.classList.contains("selected")));
  });
  const active = document.querySelector(".wizard-dot.active");
  _wizardDots(Number(active?.id.replace("wDot", "")) || 1);
}

function refreshDynamicLabels() {
  document.querySelectorAll('[data-action="startCustomStory"], #customAdventureGo, #customHelpGo').forEach((button) => {
    button.dataset.i18n = "home_go";
    button.textContent = t("home_go");
  });
  refreshWizardLabels();
  updateHomeChildCard();
  updateStreakDisplay();
  updateTeddyCounterUI();
  renderTrialState();
  renderDialectControls();
  const child = getSelectedChild();
  ["todayChildLabel", "createChildLabel"].forEach((id) => {
    const label = $(id);
    if (label) label.textContent = child.name && child.name !== t("child_fallback_name") ? t("story_for", { name: formatName(child.name) }) : "";
  });
  const title = $("createPageTitle");
  if (title) {
    title.dataset.i18n = $("createLength")?.value === "long" ? "long_my_idea" : "medium_my_idea";
    title.textContent = t(title.dataset.i18n);
  }
  const status = $("settingsLangStatus");
  if (status) status.textContent = `${t("lang_saved_status")} ${getLanguageLabel(getCurrentLanguage())}`;
  // These renderers do not clear profile inputs or mutate family membership.
  renderFamilyChildList();
  renderFamilyMemberList();
  document.querySelectorAll(".guest-soft-upsell, .upsell-card").forEach((card) => {
    const childName = upsellChildNames.get(card);
    const softSubtitle = card.querySelector(".guest-soft-upsell-subtitle");
    if (softSubtitle) softSubtitle.textContent = t("upsell_taste_copy", { name: childName || t("your_child") });
    const title = card.querySelector(".upsell-title");
    if (title) title.textContent = t("upsell_title", { name: childName || t("your_little_one") });
  });
}

window.addEventListener("sas:languagechange", () => {
  renderStoryCards();
  refreshDynamicLabels();
  renderChildrenList();
});

window.addEventListener("storage", (event) => {
  if (event.key !== LS_LANG_KEY && event.key !== null) return;
  const language = event.key === null ? "en-GB" : event.newValue;
  setCurrentLanguage(SUPPORTED_LANGUAGES.includes(language) ? language : "en-GB");
});

// The module is deferred in index.html; support both deferred and late boot.
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => { renderStoryCards(); refreshDynamicLabels(); }, { once: true });
} else {
  queueMicrotask(() => { renderStoryCards(); refreshDynamicLabels(); });
}

async function wizardFinish() {
  // Save child to Firestore using existing saveChild machinery
  const { name, age, gender, interests } = _wizardData;
  if (!name || !interests.length) return;

  try { localStorage.setItem("dt-wizard-done", "1"); } catch {}
  trackEvent("onboarding_wizard_complete", { name, age, gender, interests: interests.length });

  // Temporarily populate the child form fields and call saveChild
  const nameEl = $("childName"); if (nameEl) nameEl.value = name;
  const ageEl = $("childAge"); if (ageEl) ageEl.value = String(age);
  const genderEl = $("childGender"); if (genderEl) genderEl.value = gender;
  const interestsEl = $("childInterests"); if (interestsEl) interestsEl.value = interests.join(", ");

  await saveChild(); // saves to Firestore + updates state.cachedChildren
  navigateTo("home");

  // Immediately generate their first story
  await new Promise((r) => setTimeout(r, 400)); // let home settle
  handleGenerate("medium-surprise");
}
window.wizardFinish = wizardFinish;

// =============================================================================
// UI — Page Navigation
// =============================================================================

const ALL_PAGES = ["authScreen", "pageLanguage", "pageIntro", "pageWizard", "pageHome", "pageChildren", "pageCreate", "pageLibrary", "pageSettings", "pagePrivacy", "pageTerms"];

function navigateTo(page) {
  if (["privacy", "terms", "trust"].includes(page) && (typeof window.requireParentalGate !== "function" || window.requireParentalGate("open legal information") !== true)) {
    return;
  }
  dismissStoryRequestNotice();
  // Trust & Safety page navigation
  if (page === 'trust') {
    window.location.href = '/trust.html';
    return;
  }
  state.previousPage = state.currentPage;
  state.currentPage = page;

  // Map page name to DOM id
  const pageIdMap = {
    auth: "authScreen",
    language: "pageLanguage",
    intro: "pageIntro",
    wizard: "pageWizard",
    home: "pageHome",
    children: "pageChildren",
    create: "pageCreate",
    library: "pageLibrary",
    settings: "pageSettings",
    privacy: "pagePrivacy",
    terms: "pageTerms",
  };

  const targetId = pageIdMap[page];
  // Treat navigation like entering a different room: first close every page
  // surface, including any future page added to the DOM but not yet added to
  // the legacy ALL_PAGES list, then reveal exactly one target.
  const pageNodes = typeof document?.querySelectorAll === "function"
    ? [...document.querySelectorAll(".page")]
    : ALL_PAGES.map((id) => $(id)).filter(Boolean);
  for (const el of pageNodes) {
    el.classList.add("hidden");
    el.setAttribute?.("aria-hidden", "true");
  }
  const target = targetId ? $(targetId) : null;
  if (target) {
    target.classList.remove("hidden");
    target.setAttribute?.("aria-hidden", "false");
  }

  // Bottom nav visibility + active state
  const nav = $("bottomNav");
  if (nav) {
    nav.classList.toggle("hidden", page === "auth" || page === "intro" || page === "wizard" || page === "story");
    nav.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.page === page);
    });
  }

  // Page-specific setup
  if (page === "home") {
    renderStoryCards();
    updateHomeChildCard();
    updateStreakDisplay();
    renderTrialState();
  } else if (page === "children") {
    renderChildrenList();
    clearChildForm();
    setEditMode(null);
  } else if (page === "create") {
    const child = getSelectedChild();
    const label = $("createChildLabel");
    const titleEl = $("createPageTitle");
    const lengthInput = $("createLength");
    const length = lengthInput?.value || "medium";
    if (label) label.textContent = child.name !== t("child_fallback_name") ? t("story_for", { name: formatName(child.name) }) : "";
    if (titleEl) titleEl.textContent = length === "long" ? t("long_my_idea") : t("medium_my_idea");
  } else if (page === "library") {
    renderLibrary();
    renderLibraryChildFilter();
  } else if (page === "settings") {
    const emailEl = $("settingsEmail");
    if (emailEl && state.currentUser) emailEl.textContent = state.currentUser.email || "";
    const verEl = $("settingsVersion");
    if (verEl) verEl.textContent = `Saint Angels Stories v${APP_VERSION}`;
    renderDialectControls();
    // Highlight active language in settings grid
    const sGrid = $("settingsLangGrid");
    if (sGrid) {
      sGrid.querySelectorAll(".lang-btn").forEach((b) => {
        b.classList.toggle("selected", b.dataset.lang === getCurrentLanguage());
      });
    }
    const sStatus = $("settingsLangStatus");
    if (sStatus) sStatus.textContent = `${t("lang_saved_status")} ${getLanguageLabel(getCurrentLanguage())}`;
    const themeToggle = $("shareAnonymousThemesToggle");
    if (themeToggle) themeToggle.checked = state.shareAnonymousThemes === true;
    const classicTalesToggle = $("classicTalesToggle");
    if (classicTalesToggle) classicTalesToggle.checked = state.includeClassicTales !== false;
    const gentleOnlyToggle = $("gentleOnlyToggle");
    if (gentleOnlyToggle) gentleOnlyToggle.checked = state.storySensitivity?.gentleOnly === true;
    const avoidTopicsInput = $("avoidTopicsInput");
    if (avoidTopicsInput) avoidTopicsInput.value = (state.storySensitivity?.avoidTopics || []).join(", ");
  }

  // Re-apply translations so page-setup functions can't override them
  applyUILanguage();
  refreshDynamicLabels();

  // Scroll to top of the new page
  const targetEl = $(targetId);
  const scrollEl = targetEl?.querySelector(".page-scroll");
  if (scrollEl) scrollEl.scrollTop = 0;
}

function openCreatePage(length) {
  const lengthInput = $("createLength");
  if (lengthInput) lengthInput.value = length || "medium";
  const ideaInput = $("createIdea");
  if (ideaInput) ideaInput.value = "";
  navigateTo("create");
}

function closeStoryCard() {
  exitReadingMode();
}

function getTimeGreeting() {
  const h = new Date().getHours();
  if (h < 12) return t("hero_greeting_morning");
  if (h < 17) return t("hero_greeting_afternoon");
  if (h < 21) return t("hero_greeting_evening");
  return t("hero_greeting_night");
}

/** Update the active child card + story choices on the home page. */
function updateHomeChildCard() {
  const childCard = $("activeChildCard");
  const nameEl = $("activeChildName");
  const metaEl = $("activeChildMeta");
  const choicesEl = $("storyChoices");
  const welcomeEl = $("welcomeBanner");
  const greetingEl = $("homeGreeting");
  const heroTitleEl = $("heroTitle");
  const avatarEl = $("homeAvatar");

  if (state.cachedChildren.length === 0) {
    if (childCard) childCard.classList.add("hidden");
    if (choicesEl) choicesEl.classList.add("hidden");
    if (welcomeEl) welcomeEl.classList.remove("hidden");
    if (nameEl) nameEl.textContent = "";
    if (metaEl) metaEl.textContent = "";
    if (greetingEl) greetingEl.textContent = getTimeGreeting();
    if (heroTitleEl) heroTitleEl.textContent = t("hero_title", { name: t("your_child") });
    return;
  }

  if (welcomeEl) welcomeEl.classList.add("hidden");

  // Clamp index
  if (state.selectedChildIndex >= state.cachedChildren.length) state.selectedChildIndex = 0;
  const child = state.cachedChildren[state.selectedChildIndex] || {};

  if (childCard) childCard.classList.remove("hidden");
  if (nameEl) nameEl.textContent = formatName(child.name || t("child_fallback_name"));
  if (metaEl) {
    const parts = [`${t("age_label")} ${child.age || "?"}`];
    const g = (child.gender || "").toLowerCase();
    if (g === "girl" || g === "boy") parts.push(t(`gender_${g}`));
    metaEl.textContent = parts.join(" \u2022 ");
  }
  if (greetingEl) greetingEl.textContent = getTimeGreeting();
  if (heroTitleEl) heroTitleEl.textContent = t("hero_title", { name: formatName(child.name || t("your_child")) });
  if (avatarEl) {
    avatarEl.textContent = formatName(child.name || "?").charAt(0);
    Object.entries(child.appearanceProfile || {}).forEach(([key, value]) => { avatarEl.dataset[key] = value || ""; });
  }

  // Set hero section background-image based on child gender (cinematic, full-bleed)
  const heroSection = document.querySelector('.home-hero-v2');
  if (heroSection) {
    const g = (child.gender || "").toLowerCase();
    let bgUrl = "/images/girl-hero.png";
    if (g === "boy" || g === "male") {
      bgUrl = "/images/boy-hero.png";
    } else if (g === "girl" || g === "female") {
      bgUrl = "/images/girl-hero.png";
    }
    heroSection.style.backgroundImage = `url('${bgUrl}')`;
    Object.entries(child.appearanceProfile || {}).forEach(([key, value]) => { heroSection.dataset[key] = value || ""; });
    heroSection.style.backgroundSize = 'cover';
    heroSection.style.backgroundPosition = 'center top';
    heroSection.style.backgroundRepeat = 'no-repeat';
  }

  if (choicesEl) choicesEl.classList.remove("hidden");
  updateContinueSection();
}

/** Show continuation only for the selected child's active Everlasting Story. */
function updateContinueSection() {
  const sequelBtn = $("continueStoryBtn");
  if (!sequelBtn) return;
  const child = state.cachedChildren[state.selectedChildIndex] || {};
  let savedState = state.cachedContinuation;
  if (!savedState) {
    try { savedState = JSON.parse(localStorage.getItem("continuationState") || "null"); } catch {}
  }
  const thread = child.id ? state.cachedEverlastingThreads?.[child.id] : null;
  savedState = savedState?.childId === child.id ? savedState : thread?.pendingChapter || (thread?.chapterCount ? { childId: child.id, title: thread.title } : null);
  const hasSequel = Boolean(savedState?.childId === child.id && thread?.paused !== true && (thread?.chapter || thread?.chapterCount || thread?.pendingChapter));
  sequelBtn.classList.toggle("hidden", !hasSequel);
  if (hasSequel) sequelBtn.textContent = t("continue_sequel_dynamic", { title: savedState.title || t("worlds_title") });
}

/**
 * Generate a sequel to the last saved story using the stored continuation
 * context as seriesContext. Called by the "Continue story tonight" button.
 */
function continueLastStory() {
  // Firestore (state) is authoritative; localStorage is offline fallback
  let saved = state.cachedContinuation;
  if (!saved) {
    try { saved = JSON.parse(localStorage.getItem("continuationState") || "null"); } catch {}
  }
  const selectedChild = state.cachedChildren[state.selectedChildIndex] || {};
  saved = saved?.childId === selectedChild.id ? saved : state.cachedEverlastingThreads?.[selectedChild.id]?.pendingChapter || null;
  if (!selectedChild.id || !selectedChild.name) {
    showToast(t("alert_add_child"), "error");
    return;
  }
  const thread = normalizeEverlastingThread(
    state.cachedEverlastingThreads?.[selectedChild.id],
    selectedChild
  );
  if (!saved && thread.chapterCount === 0) {
    window.openEverlastingSetup("toyland");
    return;
  }
  if (!saved && !thread.rollingSummary && thread.chapterCount < 1) {
    showToast(t("story_no_continuation"), "info");
    return;
  }
  handleGenerate(buildEndlessEverlastingRequest({
    child: selectedChild,
    rawThread: thread,
    savedContinuation: saved,
    worldLabel: thread.currentWorld,
    dreamInput: thread.coreDream,
    formatNameFn: formatName,
  }));
}

function childIdForName(name) {
  return state.cachedChildren.find((child) => child?.name === name)?.id || "";
}

// =============================================================================
// Keepsake Story Generation — triggered by 7-night streak milestone
// =============================================================================

/**
 * Generate a special personalised keepsake story for the child and permanently
 * add it to their library. Called automatically after 7 consecutive nights.
 */
async function generateKeepsake(childName) {
  const child = state.cachedChildren.find(c => c.name === childName);
  if (!child || !state.currentUser) return;
  const requestToken = { ...storyLocaleGuard.capture(), displayRevision: storyDisplayRevision };

  // Build a rich keepsake brief — pulls everything we know about the child
  const interests = Array.isArray(child.interests) ? child.interests.join(", ") : "magical adventures";
  const companions = [child.pet, child.bestFriend, child.favToy].filter(Boolean).join(", ");
  const familyNote = companions ? ` Their most treasured companions are: ${companions}.` : "";

  const keepsakeIdea = [
    `A deeply personal keepsake adventure celebrating ${child.name}'s bedtime story journey.`,
    `This is a special commemorative story — richer, warmer, and more emotionally resonant than usual.`,
    `Weave in: their love of ${interests}.${familyNote}`,
    `This story should feel like a treasured memory they will want to revisit for years.`,
    `End with a warm, poetic celebration of ${child.name}'s imagination and the magic of bedtime stories.`,
  ].join(" ");

  try {
    const headers = await buildAuthenticatedJsonHeaders();
    const res = await fetchWithTimeout(`${API_BASE}/generate`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        name: child.name,
        age: String(child.age || 5),
        interests,
        length: "long",
        mode: "hero",
        storyType: "keepsake",
        language: requestToken.language,
        dialect: requestToken.language,
        customIdea: keepsakeIdea,
        appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
        personalWorld: buildPersonalWorld(child),
      }),
    }, 195000);

    if (!res.ok) return;
    const initData = await res.json();
    if (!initData?.jobId) return;

    const data = await pollJob(initData.jobId, 5 * 60 * 1000, requestToken.uid);
    if (!data?.story || requestToken.uid !== state.currentUser?.uid) return;

    const title = data.title || t("story_for", { name: formatName(child.name) });
    const text = data.story;

    await saveStoryToLibrary({
      childName: child.name,
      title,
      text,
      mode: "keepsake",
      ageBand: state.currentStoryAgeBand || "",
      interests: Array.isArray(child.interests) ? child.interests : [],
      isKeepsake: true,
      language: data.language || requestToken.language,
      usedSeed: data.usedSeed,
    });

    showToast(t("story_keepsake_added"), "success", 7000);
  } catch (e) {
    console.error("Keepsake generation failed:", e.message);
  }
}

/** Render the children list on the children page. */
function renderChildrenList() {
  const container = $("childrenList");
  if (!container) return;
  container.innerHTML = "";

  if (state.cachedChildren.length === 0) return;

  state.cachedChildren.forEach((child, index) => {
    const item = document.createElement("div");
    item.className = `child-list-item${index === state.selectedChildIndex ? " selected" : ""}`;

    const info = document.createElement("div");
    info.className = "child-list-info";
    const name = document.createElement("h3");
    name.textContent = formatName(child.name || t("child_fallback_name"));
    const meta = document.createElement("p");
    const parts = [`${t("age_label")} ${child.age || "?"}`];
    const g = (child.gender || "").toLowerCase();
    if (g === "girl" || g === "boy") parts.push(t(`gender_${g}`));
    meta.textContent = parts.join(" \u2022 ");
    if (child.interests?.length) {
      const interestSpan = document.createElement("span");
      interestSpan.className = "child-profile-interests";
      meta.append(document.createTextNode(" \u2022 "), interestSpan);
      displayProfileInterests(interestSpan, child);
    }
    info.appendChild(name);
    info.appendChild(meta);

    const actions = document.createElement("div");
    actions.className = "child-list-actions";

    const selectBtn = document.createElement("button");
    selectBtn.type = "button";
    selectBtn.textContent = index === state.selectedChildIndex ? t("active") : t("select_child");
    selectBtn.disabled = index === state.selectedChildIndex;
    selectBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      selectChild(index);
      renderChildrenList();
    });

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.textContent = t("edit");
    editBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      editChildByIndex(index);
    });

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "delete-child-btn";
    delBtn.textContent = t("remove");
    delBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      deleteChildByIndex(index);
    });

    actions.appendChild(selectBtn);
    actions.appendChild(editBtn);
    actions.appendChild(delBtn);

    const thread = state.cachedEverlastingThreads?.[child.id];
    const threadActions = document.createElement("div");
    threadActions.className = "everlasting-thread-actions";
    const threadStatus = document.createElement("span");
    threadStatus.className = "everlasting-thread-status";
    threadStatus.textContent = thread?.paused ? t("everlasting_status_paused") : t("everlasting_status_active");
    const pauseBtn = document.createElement("button");
    pauseBtn.type = "button";
    pauseBtn.className = "everlasting-thread-btn";
    pauseBtn.textContent = thread?.paused ? t("everlasting_resume") : t("everlasting_pause");
    pauseBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      try {
        await setEverlastingThreadPaused(child.id, !state.cachedEverlastingThreads?.[child.id]?.paused);
        renderChildrenList();
        updateContinueSection();
      } catch { showToast(t("alert_save_child_fail"), "error"); }
    });
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "everlasting-thread-btn";
    resetBtn.textContent = t("everlasting_reset");
    resetBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(t("everlasting_reset_confirm", { name: formatName(child.name) }))) return;
      try { await resetEverlastingThread(child.id); renderChildrenList(); updateContinueSection(); }
      catch { showToast(t("alert_save_child_fail"), "error"); }
    });
    const deleteThreadBtn = document.createElement("button");
    deleteThreadBtn.type = "button";
    deleteThreadBtn.className = "everlasting-thread-btn delete-child-btn";
    deleteThreadBtn.textContent = t("everlasting_delete");
    deleteThreadBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!confirm(t("everlasting_delete_confirm", { name: formatName(child.name) }))) return;
      try { await deleteEverlastingThread(child.id); renderChildrenList(); updateContinueSection(); }
      catch { showToast(t("alert_save_child_fail"), "error"); }
    });
    threadActions.append(threadStatus, pauseBtn, resetBtn, deleteThreadBtn);

    item.appendChild(info);
    item.appendChild(actions);
    item.appendChild(threadActions);
    container.appendChild(item);
  });

  // Hide the add-child form when at the limit and not currently editing
  const formCard = $("childFormCard");
  if (formCard) {
    const atLimit = state.cachedChildren.length >= 4 && getChildEditIndex() === null;
    formCard.style.display = atLimit ? "none" : "";
  }
}

/** Render the child filter dropdown on the library page (if 2+ children). */
function renderLibraryChildFilter() {
  const filterCard = $("libraryChildFilter");
  const select = $("childSelect");
  if (!filterCard || !select) return;

  if (state.cachedChildren.length < 2) {
    filterCard.classList.add("hidden");
    return;
  }

  filterCard.classList.remove("hidden");
  select.innerHTML = "";
  state.cachedChildren.forEach((child, index) => {
    const option = document.createElement("option");
    option.value = String(index);
    option.textContent = formatName(child.name || "Child");
    if (index === state.selectedChildIndex) option.selected = true;
    select.appendChild(option);
  });
}

function editChildByIndex(index) {
  if (index < 0 || index >= state.cachedChildren.length) return;
  const child = state.cachedChildren[index] || {};
  $("childName").value = child.name || "";
  $("childAge").value = child.age || "";
  $("childGender").value = (child.gender || "").toLowerCase();
  $("childInterests").value = Array.isArray(child.interests)
    ? child.interests.join(", ")
    : String(child.interests || "");
  const ap = $("childAppearance");
  if (ap) ap.value = child.appearance || "";
  const appearanceProfile = child.appearanceProfile || {};
  [["childSkinTone", appearanceProfile.skinTone], ["childHairColor", appearanceProfile.hairColor], ["childHairStyle", appearanceProfile.hairStyle], ["childEyeColour", appearanceProfile.eyes], ["childGlasses", appearanceProfile.glasses]].forEach(([id, value]) => { const el = $(id); if (el) el.value = value || ""; });
  const petEl = $("childPet"); if (petEl) petEl.value = child.pet || "";
  const bfEl = $("childBestFriend"); if (bfEl) bfEl.value = child.bestFriend || "";
  const toyEl = $("childFavToy"); if (toyEl) toyEl.value = child.favToy || "";
  setEditMode(index);
  $("childFormCard")?.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function deleteChildByIndex(index) {
  if (!state.currentUser || index < 0 || index >= state.cachedChildren.length) return;
  const child = state.cachedChildren[index];
  const childName = child?.name || t("your_child");
  if (!confirm(t("child_remove_confirm", { name: childName }))) return;

  const updated = state.cachedChildren.filter((_, i) => i !== index);
  try {
    const userRef = doc(db, "users", state.currentUser.uid);
    const cleanupUpdates = { children: updated };
    if (childName) {
      cleanupUpdates[`streaks.${childName}`] = null;
      cleanupUpdates[`series.${childName}`] = null;
      cleanupUpdates.library = state.cachedLibrary.filter((s) => s.childName !== childName);
    }
    await updateDoc(userRef, cleanupUpdates);
    await loadChildren();
    renderChildrenList();
  } catch (error) {
    console.error("Delete child failed:", error);
    showToast(t("alert_remove_child_fail"), "error");
  }
}

// =============================================================================
// UI — Loading state
// -----------------------------------------------------------------------------
// Thin shims that delegate to the magical loading component
// (see public/components/loading.js). The component owns:
//   - bedtime message registry + i18n hook
//   - slow fade rotation (4.2s, 700ms cross-fade)
//   - body scroll lock
// Call sites everywhere else continue to use showLoading()/hideLoading();
// the API surface is preserved, only the experience changes.
// =============================================================================

function showLoading(message) {
  // `loadingInterval` is no longer used here, but kept for back-compat with
  // any legacy code that may inspect it. The component manages its own timers.
  if (loadingInterval) { clearInterval(loadingInterval); loadingInterval = null; }
  dtLoadingStart({ initialMessage: message || null });
}

function hideLoading() {
  dtLoadingStop();
}

function setGeneratingState(state) {
  isGenerating = state;

  document.querySelectorAll(".btn, .story-card, .quick-card, .story-mode-card").forEach((el) => {
    el.style.pointerEvents = state ? "none" : "";
    el.style.opacity = state ? "0.6" : "";
  });
}

// =============================================================================
// STORY REVEAL SYSTEM
// -----------------------------------------------------------------------------
// Thin shims that delegate to the line-by-line reveal component
// (see public/components/story-reveal.js). The component owns:
//   - paragraph splitting + DOM creation (mirrored across both containers)
//   - calm bedtime cadence (850-1200ms; "sleepy" stretches to 1350ms)
//   - tap-to-continue mode
//   - prefers-reduced-motion (instant reveal)
// CSS transitions live in components/story-reveal.css.
// API surface preserved: callers continue to use renderStoryWithReveal().
// =============================================================================

// Back-compat shim: legacy code may inspect `revealController.isRevealing`.
// The shim reflects the live state from the component without duplicating it.
const revealController = Object.freeze({
  get isRevealing() { return Boolean(dtGetActiveReveal()?.isRevealing); },
  get mode()        { return dtGetActiveReveal()?.revealMode || "auto"; },
  get index()       { return dtGetActiveReveal()?.index || 0; },
  get elements()    { return dtGetActiveReveal()?.elements || []; }
});

function getRevealMode(mode) {
  if (mode === "long-surprise") return "adventure";
  if (mode === "everlasting") return "adventure";
  return mode || "custom";
}

// Reading mode — persisted user preference for auto vs tap reveal.
function getReadingMode() {
  try { return localStorage.getItem("dt-reading-mode") === "tap" ? "tap" : "auto"; }
  catch { return "auto"; }
}

function setReadingMode(mode) {
  try { localStorage.setItem("dt-reading-mode", mode); } catch {}
}

function renderStoryWithReveal(text, revealMode = "auto") {
  const outputEl  = document.getElementById("storyOutput");
  const readingEl = document.getElementById("readingText");
  if (!outputEl && !readingEl) return;

  dtRevealStory({
    text,
    revealMode,
    storyMode: getRevealMode(state.currentStoryMode),
    outputEl,
    readingEl
  });
}

// =============================================================================
// UI — Display story
// =============================================================================

const storyLocaleGuard = createStoryViewGuard(getCurrentLanguage, () => state.currentUser?.uid || null);
let currentStorySource = null;
let currentStoryContext = {};
let storyDisplayRevision = 0;

async function requestStoryTranslation(payload, uid) {
  if (!uid || state.currentUser?.uid !== uid) throw new Error(t("story_translation_sign_in"));
  try {
    if (navigator.onLine === false) throw new Error("offline");
    const headers = await buildAuthenticatedJsonHeaders();
    if (state.currentUser?.uid !== uid || !headers.Authorization) throw new Error(t("story_translation_sign_in"));
    const response = await fetchWithTimeout(`${API_BASE}/api/story/translate`, {
      method: "POST", headers, body: JSON.stringify(payload), cache: "no-store",
    }, 95000);
    if (state.currentUser?.uid !== uid || !response.ok) throw new Error(t("story_translation_unavailable"));
    return await response.json();
  } catch {
    // On-device ML Kit only. Story text never goes to a public translator.
    if (state.currentUser?.uid !== uid) throw new Error(t("story_translation_sign_in"));
    let sourceLanguage = payload.sourceLanguage;
    if (!sourceLanguage) {
      const cap = globalThis.Capacitor;
      const plugin = cap?.Plugins?.PrivateTranslation || (cap?.isPluginAvailable?.("PrivateTranslation") ? cap.registerPlugin?.("PrivateTranslation") : null);
      if (plugin?.detect) {
        const detected = await plugin.detect({ text: String(payload.text || "").slice(0, 12000) });
        if (detected?.status === "ready") sourceLanguage = detected.language;
      }
    }
    const options = { sourceLanguage, preserveNames: payload.preserveNames || [], allowDownload: navigator.onLine !== false, wifiOnly: true };
    const title = await translatePrivateText(payload.title || t("your_story"), payload.language, options);
    if (title.status !== "ready") throw new Error(t("story_translation_unavailable"));
    const paragraphs = String(payload.text || "").split(/\n\s*\n/u);
    const translated = [];
    for (const paragraph of paragraphs) {
      if (state.currentUser?.uid !== uid) throw new Error(t("story_translation_sign_in"));
      const result = await translatePrivateText(paragraph, payload.language, options);
      if (result.status !== "ready") throw new Error(t("story_translation_unavailable"));
      translated.push(result.text);
    }
    return { title: title.text, text: translated.join("\n\n"), language: payload.language };
  }
}

async function prepareGeneratedStory(data, requestToken) {
  if (requestToken.uid !== (state.currentUser?.uid || null)) return null;
  if (typeof data?.story !== "string" || !data.story.trim()) throw new Error(t("story_no_result"));
  const original = { title: data.title || t("your_story"), text: data.story, childName: data.childName || requestToken.childName || "", language: normalizeContentLanguage(data.language || requestToken.language) };
  if (requestToken.displayRevision === storyDisplayRevision && storyLocaleGuard.isCurrent(requestToken) && original.language === getCurrentLanguage()) return { ...original, sourceEntry: original };
  // Keep a paid result in its original language even if a language switch or
  // a translation failure prevents immediate display. Do not silently lose it.
  state.pendingStoryResults ||= [];
  if (!state.pendingStoryResults.some((entry) => entry.text === original.text && entry.language === original.language)) state.pendingStoryResults.push(original);
  if (state.pendingStoryResults.length > 10) state.pendingStoryResults.shift();
  if (requestToken.displayRevision !== storyDisplayRevision) return null;
  const token = storyLocaleGuard.capture();
  try {
    const translated = await translateStoryForReading(original, token.language);
    if (!storyLocaleGuard.isCurrent(token) || requestToken.displayRevision !== storyDisplayRevision) return null;
    return { ...translated, sourceEntry: original };
  } catch {
    if (storyLocaleGuard.isCurrent(token) && requestToken.displayRevision === storyDisplayRevision) {
      showToast(t("story_language_changed_ready"), "info");
      if (confirm(t("story_read_original_confirm")) && storyLocaleGuard.isCurrent(token)) return { ...original, sourceEntry: original };
    }
    return null;
  }
}

window.addEventListener("sas:storytitlechange", () => updateContinueSection());
window.addEventListener("sas:languagechange", async () => {
  storyLocaleGuard.invalidate();
  window.StoryCache?.updateOfflineIndicator?.();
  updateContinueSection();
  if (!currentStorySource || currentStoryContext.ownerUid !== (state.currentUser?.uid || null)) return;
  const token = storyLocaleGuard.capture();
  const source = currentStorySource;
  const revision = storyDisplayRevision;
  const readingOpen = isReadingModeOpen();
  // Mask the old language immediately. Keep source/original untouched in memory.
  state.currentStoryTitle = t("story_saved_title");
  state.currentStoryText = "";
  state.currentStoryLanguage = token.language;
  dtCancelReveal();
  for (const element of [$("storyTitle"), $("readingTitle")]) if (element) element.textContent = t("story_saved_title");
  for (const element of [$("storyOutput"), $("readingText")]) {
    if (element) { element.textContent = t("story_translating"); element.lang = token.language; element.dir = RTL_LANGUAGES.has(token.language) ? "rtl" : "auto"; }
  }
  $("saveToLibraryBtn")?.classList.add("hidden");
  try {
    const translated = await translateStoryForReading(source, token.language);
    if (!storyLocaleGuard.isCurrent(token) || revision !== storyDisplayRevision) return;
    displayStory(translated.title, translated.text, { ...currentStoryContext, language: translated.language, sourceEntry: source, _keepOneoffFlag: true });
    if (readingOpen) enterReadingMode();
  } catch {
    if (storyLocaleGuard.isCurrent(token) && revision === storyDisplayRevision) {
      for (const element of [$("storyOutput"), $("readingText")]) if (element) element.textContent = t("story_translation_unavailable");
      showToast(t("story_translation_unavailable"), "info");
      // An explicit original-language choice is required; never auto-reveal it.
      if (confirm(t("story_read_original_confirm")) && storyLocaleGuard.isCurrent(token) && revision === storyDisplayRevision) {
        displayStory(source.title || t("story_untitled"), source.text, { ...currentStoryContext, sourceEntry: source, language: storedStoryLanguage(source), originalLanguage: true, _keepOneoffFlag: true });
        if (readingOpen) enterReadingMode();
      }
    }
  }
});

function displayStory(title, text, context = {}) {
  storyDisplayRevision += 1;
  currentStoryContext = { ...context, ownerUid: state.currentUser?.uid || null };
  currentStorySource = context.sourceEntry || { title, text, language: context.language || getCurrentLanguage() };
  state.currentStoryLanguage = context.originalLanguage ? storedStoryLanguage(currentStorySource) : normalizeContentLanguage(context.language || getCurrentLanguage());
  state.currentStorySourceEntryId = context.sourceEntryId || null;
  state.currentStoryOriginal = currentStorySource;
  state.currentStoryUsedSeed = context.usedSeed || null;
  state.currentStoryTitle = title;
  state.currentStoryText = text;
  state.currentStoryChildName = context.childName || state.currentStoryChildName || "";
  state.currentStoryMode = context.mode || state.currentStoryMode || "";
  state.currentStoryAgeBand = context.ageBand || state.currentStoryAgeBand || "";
  // Reset oneoff flag — will be set to true after pollJob if consumed==="oneOff"
  if (!context._keepOneoffFlag) state.currentStoryIsOneoff = false;

  const storyTitle = $("storyTitle");
  const storyOutput = $("storyOutput");
  const saveLibBtn = $("saveToLibraryBtn");

  if (storyTitle) { storyTitle.textContent = title; storyTitle.lang = state.currentStoryLanguage || ""; storyTitle.dir = RTL_LANGUAGES.has(state.currentStoryLanguage) ? "rtl" : "auto"; }
  for (const element of [storyOutput, $("readingText"), $("readingTitle")]) {
    if (element) { element.lang = state.currentStoryLanguage || ""; element.dir = RTL_LANGUAGES.has(state.currentStoryLanguage) ? "rtl" : "auto"; }
  }

  if (storyOutput) renderStoryWithReveal(formatStory(text), getReadingMode());

  if (saveLibBtn) {
    const isError = !text || context.error === true;
    saveLibBtn.classList.toggle("hidden", isError);
    saveLibBtn.textContent = t("story_save_to_library");
    saveLibBtn.disabled = false;
  }

  // The reader is the only story presentation route. Generated and library
  // stories should never stop at an intermediate full-text preview.
  enterReadingMode();

  // Gentle "what next" nudge — builds bedtime habit without pushing
  setTimeout(() => {
    if (isReadingModeOpen()) showToast(t("story_tomorrow_nudge"), "info");
  }, 2500);

  // Soft upsell — shown 30s after story displays, only for non-premium users
  if (!state.cachedIsPremium) {
    setTimeout(() => {
      if (isReadingModeOpen()) showUpsell(state.currentStoryChildName);
    }, 30000);
  }
}





// =============================================================================
// Story Generation — Main handler
// =============================================================================

// Re-entry guard: prevents double-clicks from consuming two stories
let generationInProgress = false;
let pendingStoryRequest = null;
// Expose to story-cache.js so background fill pauses during user generation
window._dtGenerationInProgress = () => generationInProgress;
window._sasStoryContext = () => ({ language: getCurrentLanguage(), uid: state.currentUser?.uid || null });
window._sasStoryT = (key, params) => t(key, params);

// isClientInputSafe — thin wrapper around the shared safety module so all
// existing call-sites continue to work without change.
function isClientInputSafe(text) {
  return isInputSafe(text);
}

function showSafetyMessage() {
  const existing = document.getElementById("_safetyToast");
  if (existing) return;
  const toast = document.createElement("div");
  toast.id = "_safetyToast";
  toast.style.cssText =
    "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);" +
    "background:rgba(30,20,60,0.97);color:#fff;border:1px solid rgba(123,97,255,0.5);" +
    "border-radius:20px;padding:12px 22px;font-size:14px;font-weight:600;" +
    "z-index:9999;box-shadow:0 4px 24px rgba(0,0,0,0.5);" +
    "text-align:center;max-width:90vw;white-space:normal;";
  toast.textContent = t("safety_message");
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function applyModeUI(mode) {
  document.body.classList.remove("mode-sleepy", "mode-adventure", "mode-feelings");

  if (mode === "sleepy") document.body.classList.add("mode-sleepy");
  if (mode === "long-surprise") document.body.classList.add("mode-adventure");
  if (mode === "therapeutic") document.body.classList.add("mode-feelings");
}

function dismissStoryRequestNotice() {
  document.getElementById("storyRequestNotice")?.remove();
  document.body?.classList.remove("story-request-active");
}

function showStoryRequestNotice(error, retry) {
  dismissStoryRequestNotice();
  for (const id of ["everlastingSetupModal", "familyMagicModal"]) {
    const modal = document.getElementById(id);
    if (modal) {
      modal.classList.add("hidden");
      modal.setAttribute("aria-hidden", "true");
    }
  }
  document.body?.classList.add("story-request-active");
  let container = document.getElementById("toastContainer");
  if (!container) {
    container = document.createElement("div");
    container.id = "toastContainer";
    document.body.appendChild(container);
  }
  const notice = document.createElement("div");
  notice.id = "storyRequestNotice";
  notice.className = "toast toast-error toast-visible story-request-blocking";
  notice.style.pointerEvents = "auto";
  notice.setAttribute("role", "alert");
  notice.setAttribute("aria-live", "assertive");
  notice.setAttribute("aria-atomic", "true");
  const message = document.createElement("p");
  message.textContent = t(storyRequestMessageKey(error), error?.rateLimited ? { minutes: error.waitMins || 5 } : undefined);
  const reasonCode = createStoryRequestError(error?.code, error?.reasonCode).reasonCode || "REQUEST_FAILED";
  if (reasonCode) {
    const reason = document.createElement("span");
    reason.className = "story-request-reason";
    const diagnostic = error?.diagnosticCode ? `/${error.diagnosticCode}` : "";
    reason.textContent = ` [${reasonCode}${diagnostic}]`;
    message.appendChild(reason);
  }
  notice.appendChild(message);
  for (const [key, action] of [["story_retry_action", retry], ["story_dismiss_action", null]]) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "btn btn-secondary";
    button.textContent = t(key);
    button.addEventListener("click", () => {
      dismissStoryRequestNotice();
      if (action) return action();
    });
    notice.appendChild(button);
  }
  container.appendChild(notice);
}

async function handleGenerate(input, retryRequest = null) {
  const startTime = Date.now();
  if (isGenerating && startTime - lastGenerationTime <= 120000) return;
  const currentToken = { ...storyLocaleGuard.capture(), displayRevision: storyDisplayRevision };
  const requestToken = retryRequest?.token || currentToken;
  if (retryRequest && requestToken.language === currentToken.language
      && (requestToken.uid === currentToken.uid || (!requestToken.uid && !retryRequest.body))) {
    // Signing back into the same account invalidates the old view epoch, not
    // the parent's intended story. Never carry a retry into another account.
    Object.assign(requestToken, currentToken);
  }
  const everlastingChild = input?.everlastingStory === true ? state.cachedChildren.find(child => child.id === input.childId) : null;
  const everlastingAccessibility = { dyslexia: isDyslexiaModeEnabled(), neurodivergent: isNeuroModeEnabled() };

  // Capture the intended input once; explicit retries must not rebuild random
  // inspiration, continuation or an edited form under an already-used key.
  const inputSnapshot = typeof input === "string" ? input : JSON.parse(JSON.stringify(input || {}));
  const childSnapshot = JSON.parse(JSON.stringify(getSelectedChild() || {}));
  const fingerprint = JSON.stringify({ input: inputSnapshot, childId: childSnapshot.id, uid: requestToken.uid,
    language: requestToken.language, createIdea: $("createIdea")?.value || "", createLength: $("createLength")?.value || "medium" });
  if (!retryRequest && pendingStoryRequest && pendingStoryRequest.fingerprint !== fingerprint) {
    pendingStoryRequest = null;
    try { localStorage.removeItem("dt-active-story-idempotency"); } catch {}
  }
  const intendedRequest = retryRequest || pendingStoryRequest || {
    input: inputSnapshot,
    token: requestToken,
    fingerprint,
    child: childSnapshot,
    createIdea: $("createIdea")?.value || "",
    createLength: $("createLength")?.value || "medium",
  };
  let requestFailure = null;
  const retryIntendedRequest = () => handleGenerate(intendedRequest.input, intendedRequest);

  let mode = typeof input === "string" ? input : input?.mode;
  let idea = input?.idea || "";
  let situation = input?.situation || "";
  let _seriesContextOverride = input?._seriesContext || null;
  const _recurringCharacters = input?._recurringCharacters || [];
  const _lastStorySummary = input?._lastStorySummary || "";
  const _emotionalTone = input?._emotionalTone || "";

  // Self-heal: if a previous run left the UI locked (e.g. an unhandled
  // exception escaped both try/finally blocks), and it's been long enough
  // that no real generation could still be in flight, force-reset before
  // honouring the in-progress guard. Without this the user would have to
  // refresh the page to recover from any stuck state.
  if (isGenerating && Date.now() - lastGenerationTime > 120000) {
    console.warn("handleGenerate: clearing stuck isGenerating state");
    isGenerating = false;
    generationInProgress = false;
    setGeneratingState(false);
    hideLoading();
  }

  if (isGenerating) return;

  if (navigator.onLine === false) {
    generationInProgress = false;
    setGeneratingState(false);
    showStoryRequestNotice(createStoryRequestError("STORY_OFFLINE"), retryIntendedRequest);
    return;
  }
  if (!storyLocaleGuard.isCurrent(requestToken)) {
    showStoryRequestNotice(createStoryRequestError("STORY_AUTH_REQUIRED"), retryIntendedRequest);
    return;
  }

  const now = Date.now();
  if (now - lastGenerationTime < COOLDOWN_MS) {
    showToast(t("story_cooldown"), "info");
    return;
  }
  lastGenerationTime = now;

  applyModeUI(mode);
  setGeneratingState(true);

  if (mode === "sleepy") {
    idea = idea || "a calm bedtime story";
  }

  if (mode === "long-surprise") {
    idea = idea || "a magical adventure";
  }

  if (mode === "sleepy") {
    showLoading(t("story_loading_calm"));
  } else if (mode === "therapeutic") {
    showLoading(t("story_loading_gentle"));
  } else {
    showLoading(t("story_loading_create"));
  }

  try {


  // Story output now lives exclusively in the unified reader.
  if (!$("readingText")) return;

  // Silently ignore if a generation is already running
  if (generationInProgress) return;
  generationInProgress = true;
  _generationStartedAt = Date.now();

  // No inspiration/preload or generation POST without an actual Firebase user
  // and both required tokens. Read-route defaults remain backward compatible.
  let generationHeaders = await buildAuthenticatedJsonHeaders({ requireAuth: true, requiredAppCheck: true });

  // ---- Trial gate: block only if we KNOW credits are exhausted ----
  // teddyCount === null means credit state hasn't loaded yet (e.g. no Firebase
  // locally, or fetch still in flight). Let the server be the authority rather
  // than blocking the user pre-emptively. Only block when teddyCount is
  // definitively 0 and the user is not premium.
  if (teddyCount === 0 && !state.cachedIsPremium && input?.everlastingStory !== true && !intendedRequest.body) {
    throw createStoryRequestError("STORY_CREDITS_REQUIRED");
  }

  // Build the request payload based on mode
  let payload = intendedRequest.payload;
  let buttonId = intendedRequest.buttonId;
  if (!payload) {

  // Hero quick-card mode: one-tap personalised hero story.
  if (mode === "hero") {
    const child = intendedRequest.child;
    if (!child.name || child.name === t("child_fallback_name")) {
      showToast(t("alert_add_child"), "error");
      generationInProgress = false;
      return;
    }

    const baseInterests = child.interests?.length
      ? child.interests.join(", ")
      : pick(interestsByAge[getAgeGroup(child.age || 5)]);
    const interests = enrichInterestsWithContext(baseInterests, child);
    const heroIdea = _seriesContextOverride
      ? `${formatName(child.name)} continues their adventure.`
      : `${formatName(child.name)} is the hero of a magical journey where they make brave and kind choices.`;

    payload = {
      name: formatName(child.name),
      age: String(child.age || 5),
      interests,
      length: "medium",
      mode: "hero",
      storyType: "hero",
      language: requestToken.language, dialect: requestToken.language,
      customIdea: heroIdea,
      seriesContext: _seriesContextOverride || undefined,
      appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
      personalWorld: buildPersonalWorld(child),
      recurring_character: _recurringCharacters.length ? _recurringCharacters.join(", ") : undefined,
      last_story_summary: _lastStorySummary || undefined,
    };
    buttonId = null;
  }
  // Support new custom/therapeutic modes from Custom Story screen
  else if (mode === "custom" || mode === "therapeutic") {
    // { mode: "custom", idea } or { mode: "therapeutic", situation }
    const child = intendedRequest.child;
    if (!child.name || child.name === t("child_fallback_name")) {
      showToast(t("alert_add_child"), "error");
      generationInProgress = false;
      return;
    }
    if (mode === "custom") {
      const rawIdea = (idea || "").trim();
      if (!rawIdea) {
        showToast(t("alert_add_idea"), "error");
        generationInProgress = false;
        return;
      }
      if (!isClientInputSafe(rawIdea)) {
        showSafetyMessage();
        generationInProgress = false;
        return;
      }
      const baseInterests = child.interests?.length
        ? child.interests.join(", ")
        : rawIdea;
      const interests = enrichInterestsWithContext(baseInterests, child);
      const seriesContext = buildSeriesContinuationContext(child.name, state.cachedSeries);
      payload = {
        name: formatName(child.name),
        age: String(child.age || 5),
        interests,
        length: "medium",
        mode: "custom",
        storyType: "custom",
        language: requestToken.language, dialect: requestToken.language,
        customIdea: rawIdea,
        seriesContext: seriesContext || undefined,
        everlastingStory: Boolean(input?.everlastingStory),
        appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
        personalWorld: buildPersonalWorld(child),
      };
      buttonId = null; // No button highlight for instant cards
    } else if (mode === "therapeutic") {
      const therapeuticSituation = (situation || "").trim();
      if (!therapeuticSituation) {
        showToast(t("story_situation_required"), "error");
        generationInProgress = false;
        return;
      }
      if (!isClientInputSafe(therapeuticSituation)) {
        showSafetyMessage();
        generationInProgress = false;
        return;
      }
      // For therapeutic stories, pass a special flag and the situation
      const baseInterests = child.interests?.length
        ? child.interests.join(", ")
        : therapeuticSituation;
      const interests = enrichInterestsWithContext(baseInterests, child);
      payload = {
        name: formatName(child.name),
        age: String(child.age || 5),
        interests,
        length: "medium",
        mode: "therapeutic",
        storyType: "custom",
        language: requestToken.language, dialect: requestToken.language,
        therapeuticSituation,
        appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
        personalWorld: buildPersonalWorld(child),
      };
      buttonId = null;
    } else {
      generationInProgress = false;
      return;
    }
  } else if (mode === "family-magic") {
    // ---- Family Magic: personalised story with family warmth woven in ----
    const child = intendedRequest.child;
    if (!child.name || child.name === t("child_fallback_name")) {
      showToast(t("alert_add_child"), "error");
      generationInProgress = false;
      return;
    }

    const baseInterests = child.interests?.length
      ? child.interests.join(", ")
      : pick(interestsByAge[getAgeGroup(child.age || 5)]);
    const interests = enrichInterestsWithContext(baseInterests, child);

    payload = {
      name: formatName(child.name),
      age: String(child.age || 5),
      interests,
      length: "medium",
      mode: "family-magic",
      storyType: "family-magic",
      language: requestToken.language, dialect: requestToken.language,
      appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
      personalWorld: buildPersonalWorld(child),
      familyMagic: child.familyMagic?.enabled ? child.familyMagic : undefined,
    };
    buttonId = null;
  } else if (mode === "sleepy" || mode === "medium-surprise" || mode === "long-surprise") {
    // ---- Surprise Me: random idea, child from profile ----
    const child = input?.everlastingStory === true ? everlastingChild || {} : intendedRequest.child;
    if (!child.name || child.name === t("child_fallback_name")) {
      showToast(t("alert_add_child"), "error");
      generationInProgress = false;
      return;
    }
    const storyLength = mode === "long-surprise" ? "long" : "medium";

    // ── Hot cache hit → serve instantly, zero wait ──
    const hotStory = getHotCachedStory(child.name, storyLength);
    const hasSensitivityPreferences = state.storySensitivity?.gentleOnly === true
      || (state.storySensitivity?.avoidTopics || []).length > 0;
    // Sleepy is a distinct editorial contract, not a generic medium-length
    // story. The legacy hot cache is keyed only by child and length, so it can
    // otherwise return a Quick/Magic story for a Sleepy request.
    if (hotStory && mode !== "sleepy" && !hasSensitivityPreferences && input?.everlastingStory !== true) {
      clearHotCachedStory(child.name, storyLength);
      displayStory(hotStory.title, hotStory.text, { childName: child.name, mode: "random", language: requestToken.language });
      recordStoryUsed();
      try { localStorage.setItem("dt-first-story", "1"); } catch {}
      enterReadingMode();
      generationInProgress = false;
      trackEvent("story_served_from_hot_cache", { mode, childName: child.name });
      setTimeout(() => preloadHotStory(child, storyLength), 800);
      return;
    }

    const baseInterests = child.interests?.length
      ? child.interests.join(", ")
      : pick(interestsByAge[getAgeGroup(child.age || 5)]);
    const interests = enrichInterestsWithContext(baseInterests, child);
    const ageGroup = Math.round((parseInt(child.age) || 5) / 2) * 2;

    // Race the Firestore inspiration call against a 1.5s cap so it never
    // delays the main generation fetch — empty array is a fine fallback.
    const globalIdeas = input?.everlastingStory === true ? [] : await Promise.race([
      getGlobalIdeaInspiration(ageGroup, getCurrentLanguage()).catch(() => []),
      new Promise(resolve => setTimeout(() => resolve([]), 1500)),
    ]);

    payload = {
      name: formatName(child.name),
      age: String(child.age || 5),
      interests,
      length: storyLength,
      mode: mode === "sleepy" ? "sleepy" : mode === "long-surprise" ? "long-surprise" : "random",
      storyType: mode === "sleepy" ? "sleepy" : mode === "long-surprise" ? "magic" : "quick",
      storyPipeline: input?.everlastingStory === true ? "everlasting" : mode === "sleepy" ? "sleepy" : mode === "long-surprise" ? "magic" : "quick",
      language: requestToken.language, dialect: requestToken.language,
      appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
      globalInspiration: globalIdeas.length ? globalIdeas : undefined,
      sharedThemeConsent: state.shareAnonymousThemes === true,
      sharedThemeKeywords: state.shareAnonymousThemes === true && Array.isArray(child.interests)
        ? child.interests.slice(0, 10)
        : [],
      safetyPreferences: state.storySensitivity,
      personalWorld: buildPersonalWorld(child),
    };
    if (mode === "long-surprise" && input?.everlastingStory === true) {
      payload = buildEverlastingApiPayload({ request: input, child: { ...child, name: formatName(child.name) }, language: requestToken.language });
    }
    buttonId = mode === "long-surprise" ? "surpriseLongBtn" : null;
  } else if (mode === "create") {
    // ---- My Idea: parent's idea, child from profile ----
    const child = intendedRequest.child;
    if (!child.name || child.name === t("child_fallback_name")) {
      showToast(t("alert_add_child"), "error");
      generationInProgress = false;
      return;
    }
    const rawIdea = intendedRequest.createIdea.trim();
    if (!rawIdea) {
      showToast(t("alert_add_idea"), "error");
      generationInProgress = false;
      return;
    }

    if (!isClientInputSafe(rawIdea)) {
      showSafetyMessage();
      generationInProgress = false;
      return;
    }
    const storyLength = intendedRequest.createLength;
    const baseInterests = child.interests?.length
      ? child.interests.join(", ")
      : rawIdea;
    const interests = enrichInterestsWithContext(baseInterests, child);
    const seriesContext = buildSeriesContinuationContext(child.name, state.cachedSeries);

    payload = {
      name: formatName(child.name),
      age: String(child.age || 5),
      interests,
      length: storyLength,
      mode: "custom",
      storyType: "custom",
      language: requestToken.language, dialect: requestToken.language,
      customIdea: rawIdea,
      seriesContext: seriesContext || undefined,
      appearance: [child.appearance, appearancePrompt(child.appearanceProfile)].filter(Boolean).join("; ") || undefined,
      personalWorld: buildPersonalWorld(child),
    };
    buttonId = "generateCreateBtn";
  } else {
    generationInProgress = false;
    return;
  }

  // Save theme for continuity hint on next session
  // Commit continuity hints only after a successful story.

  // Phase 4: inject adaptive intelligence fields — device local time for bedtime-aware pacing
  payload.bedtimeHour = new Date().getHours();
  payload.dyslexiaFriendly = isDyslexiaModeEnabled();
  payload.neurodivergentFriendly = isNeuroModeEnabled();
  payload.dyslexiaMode = payload.dyslexiaFriendly;
  payload.neurodivergentMode = payload.neurodivergentFriendly;
  payload.accessibilityPreferences = {
    dyslexia: payload.dyslexiaFriendly,
    neurodivergent: payload.neurodivergentFriendly,
    dyslexiaMode: payload.dyslexiaFriendly,
    neurodivergentMode: payload.neurodivergentFriendly,
  };
  const activeChildForRequest = everlastingChild || intendedRequest.child;
  payload.includeClassicTales = state.includeClassicTales !== false
    && activeChildForRequest?.includeClassicTales !== false;
  if (activeChildForRequest?.id && input?.everlastingStory !== true) payload.childId = activeChildForRequest.id;
  if (input?.everlastingStory === true) payload.includeClassicTales = false;
  // Only an explicit Everlasting request may enter the durable chapter
  // pipeline.  Hero/Magic Adventure requests can carry ordinary series
  // context, but must never be promoted to Everlasting merely because they
  // use the hero mode or have a continuation summary.
  payload.everlastingStory = Boolean(payload.everlastingStory || input?.everlastingStory === true);
  }
  if (!storyLocaleGuard.isCurrent(requestToken)) { showToast(t("story_language_changed_retry"), "info"); return; }

  // ---- Shared AI generation flow ----
  const button = $(buttonId);
  const originalText = button?.textContent || "";

  if (button) {
    button.disabled = true;
    button.textContent = t("creating_btn");
  }

  try {
    // Block if not enough teddies (frontend UX, backend is source of truth)
    if (teddyCount !== null && teddyCount === 0 && input?.everlastingStory !== true && !intendedRequest.body) {
      throw createStoryRequestError("STORY_CREDITS_REQUIRED");
    }
    // All modes hit the AI pipeline when online.
    // Network failures fail closed after the bounded retry policy.
    // Job-based flow: POST returns a jobId immediately, we poll until done.
    // If the phone sleeps mid-poll, visibilitychange resumes it automatically.
    //
    // Auto-retry: transient server errors (5xx, network blip, cold-start 503)
    // are retried up to 2 times with a short delay before ever reaching the
    // bounded retry. This makes transient single-server hiccups invisible to users.
    if (!intendedRequest.body) {
    payload.safetyPreferences = state.storySensitivity;
    if (input?.everlastingStory === true) {
      payload.safetyPreferences = { gentleOnly: state.storySensitivity?.gentleOnly === true, avoidTopics: [...new Set((Array.isArray(state.storySensitivity?.avoidTopics) ? state.storySensitivity.avoidTopics : []).map(topic => String(topic).slice(0,40)))].slice(0,12) };
      payload = { ...buildEverlastingApiPayload({ request: payload, child: { ...everlastingChild, name: payload.name }, language: requestToken.language, accessibilityPreferences: everlastingAccessibility }), bedtimeHour: payload.bedtimeHour, safetyPreferences: payload.safetyPreferences };
    }
    payload.idempotencyKey = crypto.randomUUID();
    intendedRequest.payload = payload;
    intendedRequest.buttonId = buttonId;
    intendedRequest.body = JSON.stringify(payload);
    }
    pendingStoryRequest = intendedRequest;
    const idempotencyKey = payload.idempotencyKey;
    try { localStorage.setItem("dt-active-story-idempotency", idempotencyKey); } catch {}
    let initResponse;
    let initLastError;
    let refreshedAfter401 = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await new Promise(r => setTimeout(r, 2500));
      if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
      if (!storyLocaleGuard.isCurrent(requestToken)) throw Object.assign(createStoryRequestError("STORY_AUTH_REQUIRED"), { storyStale: true });
      try {
        initResponse = await fetchWithTimeout(`${API_BASE}/generate`, {
          method: "POST",
          headers: generationHeaders,
          body: intendedRequest.body,
        }, 195000);
        if (initResponse.status === 401) {
          const rejection = storyRequestErrorFromResponse(401, await initResponse.json().catch(() => ({})));
          if (refreshedAfter401) throw rejection;
          refreshedAfter401 = true;
          // Refresh is bounded and must succeed before the sole 401 retry.
          try {
            generationHeaders = await buildAuthenticatedJsonHeaders({ requireAuth: true, requiredAppCheck: true, forceRefresh: true });
          } catch (refreshError) {
            refreshError.confirmedRejection = true;
            throw refreshError;
          }
          if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
          if (!storyLocaleGuard.isCurrent(requestToken)) throw createStoryRequestError("STORY_AUTH_REQUIRED");
          initResponse = await fetchWithTimeout(`${API_BASE}/generate`, {
            method: "POST", headers: generationHeaders, body: intendedRequest.body,
          }, 195000);
          if (initResponse.status === 401) throw storyRequestErrorFromResponse(401, await initResponse.json().catch(() => ({})));
        }
        // Only retry on 5xx (server problems). 4xx are definitive — stop immediately.
        if (initResponse.status < 500) break;
        initLastError = new Error(`Server error (${initResponse.status})`);
      } catch (fetchErr) {
        // Never retry missing credentials, failed refresh or an offline device.
        if (fetchErr.code?.startsWith("STORY_") && !["STORY_NETWORK_ERROR", "STORY_TIMEOUT"].includes(fetchErr.code)) throw fetchErr;
        if (fetchErr.name === "AbortError") throw fetchErr;
        if (navigator.onLine === false) throw createStoryRequestError("STORY_OFFLINE");
        initLastError = fetchErr;
        initResponse = null;
      }
    }

    if (!initResponse) throw initLastError || new Error("Story server unreachable");

    if (!initResponse.ok) {
      const errorData = await initResponse.json().catch(() => ({}));
      if (errorData?.unsafe) {
        pendingStoryRequest = null;
        intendedRequest.body = null;
        try { localStorage.removeItem("dt-active-story-idempotency"); } catch {}
        if (button) { button.disabled = false; button.textContent = originalText; }
        generationInProgress = false;
        showSafetyMessage();
        return;
      }
      const rejection = storyRequestErrorFromResponse(initResponse.status, errorData);
      if (rejection.code === "STORY_CREDITS_REQUIRED") {
        teddyCount = 0;
        updateTeddyCounterUI();
      }
      throw rejection;
    }

    const initData = await initResponse.json();
    if (initData?.fallback) {
      throw new Error("AI story generation unavailable");
    }

    // Save jobId so phone-sleep resume works
    const jobId = initData?.jobId;
    if (!jobId) throw new Error("No jobId returned from server");
    localStorage.setItem("dt-pending-job", jobId);
    localStorage.setItem("dt-pending-job-context", JSON.stringify({ jobId, idempotencyKey, uid: requestToken.uid, token: requestToken, childId: payload.childId, child: { id: payload.childId, name: payload.name, age: payload.age }, request: payload, childName: payload.name, mode }));

    // Poll until done (up to 5 minutes, 3s intervals)
    const data = await pollJob(jobId, 5 * 60 * 1000, requestToken.uid);
    if (localStorage.getItem("dt-pending-job") !== jobId) return;
    localStorage.removeItem("dt-pending-job");

    if (data?.fallback) {
      throw new Error("AI story generation unavailable");
    }

    // Track whether this story was generated using a one-off credit so the
    // reading mode can hide the continuation button (subscription-only feature)
    state.currentStoryIsOneoff = data?.consumed === "oneOff";

    // After successful story, refresh teddy state (with sparkle)
    refreshTeddyState(true);

    const prepared = await prepareGeneratedStory(data, { ...requestToken, childName: payload.name });
    if (!prepared) return;
    const story = applyDialectToText(prepared.text, prepared.language);
    const title = applyDialectToText(prepared.title, prepared.language);

    const storyChildName = payload.name;
    const storyChildObj = state.cachedChildren.find(c => c.id === payload.childId) || { id: payload.childId, name: payload.name, age: payload.age };
    // Preserve the requested mode for the reader and reveal component. Losing
    // this metadata made Sleepy stories behave like random stories and also
    // erased Everlasting-specific continuation state in the reader context.
    const storyMode = input?.everlastingStory === true
      ? "everlasting"
      : mode === "sleepy"
        ? "sleepy"
        : (mode === "create" || mode === "hero")
          ? "hero"
          : mode === "long-surprise"
            ? "adventure"
            : "random";
    const storyAgeBand = data?.ageBand || state.currentStoryAgeBand || "";
    displayStory(title, story, { childName: storyChildName, mode: storyMode, ageBand: storyAgeBand, language: prepared.language, sourceEntry: prepared.sourceEntry, usedSeed: data.usedSeed, _keepOneoffFlag: true });

    if (input?.everlastingStory === true && payload.childId) {
      const nextThread = updateEverlastingThreadFromResult({
        previous: state.cachedEverlastingThreads?.[payload.childId],
        request: payload,
        result: data,
        child: storyChildObj,
      });
      await saveEverlastingThread(payload.childId, nextThread, { authoritative: Boolean(data.everlastingThread) });
    }

    // Generated stories remain pending until the parent explicitly taps Save to Library.

    // Clear create idea input after generation
    if (mode === "create" || mode === "hero") {
      const ideaInput = $("createIdea");
      if (ideaInput) ideaInput.value = "";
    }

    // Count this story against the current access limit
    if (story) {
      recordStoryUsed();
    }

    try {
      localStorage.removeItem("dt-active-story-idempotency");
      const theme = payload.customIdea || payload.dayBeats || payload.interests || mode;
      if (theme && theme !== mode) localStorage.setItem("dt-lastTheme", String(theme).slice(0, 60));
    } catch {}
    pendingStoryRequest = null;
    if (input?._clearContinuationOnSuccess) clearContinuationFromFirestore();

    // Navigation is handled by displayStory → enterReadingMode()

    dismissStoryRequestNotice();
    enterReadingMode();
  } catch (error) {
    try { localStorage.removeItem("dt-pending-job"); } catch {}
    if (error.confirmedRejection) {
      pendingStoryRequest = null;
      intendedRequest.body = null;
      try { localStorage.removeItem("dt-active-story-idempotency"); } catch {}
    }
    if (error.storyStale || !storyLocaleGuard.isCurrent(requestToken)) { showToast(t("story_language_changed_retry"), "info"); return; }

    // A story app must not strand a child at the home screen after the paid
    // generation request has failed. Quality-gate failures are already
    // refunded by the worker; transport/timeouts consume no credit. Present a
    // safe local story only for those failure classes, never for auth, App
    // Check, or insufficient-credit errors. This is deliberately outside the
    // AI quality claim and is tagged as an emergency response for telemetry.
    const canUseEmergencyStory = error?.diagnosticCode === "QUALITY_GATE_FAILED"
      || error?.code === "STORY_TIMEOUT"
      || error?.code === "STORY_NETWORK_ERROR"
      || (error?.code === "STORY_REQUEST_FAILED" && !error?.confirmedRejection);
    if (canUseEmergencyStory && payload?.name) {
      const emergencyText = buildSafeProceduralQuickStory({
        name: payload.name,
        customIdea: payload.customIdea || payload.childWish || payload.coreDream || "a gentle bedtime adventure",
        interests: payload.interests || [],
      }, null, []);
      const emergencyTitle = t("story_for", { name: formatName(payload.name) });
      displayStory(emergencyTitle, emergencyText, {
        childName: payload.name,
        mode: input?.everlastingStory === true ? "everlasting" : "random",
        ageBand: state.currentStoryAgeBand || "",
        language: requestToken.language,
        _emergencyStory: true,
      });
      dismissStoryRequestNotice();
      enterReadingMode();
      requestFailure = null;
      return;
    }
    console.warn("AI generation failed; actionable error notice will be shown.", error);
    requestFailure = error;
    return;
  } finally {
    if (button) {
      button.disabled = false;
      button.textContent = originalText;
    }
    generationInProgress = false;
  }
  } catch (err) {
    console.error("Generation failed:", err);
    requestFailure = err;
  } finally {
    const elapsed = Date.now() - startTime;
    const minDuration = 700;

    if (elapsed < minDuration) {
      await new Promise((r) => setTimeout(r, minDuration - elapsed));
    }

    hideLoading();
    setGeneratingState(false);
    // The inner try/finally already clears this on the happy path, but if a
    // throw escapes between `generationInProgress = true` and the inner try,
    // the flag stays stuck and every subsequent click silently returns at the
    // top guard. Always clear it here so the UI can never permanently jam.
    generationInProgress = false;
    try { localStorage.removeItem("dt-pending-job"); } catch {}
    if (requestFailure) {
      // Failures are actionable only after the overlay and busy guards clear.
      lastGenerationTime = 0;
      showStoryRequestNotice(requestFailure, retryIntendedRequest);
    }
  }
}

// =============================================================================
// Bonus story auto-save — drain pre-cached stories into the user's library
// =============================================================================

/** Save one bonus story entry (from the offline cache) into the Firestore library. */
async function saveBonusStoryEntry(entry) {
  if (!state.currentUser || entry?.uid !== state.currentUser.uid || !entry?.childName || !entry?.text) return;
  const child = state.cachedChildren.find((c) => c.name === entry.childName);
  if (!child) return;
  const saved = await saveStoryToLibrary({
    childName: entry.childName,
    title: entry.title || t("story_for", { name: entry.childName }),
    text: entry.text,
    mode: entry.mode || "random",
    language: storedStoryLanguage(entry) || "en-GB",
  });
  if (saved) {
    const msg = t("bonus_story_saved", { name: entry.childName });
    const toast = document.createElement("div");
    toast.style.cssText =
      "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);" +
      "background:rgba(30,20,60,0.95);color:#fff;border:1px solid rgba(123,97,255,0.4);" +
      "border-radius:20px;padding:10px 20px;font-size:13px;font-weight:600;" +
      "z-index:9999;white-space:nowrap;box-shadow:0 4px 20px rgba(0,0,0,0.4);";
    toast.textContent = msg;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }
}

/**
 * Drain any stories already sitting in IndexedDB into the library,
 * then wire up the real-time hook so future background generations save immediately.
 */
async function autoSaveCachedToLibrary() {
  if (!window.StoryCache || !state.currentUser || !state.cachedChildren.length) return;

  // Wire up the real-time hook: every future background-generated story
  // fires saveBonusStoryEntry the moment it's written to IndexedDB.
  window.StoryCache.onBonusStory = (entry) => saveBonusStoryEntry(entry);

  // Also drain any stories that were pre-generated in a previous session
  try {
    const existing = await window.StoryCache.listAllUnused();
    for (const entry of existing) {
      const claimed = await window.StoryCache.claimCachedStory(entry.childName, entry.mode, storedStoryLanguage(entry) || "en-GB", state.currentUser.uid);
      if (claimed) await saveBonusStoryEntry(claimed);
    }
    window.StoryCache.updateOfflineIndicator();
  } catch (err) {
    console.warn("[autoSaveCached] drain failed:", err);
  }
}

// =============================================================================
// Auth State Observer
// =============================================================================

function beginFromIntro() {
  try { localStorage.setItem("dt-intro-seen", "1"); } catch {}
  navigateTo("language");
}
window.beginFromIntro = beginFromIntro;

onAuthStateChanged(auth, async (user) => {
  await authReady;
  state.startupState = "loading";
  if (user) {
    state.currentUser = user;
    void flushPendingGooglePlayPurchases();
    const offlineLibrary = await window.OfflineLibrary?.hydrate?.(user.uid);
    if (Array.isArray(offlineLibrary) && offlineLibrary.length) {
      state.cachedLibrary = offlineLibrary;
      state.startupState = "offline-cache-ready";
      renderLibrary();
    }
    // Auth success must never wait on Firestore or onboarding data.
    // Show the app immediately, then refine the destination when profile data arrives.
    navigateTo("home");
    try {
      // Unified startup fetch: get the user document once and pass it around
      const userDocRef = doc(db, "users", user.uid);
      const firestoreTimeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("Firestore profile read timed out")), 5000)
      );
      const userSnap = await Promise.race([getDoc(userDocRef), firestoreTimeout]);
      state.startupState = "online-ready";

      // Language is the first onboarding choice after registration. Do not
      // place a welcome or intro screen in front of this required choice.
      const profileNeedsLanguage = !userSnap.exists() || userSnap.data()?.language === null;
      if (profileNeedsLanguage) {
        navigateTo("language");
        return;
      }

      // Show the welcome screen only for legacy profiles that have not yet
      // acknowledged it and already have a language preference.
      if (await showWelcomeScreenIfNeeded(user, userSnap)) return;

      const { isNewUser } = await loadUserProfile(userSnap);
      if (isNewUser) {
        // Show one-time intro on very first launch, then language picker
        const introSeen = localStorage.getItem("dt-intro-seen") === "1";
        if (!introSeen) {
          navigateTo("intro");
        } else {
          navigateTo("language");
        }
        return;
      }
      // Load children in background using the existing snapshot
      await loadChildren(userSnap);
      await window.OfflineLibrary?.sync?.(user.uid, state.cachedLibrary);
    } catch (err) {
      console.error("[Auth] Post-login setup failed:", err);
      state.startupState = (Array.isArray(offlineLibrary) && offlineLibrary.length) ? "offline-cache-ready" : "profile-unavailable";
      showToast(t("account_partial_load"), "info");
    }
    checkReturnUser();
    trackEvent("app_opened");

    // After a 99p one-off payment Stripe redirects back with ?paid=oneoff.
    // Take the user straight to the story wizard so they can generate immediately.
    if (new URLSearchParams(window.location.search).get("paid") === "oneoff") {
      history.replaceState(null, "", window.location.pathname);
      setTimeout(() => {
        showToast(`${t("guest_payment_confirmed")}! ${t("guest_create")}`, "success");
        navigateTo("create");
      }, 600);
    }

    // Second-session retention metric — fires once per user on their return visit
    if (localStorage.getItem("dt-first-story") && !localStorage.getItem("dt-returned-once")) {
      localStorage.setItem("dt-returned-once", "1");
      trackEvent("user_returned");
    }
    // Start background cache fill once children are loaded, with a delay to prioritize UI
    if (window.StoryCache) {
      setTimeout(() => {
        window.StoryCache.pruneOldEntries();
        window.StoryCache.scheduleBackgroundFill(
          state.cachedChildren,
          () => state.currentUser?.getIdToken(),
          getCurrentLanguage()
        );
      }, 3000);
    }
    refreshTeddyState();
  } else {
    state.currentUser = null;
    state.startupState = "signed-out";
    state.cachedChildren = [];
    state.cachedStreaks = {};
    state.cachedLibrary = [];
    state.cachedSeries = {};
    state.cachedTrial = null;
    navigateTo('auth');

    const csFromUrl = getGuestCheckoutSessionFromUrl();
    const csFromStorage = localStorage.getItem("dt-guest-oneoff-cs");
    const sessionId = csFromUrl || csFromStorage;
    if (sessionId) {
      state.guestOneoffSessionId = sessionId;
      localStorage.setItem("dt-guest-oneoff-cs", sessionId);
      if (csFromUrl) {
        history.replaceState(null, "", window.location.pathname);
      }
      setTimeout(() => {
        showToast(`${t("guest_payment_confirmed")}. ${t("guest_create")}.`, "success");
        openGuestOneoffPrompt(sessionId);
      }, 250);
    }
  }
});

window.addEventListener("online", () => { void flushPendingGooglePlayPurchases(); });

// Reading mode events
setupReadingModeEvents();

// Native Android back button: close the deepest open surface first, then move
// back through app pages, and only exit when already at the home screen.
window.SaintAngelsNative?.setBackHandler?.(() => {
  if (isReadingModeOpen()) return exitReadingMode();
  if (state.currentPage === "story") return closeStoryCard();
  if (state.currentPage && state.currentPage !== "home" && state.currentPage !== "auth") {
    return navigateTo(state.previousPage || "home");
  }
  window.Capacitor?.Plugins?.App?.exitApp?.();
});

// Library child filter — when user changes selected child from library page
const childSelectEl = $("childSelect");
if (childSelectEl) {
  childSelectEl.addEventListener("change", () => {
    state.selectedChildIndex = Number(childSelectEl.value) || 0;
    renderLibrary();
  });
}

const dialectBritishBtn = $("dialectBritishBtn");
if (dialectBritishBtn) {
  dialectBritishBtn.addEventListener("click", () => saveStoryDialect(DIALECT_BRITISH));
}

const dialectAmericanBtn = $("dialectAmericanBtn");
if (dialectAmericanBtn) {
  dialectAmericanBtn.addEventListener("click", () => saveStoryDialect(DIALECT_AMERICAN));
}

// Global function references (also used by data-action delegator below)
window.navigateTo = navigateTo;
window.closeStoryCard = closeStoryCard;
window.handleGenerate = handleGenerate;
window.handleSubscribe = handleSubscribe;
window.showUpsell = showUpsell;
window.buyOneStory = () => handleSubscribe("oneoff");
window.buyOneStoryFromAuth = () => {
  openGuestOneoffPrompt("dev_test_oneoff");
};
window.buyPremium = () => handleSubscribe("subscription");
window.buyPack   = () => handleSubscribe("pack");
window.restorePurchases = () => window.restoreGooglePlayPurchases?.();

const _subBtn = $("subscribeBtn");
if (_subBtn) _subBtn.addEventListener("click", () => handleSubscribe("subscription"));
const _oneOffBtn = $("oneOffBtn");
if (_oneOffBtn) _oneOffBtn.addEventListener("click", () => handleSubscribe("oneoff"));

// Wire cross-module callbacks now that all functions are defined.
configureLibrary({ displayStory, enterReadingMode, translateStory: requestStoryTranslation });
configureStreaks({ generateKeepsake });
configureChildren({
  updateHomeChildCard,
  updateStreakDisplay,
  renderLibrary,
  renderChildrenList,
  renderDialectControls,
  ensureTrialInitialised,
  renderTrialState,
  normalizeDialect,
  getHeaders: buildAuthenticatedJsonHeaders,
  apiBase: API_BASE,
});

// Story card click handlers — cards are rendered dynamically by JS, no data-action available
document.querySelector(".card-purple")?.addEventListener("click", () => handleGenerate("medium-surprise"));
document.querySelector(".card-pink")?.addEventListener("click", () => handleGenerate("long-surprise"));
document.querySelector(".card-teal")?.addEventListener("click", () => openCreatePage("medium"));
window.signup = signup;
window.login = login;
window.logout = authLogout;
window.resetPassword        = resetPassword;
window.deleteAccount        = deleteAccount;
window.closeDeleteModal     = closeDeleteModal;
window.confirmDeleteAccount = confirmDeleteAccount;
window.saveChild = saveChild;
window.cancelEditChild = cancelEditChild;
window.enterReadingMode = enterReadingMode;
window.saveCurrentStoryToLibrary = saveCurrentStoryToLibrary;
window.openCreatePage = openCreatePage;

// Prevent native form submission on the auth form (onsubmit="return false" removed for CSP).
document.getElementById("authForm")?.addEventListener("submit", (e) => e.preventDefault());

// =============================================================================
// Global click delegator — replaces all onclick= attributes (CSP hardening).
// HTML elements use data-action="fnName" and data-arg="value" instead.
// =============================================================================

document.addEventListener("click", (e) => {
  const everlastingWorld = e.target.closest(".everlasting-world-choice");
  if (everlastingWorld) {
    _everlastingSetupWorld = everlastingWorld.dataset.world || "toyland";
    document.querySelectorAll(".everlasting-world-choice").forEach((button) => {
      const selected = button === everlastingWorld;
      button.classList.toggle("selected", selected);
      button.setAttribute("aria-pressed", String(selected));
    });
    return;
  }
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const action = btn.dataset.action;
  const arg    = btn.dataset.arg;

  const dispatch = {
    navigate:                 () => navigateTo(arg),
    signup,
    login,
    sendPhoneCode,
    verifyPhoneCode,
    logout:                   authLogout,
    resetPassword,
    buyOneStoryFromAuth:      window.buyOneStoryFromAuth,
    beginFromIntro,
    wizardNext:               () => wizardNext(Number(arg)),
    wizardSelectGender:       () => wizardSelectGender(btn),
    wizardToggleChip:         () => wizardToggleChip(btn),
    wizardFinish,
    buyPremium:               window.buyPremium,
    buyOneStory:              window.buyOneStory,
    buyPack:                  window.buyPack,
    restorePurchases:         window.restorePurchases,
    handleGenerate:           () => handleGenerate(arg),
    handleSubscribe:          () => handleSubscribe(arg),
    startCustomStory:         window.startCustomStory,
    startFeeling:             () => window.startFeeling(arg),
    startWorld:               () => window.startWorld(arg),
    closeEverlastingSetup:    window.closeEverlastingSetup,
    confirmEverlastingSetup:  window.confirmEverlastingSetup,
    skipChildProfile:         window.skipChildProfile,
    saveChild,
    cancelEditChild,
    deleteAccount,
    closeDeleteModal,
    confirmDeleteAccount,
    closePaywall:             window.closePaywall,
    closeStoryCard,
    enterReadingMode,
    saveCurrentStoryToLibrary,
    closeFamilyMagicModal:    window.closeFamilyMagicModal,
    addFamilyMember:          window.addFamilyMember,
    toggleFmComfortItem:      () => window.toggleFmComfortItem(btn),
    saveFamilyMagicSetup:     window.saveFamilyMagicSetup,
    continueLastStory:        continueLastStory,
  };

  const fn = dispatch[action];
  if (typeof fn === "function") fn();
});

// =============================================================================
// Language selection screen handlers
// =============================================================================

let selectedOnboardingLang = null;

// Onboarding grid (pageLanguage)
const langGrid = $("langGrid");
if (langGrid) {
  langGrid.addEventListener("click", (e) => {
    const btn = e.target.closest(".lang-btn[data-lang]");
    if (!btn) return;
    langGrid.querySelectorAll(".lang-btn").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");
    selectedOnboardingLang = btn.dataset.lang;
    setCurrentLanguage(selectedOnboardingLang);
    const continueBtn = $("langContinueBtn");
    if (continueBtn) continueBtn.disabled = false;
  });
}

const langContinueBtn = $("langContinueBtn");
if (langContinueBtn) {
  langContinueBtn.addEventListener("click", async () => {
    if (!selectedOnboardingLang) return;

    setCurrentLanguage(selectedOnboardingLang);

    try { localStorage.setItem(LS_LANG_KEY, selectedOnboardingLang); } catch {}
    if (selectedOnboardingLang === "en-US") state.cachedDialect = "en-US";
    else state.cachedDialect = "en-GB";
    applyUILanguage();
    renderStoryCards();
    refreshDynamicLabels();
    await saveLanguageToFirestore(selectedOnboardingLang);
    await setDoc(doc(db, "users", state.currentUser.uid), { welcomeShown: true }, { merge: true });
    await loadChildren();
    trackEvent("onboarding_language_selected", { lang: selectedOnboardingLang });
    // New users with no children → show the wizard; returning users → home
    const wizardDone = localStorage.getItem("dt-wizard-done") === "1";
    if (!wizardDone && state.cachedChildren.length === 0) {
      navigateTo("wizard");
    } else {
      navigateTo("home");
      if (window.StoryCache) {
        window.StoryCache.scheduleBackgroundFill(
          state.cachedChildren,
          () => state.currentUser?.getIdToken(),
          getCurrentLanguage(),
          getAppCheckToken
        );
      }
    }
  });
}

// Settings language grid
const settingsLangGrid = $("settingsLangGrid");
if (settingsLangGrid) {
  settingsLangGrid.addEventListener("click", async (e) => {
    const btn = e.target.closest(".lang-btn[data-lang]");
    if (!btn) return;
    const langCode = btn.dataset.lang;
    settingsLangGrid.querySelectorAll(".lang-btn").forEach((b) => b.classList.remove("selected"));
    btn.classList.add("selected");

    setCurrentLanguage(langCode);

    try { localStorage.setItem(LS_LANG_KEY, langCode); } catch {}
    if (langCode === "en-US") state.cachedDialect = "en-US";
    else state.cachedDialect = "en-GB";
    applyUILanguage();
    renderStoryCards();
    refreshDynamicLabels();
    await saveLanguageToFirestore(langCode);
  });
}

// =============================================================================
// Bedtime Push Notifications — Web Push API with VAPID
// =============================================================================

const NOTIF_STORAGE_KEY = "dt-notif-prefs";

function getNotifPrefs() {
  try { return JSON.parse(localStorage.getItem(NOTIF_STORAGE_KEY) || "null"); } catch { return null; }
}
function saveNotifPrefs(prefs) {
  try { localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(prefs)); } catch {}
}

async function requestNotificationPermission() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return "unsupported";
  const permission = await Notification.requestPermission();
  return permission;
}

async function subscribeToNotifications(time = "19:30") {
  const permission = await requestNotificationPermission();
  if (permission !== "granted") {
    showToast(t(permission === "unsupported" ? "notifications_unsupported" : "notifications_blocked"), "info");
    updateNotifUI();
    return false;
  }

  saveNotifPrefs({ enabled: true, time });
  updateNotifUI();
  showToast(t("bedtime_reminders_set", { time }), "success");
  return true;
}

function unsubscribeFromNotifications() {
  saveNotifPrefs({ enabled: false });
  updateNotifUI();
  showToast(t("bedtime_reminders_off"), "info");
}

function updateNotifUI() {
  const toggle = document.getElementById("notifToggle");
  const timeRow = document.getElementById("notifTimeRow");
  const timeInput = document.getElementById("notifTime");
  if (!toggle) return;
  const prefs = getNotifPrefs();
  const enabled = !!(prefs?.enabled);
  toggle.checked = enabled;
  if (timeRow) timeRow.classList.toggle("hidden", !enabled);
  if (timeInput && prefs?.time) timeInput.value = prefs.time;
}

// Schedule local notification via service worker message
function scheduleLocalBedtimeNotification(childName, time) {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.ready.then(reg => {
    const [hours, minutes] = (time || "19:30").split(":").map(Number);
    const now = new Date();
    const target = new Date();
    target.setHours(hours, minutes, 0, 0);
    if (target <= now) target.setDate(target.getDate() + 1);
    const delayMs = target - now;
    const name = childName && childName !== t("child_fallback_name") ? childName : t("your_little_one");
    reg.active?.postMessage({
      type: "SCHEDULE_NOTIFICATION",
      language: getCurrentLanguage(),
      delayMs,
      title: t("static_brand_name"),
      body: t("bedtime_notification_body", { name }),
      tag: "dt-bedtime-reminder",
    });
  }).catch(() => {});
}

// Wire notification settings UI
const notifToggle = document.getElementById("notifToggle");
const notifTimeInput = document.getElementById("notifTime");
if (notifToggle) {
  updateNotifUI();
  notifToggle.addEventListener("change", async () => {
    if (notifToggle.checked) {
      const time = notifTimeInput?.value || "19:30";
      const ok = await subscribeToNotifications(time);
      if (ok) {
        const child = getSelectedChild();
        scheduleLocalBedtimeNotification(child?.name, time);
      }
    } else {
      unsubscribeFromNotifications();
    }
  });
}
if (notifTimeInput) {
  notifTimeInput.addEventListener("change", () => {
    const prefs = getNotifPrefs();
    if (prefs?.enabled) {
      const time = notifTimeInput.value;
      saveNotifPrefs({ ...prefs, time });
      const child = getSelectedChild();
      scheduleLocalBedtimeNotification(child?.name, time);
      showToast(t("bedtime_reminder_updated", { time }), "success");
    }
  });
}

const shareAnonymousThemesToggle = document.getElementById("shareAnonymousThemesToggle");
if (shareAnonymousThemesToggle) {
  shareAnonymousThemesToggle.addEventListener("change", async () => {
    const enabled = shareAnonymousThemesToggle.checked;
    state.shareAnonymousThemes = enabled;
    if (!state.currentUser) return;
    try {
      await updateDoc(doc(db, "users", state.currentUser.uid), { shareAnonymousThemes: enabled });
      showToast(t(enabled ? "anonymous_themes_enabled" : "anonymous_themes_disabled"), "success");
    } catch (error) {
      state.shareAnonymousThemes = !enabled;
      shareAnonymousThemesToggle.checked = !enabled;
      showToast(t("privacy_setting_save_failed"), "error");
    }
  });
}

const classicTalesToggle = document.getElementById("classicTalesToggle");
if (classicTalesToggle) {
  classicTalesToggle.addEventListener("change", async () => {
    const enabled = classicTalesToggle.checked;
    const previous = state.includeClassicTales !== false;
    state.includeClassicTales = enabled;
    try {
      if (state.currentUser) {
        await updateDoc(doc(db, "users", state.currentUser.uid), { includeClassicTales: enabled });
      }
      showToast(t(enabled ? "classic_tales_enabled" : "classic_tales_disabled"), "success");
    } catch (error) {
      state.includeClassicTales = previous;
      classicTalesToggle.checked = previous;
      showToast(t("classic_tales_save_failed"), "error");
    }
  });
}

const gentleOnlyToggle = document.getElementById("gentleOnlyToggle");
const avoidTopicsInput = document.getElementById("avoidTopicsInput");
async function saveStorySensitivity() {
  const avoidTopics = String(avoidTopicsInput?.value || "")
    .split(",")
    .map((topic) => topic.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 12);
  state.storySensitivity = { avoidTopics, gentleOnly: gentleOnlyToggle?.checked === true };
  if (!state.currentUser) return;
  try {
    await updateDoc(doc(db, "users", state.currentUser.uid), { storySensitivity: state.storySensitivity });
    showToast(t("story_sensitivity_saved"), "success");
  } catch (error) {
    console.error("Story sensitivity save failed:", error);
    showToast(t("story_sensitivity_save_failed"), "error");
  }
}
gentleOnlyToggle?.addEventListener("change", saveStorySensitivity);
avoidTopicsInput?.addEventListener("change", saveStorySensitivity);

// =============================================================================
// Idle / visibility recovery — prevents stuck loading state after phone sleep
// =============================================================================

// _generationStartedAt is set inside handleGenerate() at the moment generation begins.
let _generationStartedAt = 0;

// When the user returns to the app after a long absence (e.g. putting child to bed),
// if the loading spinner is still showing and it's been over 2 minutes, reset cleanly
// and leave the user exactly where they were so they can simply tap again.
// NOTE: if dt-pending-job is set, the polling resume handler (above) will collect
// the finished story — don't clear state here or the story will never appear.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  if (!generationInProgress) return;
  if (localStorage.getItem("dt-pending-job")) return; // polling resume handler will take over
  const elapsed = Date.now() - _generationStartedAt;
  if (elapsed > 120000) {
    generationInProgress = false;
    document.body.style.overflow = "";
    document.getElementById("story-loading")?.classList.add("hidden");
    // Small soft message so the parent knows what happened — no navigation
    const toast = document.createElement("div");
    toast.style.cssText =
      "position:fixed;bottom:80px;left:50%;transform:translateX(-50%);" +
      "background:rgba(30,20,60,0.95);color:#fff;border:1px solid rgba(123,97,255,0.4);" +
      "border-radius:20px;padding:10px 20px;font-size:13px;font-weight:600;" +
      "z-index:9999;white-space:nowrap;box-shadow:0 4px 20px rgba(0,0,0,0.4);";
    toast.textContent = t("ready_to_tap");
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 4000);
  }
});

// =============================================================================
// Wizard live-validation (enable Next button as user types)
// =============================================================================

const wizardNameInput = $("wizardName");
if (wizardNameInput) {
  wizardNameInput.addEventListener("input", () => {
    const btn = $("wizardNext1");
    if (btn) btn.disabled = wizardNameInput.value.trim().length < 1;
  });
  wizardNameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && wizardNameInput.value.trim()) wizardNext(1);
  });
}

const wizardAgeInput = $("wizardAge");
if (wizardAgeInput) {
  wizardAgeInput.addEventListener("input", () => {
    const age = parseInt(wizardAgeInput.value || "0");
    const genderSelected = !!document.querySelector(".wizard-gender-btn.selected");
    const btn = $("wizardNext2");
    if (btn) btn.disabled = !(age >= 1 && age <= 18 && genderSelected);
  });
}

// =============================================================================
// Production performance hooks
// =============================================================================

if ("serviceWorker" in navigator) {
  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
      console.log("[SW] registered", registration.scope, registration.active?.scriptURL);
      const pill = $("offlineReadyPill");
      if (pill) {
        pill.dataset.i18n = "app_ready";
        pill.textContent = t("app_ready");
        pill.classList.add("visible");
        setTimeout(() => pill.classList.remove("visible"), 3000);
      }

      if (registration.waiting) {
        registration.waiting.postMessage({ type: "SKIP_WAITING" });
      }

      const wireWorker = (worker) => {
        if (!worker) return;
        worker.addEventListener("statechange", () => {
          if (worker.state === "installed") {
            worker.postMessage({ type: "SKIP_WAITING" });
          }
        });
      };

      if (registration.installing) {
        wireWorker(registration.installing);
      }

      registration.addEventListener("updatefound", () => {
        wireWorker(registration.installing);
      });

      await registration.update();

      // navigator.serviceWorker.addEventListener("controllerchange", () => {
      //   console.log("[SW] controller changed, reloading page");
      //   window.location.reload();
      // });
    } catch (error) {
      console.warn("[SW] registration failed", error);
    }
  });
}

function runNonCriticalWork() {
  if (typeof window.initAnalytics === "function") {
    window.initAnalytics();
  }
  if (typeof window.initBackgroundCache === "function") {
    window.initBackgroundCache();
  }
}

if ("requestIdleCallback" in window) {
  requestIdleCallback(runNonCriticalWork, { timeout: 2000 });
} else {
  setTimeout(runNonCriticalWork, 2000);
}

// =============================================================================
// Paywall helpers
// =============================================================================

window.openPaywall = function () {
  const modal = document.getElementById("paywall");
  if (modal) modal.classList.remove("hidden");
};

window.closePaywall = function () {
  const modal = document.getElementById("paywall");
  if (modal) modal.classList.add("hidden");
};

// =============================================================================
// Loading overlay recovery — handles back-navigation and tab-switch edge cases
// =============================================================================

window.addEventListener("pageshow", (e) => {
  if (e.persisted && !generationInProgress) {
    document.getElementById("story-loading")?.classList.add("hidden");
    document.body.style.overflow = "";
  }
});
