// Shared by the browser and private story service. No DOM or network dependencies.
export const STORY_LANGUAGES = Object.freeze([
  "en-GB", "en-US", "es", "fr", "pt", "de", "it", "ja", "zh-CN", "ar", "hi", "ur",
]);

const ALIASES = { en: "en-GB", british: "en-GB", american: "en-US", zh: "zh-CN" };
export function normalizeContentLanguage(value, fallback = "en-GB") {
  const key = String(value || "").trim().toLowerCase();
  return STORY_LANGUAGES.find((language) => language.toLowerCase() === key) || ALIASES[key] || fallback;
}
export function isContentLanguage(value) {
  return normalizeContentLanguage(value, null) !== null;
}
export function isEnglishContent(value) {
  return ["en-GB", "en-US"].includes(normalizeContentLanguage(value, null));
}
export function storedStoryLanguage(entry = {}) {
  // Old entries are unknown, NOT assumed to be in today's UI language.
  return normalizeContentLanguage(entry.language || entry.storyLanguage || entry.locale || entry.dialect || entry.payload?.language, null);
}
export function contentFingerprint(value) {
  let hash = 2166136261;
  for (const char of String(value)) { hash ^= char.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(36);
}
export function storyContentKey(entry = {}, language, uid = "") {
  return JSON.stringify([uid, entry.id || "", language, entry.title || "", entry.text || "", storedStoryLanguage(entry)]);
}
export function countContentWords(text, language) {
  const value = String(text || "").trim();
  if (!value) return 0;
  // CJK does not delimit words with spaces. Use native segmentation where available.
  if (["ja", "zh-CN"].includes(normalizeContentLanguage(language))) {
    if (typeof Intl.Segmenter === "function") {
      const segments = new Intl.Segmenter(language, { granularity: "word" }).segment(value);
      return [...segments].filter((segment) => segment.isWordLike).length;
    }
    // Older Android WebViews: estimate CJK words by pairs of script characters,
    // plus separately delimited Latin/numeric runs. Never treat a page as 1 word.
    const cjk = value.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || [];
    const other = value.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu, " ").match(/[\p{L}\p{N}]+/gu) || [];
    return Math.ceil(cjk.length / 2) + other.length;
  }
  return value.split(/\s+/u).length;
}
export function hasEnglishLeak(text, language) {
  if (isEnglishContent(language)) return false;
  const value = ` ${String(text || "").toLowerCase()} `;
  return [" the ", " and ", " was ", " they ", " with ", " had ", " their "]
    .filter((phrase) => value.includes(phrase)).length >= 4;
}
export function hasExpectedScript(text, language) {
  const scripts = { ja: /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u, "zh-CN": /\p{Script=Han}/u, ar: /\p{Script=Arabic}/u, ur: /\p{Script=Arabic}/u, hi: /\p{Script=Devanagari}/u };
  const script = scripts[normalizeContentLanguage(language)];
  return !script || script.test(String(text || ""));
}
