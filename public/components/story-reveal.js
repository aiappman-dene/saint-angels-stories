/**
 * Saint Angels Stories line-by-line story reveal.
 *
 * The story does not appear all at once. It opens slowly — paragraph by
 * paragraph — like a bedtime book softly unfolding under moonlight.
 *
 * What this module owns:
 *   - splitting story text into paragraphs
 *   - building paragraph DOM (mirrored across the two existing containers)
 *   - scheduling the paragraph-by-paragraph reveal with a calm cadence
 *   - tap-to-continue alternative
 *   - neuro mode and prefers-reduced-motion (instant reveal, no timers)
 *
 * What this module does NOT touch:
 *   - generation pipeline, network, app state
 *   - the story containers' parents (`#storyOutput`, `#readingText` are
 *     populated, never replaced)
 *   - reading controls (save, share, etc.)
 *
 * Visual transition lives entirely in components/story-reveal.css.
 */

import { t } from "../modules/i18n.js?v=20261209f";

// Bedtime-calibrated reveal cadence (ms per paragraph).
// All values stay within the 600-1400ms window the UX spec calls for.
const REVEAL_DELAYS = {
  sleepy:    { min: 950, max: 1350 },  // slowest, dreamiest
  adventure: { min: 750, max: 1050 },  // a touch livelier, still calm
  custom:    { min: 850, max: 1200 },
  default:   { min: 850, max: 1200 }
};

let activeReveal = null;

/**
 * Reveal a story.
 *
 * @param {object}   opts
 * @param {string}   opts.text         the story prose (paragraphs separated by \n+).
 * @param {string}   [opts.revealMode] "auto" (default) or "tap".
 * @param {string}   [opts.storyMode]  story tone — affects pacing only ("sleepy", "adventure", ...).
 * @param {Element}  opts.outputEl     primary container, e.g. #storyOutput.
 * @param {Element}  [opts.readingEl]  optional secondary container (reading view).
 * @param {Function} [opts.onComplete] fires once when every paragraph is visible.
 *
 * @returns {object|null} the reveal state (also accessible via getActiveReveal()).
 */
export function revealStory(opts = {}) {
  const {
    text,
    revealMode = "auto",
    storyMode = "default",
    outputEl,
    readingEl,
    onComplete
  } = opts;

  cancelReveal();

  if (!outputEl && !readingEl) return null;

  const paragraphs = splitParagraphs(text);
  clearContainer(outputEl);
  clearContainer(readingEl);
  if (!paragraphs.length) return null;

  const elements = paragraphs.map((p) => ({
    output:  outputEl  ? createParagraph(p) : null,
    reading: readingEl ? createParagraph(p) : null
  }));
  for (const pair of elements) {
    if (pair.output && outputEl)   outputEl.appendChild(pair.output);
    if (pair.reading && readingEl) readingEl.appendChild(pair.reading);
  }

  const state = {
    revealMode,
    storyMode,
    elements,
    index: 0,
    isRevealing: true,
    onComplete: typeof onComplete === "function" ? onComplete : null,
    _timer: null,
    _tapBtn: null,
    _tapBtns: [],
    _motionCleanup: null,
    _completed: false,
    outputEl,
    readingEl
  };
  activeReveal = state;

  // Calm mode does not change the saved auto/tap preference.
  if (requiresReducedMotion(state)) {
    finishReveal(state);
    return state;
  }
  watchMotionPreference(state);

  if (revealMode === "tap") {
    runTapReveal(state, outputEl, readingEl);
  } else {
    runAutoReveal(state);
  }
  return state;
}

/**
 * Cancel any in-progress reveal cleanly. Idempotent.
 * Already-visible paragraphs stay visible (we never hide what was shown).
 */
export function cancelReveal() {
  if (!activeReveal) return;
  activeReveal.isRevealing = false;
  cleanUpReveal(activeReveal);
  activeReveal = null;
}

/**
 * Active reveal state (for back-compat with legacy code that inspected
 * `revealController.isRevealing`). Returns null when nothing is in flight.
 */
export function getActiveReveal() {
  return activeReveal;
}

// ───── internals ─────

function splitParagraphs(text) {
  return String(text || "")
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function createParagraph(text) {
  const p = document.createElement("p");
  p.className = "story-paragraph hidden";
  p.textContent = text;
  return p;
}

function clearContainer(el) {
  if (el) el.innerHTML = "";
}

function showPair(pair) {
  if (pair.output) {
    pair.output.classList.remove("hidden");
    pair.output.classList.add("visible");
  }
  if (pair.reading) {
    pair.reading.classList.remove("hidden");
    pair.reading.classList.add("visible");
  }
}

function runAutoReveal(state) {
  if (!state.isRevealing) return;
  if (requiresReducedMotion(state)) {
    finishReveal(state);
    return;
  }
  if (state.index >= state.elements.length) {
    finishReveal(state);
    return;
  }
  showPair(state.elements[state.index]);
  state.index += 1;
  if (state.index >= state.elements.length) {
    finishReveal(state);
    return;
  }

  const delay = pickDelay(state.storyMode);
  state._timer = setTimeout(() => {
    state._timer = null;
    if (state !== activeReveal) return;
    runAutoReveal(state);
  }, delay);
}

function runTapReveal(state, outputEl, readingEl) {
  const containers = [...new Set([outputEl, readingEl].filter(Boolean))];
  if (!containers.length) {
    // No container to host the button — fall back to auto so we never strand the reader.
    runAutoReveal(state);
    return;
  }
  const onNext = () => {
    if (state !== activeReveal || !state.isRevealing) return;
    if (state.index >= state.elements.length) {
      finishReveal(state);
      return;
    }
    showPair(state.elements[state.index]);
    state.index += 1;
    if (state.index >= state.elements.length) {
      finishReveal(state);
    }
  };
  for (const container of containers) {
    const btn = document.createElement("button");
    btn.className = "tap-next-btn";
    btn.type = "button";
    btn.dataset.i18n = "reader_tap_continue";
    btn.textContent = t("reader_tap_continue");
    btn.addEventListener("click", onNext);
    state._tapBtns.push(btn);
    container.appendChild(btn);
  }
  state._tapBtn = state._tapBtns[0];
}

function pickDelay(storyMode) {
  const range = REVEAL_DELAYS[storyMode] || REVEAL_DELAYS.default;
  return range.min + Math.random() * (range.max - range.min);
}

function motionQuery() {
  try {
    return window.matchMedia?.("(prefers-reduced-motion: reduce)") || null;
  } catch (_) {
    return null;
  }
}

function requiresReducedMotion(state) {
  return motionQuery()?.matches === true ||
    document.body?.classList.contains("neuro") === true ||
    Boolean(state.outputEl?.closest(".neuro") || state.readingEl?.closest(".neuro"));
}

function watchMotionPreference(state) {
  const query = motionQuery();
  const onChange = () => {
    if (state === activeReveal && state.isRevealing && requiresReducedMotion(state)) {
      finishReveal(state);
    }
  };
  window.addEventListener("dt-accessibility-change", onChange);
  if (query?.addEventListener) query.addEventListener("change", onChange);
  else query?.addListener?.(onChange);
  state._motionCleanup = () => {
    window.removeEventListener("dt-accessibility-change", onChange);
    if (query?.removeEventListener) query.removeEventListener("change", onChange);
    else query?.removeListener?.(onChange);
  };
}

function cleanUpReveal(state) {
  if (state._timer !== null) {
    clearTimeout(state._timer);
    state._timer = null;
  }
  state._tapBtns.forEach((btn) => btn.remove());
  state._tapBtns = [];
  state._tapBtn = null;
  state._motionCleanup?.();
  state._motionCleanup = null;
}

function finishReveal(state) {
  state.elements.forEach(showPair);
  state.index = state.elements.length;
  state.isRevealing = false;
  cleanUpReveal(state);
  fireComplete(state);
}

function fireComplete(state) {
  if (state._completed) return;
  state._completed = true;
  if (state.onComplete) {
    try { state.onComplete(); }
    catch (err) { console.warn("[story-reveal] onComplete threw:", err && err.message); }
  }
}

export default { revealStory, cancelReveal, getActiveReveal };
