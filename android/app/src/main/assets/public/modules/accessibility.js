export const DEFAULT_ACCESSIBILITY_PREFERENCES = Object.freeze({ dyslexia: false, neuro: false });

export function readAccessibilityPreferences(storage) {
  const canonicalDyslexia = storage?.getItem?.("dt-dyslexia");
  const legacyDyslexia = storage?.getItem?.("readingDyslexia");
  const neuro = storage?.getItem?.("dt-neuro");
  return {
    dyslexia: (canonicalDyslexia ?? legacyDyslexia) === "1",
    neuro: neuro === "1",
  };
}

export function writeAccessibilityPreferences(storage, preferences) {
  const next = {
    dyslexia: preferences?.dyslexia === true,
    neuro: preferences?.neuro === true,
  };
  storage?.setItem?.("dt-dyslexia", next.dyslexia ? "1" : "0");
  storage?.setItem?.("dt-neuro", next.neuro ? "1" : "0");
  storage?.removeItem?.("readingDyslexia");
  return next;
}

export function normalizeAccessibilityProfile(value) {
  return {
    dyslexia: value?.dyslexia === true || value?.dyslexiaMode === true,
    neuro: value?.neuro === true || value?.neurodivergentMode === true,
  };
}
