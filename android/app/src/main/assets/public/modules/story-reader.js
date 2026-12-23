import { normalizeContentLanguage, storedStoryLanguage, storyContentKey, contentFingerprint } from "./story-locale.js";

export function createStoryReader({ translate, storage = null }) {
  const cache = new Map();
  const pending = new Map();
  const keyFor = (entry, language, uid) => storyContentKey(entry, language, uid);
  const diskKey = (key) => `sas-story-translation:${contentFingerprint(key)}`;
  function peek(entry, language, uid) {
    const target = normalizeContentLanguage(language);
    if (storedStoryLanguage(entry) === target) return { title: entry.title, text: entry.text, language: target };
    const key = keyFor(entry, target, uid);
    if (cache.has(key)) return cache.get(key);
    try {
      const saved = JSON.parse(storage?.getItem(diskKey(key)) || "null");
      if (saved?.key === key && saved.value?.language === target && saved.value?.text && saved.value?.title) {
        cache.set(key, saved.value);
        return saved.value;
      }
    } catch {}
    return null;
  }
  async function read(entry, language, uid) {
    const target = normalizeContentLanguage(language);
    const cached = peek(entry, target, uid);
    if (cached) return cached;
    if (!uid) throw new Error("STORY_TRANSLATION_AUTH_REQUIRED");
    const key = keyFor(entry, target, uid);
    if (!pending.has(key)) {
      const request = Promise.resolve().then(() => translate({
        title: entry.title || "", text: entry.text || "", sourceLanguage: storedStoryLanguage(entry), language: target,
        preserveNames: entry.childName ? [entry.childName] : [],
      }, uid)).then((result) => {
        if (normalizeContentLanguage(result?.language, null) !== target || !result?.text || !result?.title) throw new Error("STORY_TRANSLATION_INVALID");
        const value = { title: result.title, text: result.text, language: target };
        cache.set(key, value);
        try { storage?.setItem(diskKey(key), JSON.stringify({ key, value })); } catch {}
        return value;
      }).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return pending.get(key);
  }
  return { read, peek };
}

// A language can change A → B → A while an old A request is pending. Epochs,
// not just string equality, prevent that old response replacing a newer view.
export function createStoryViewGuard(getLanguage, getUid) {
  let epoch = 0;
  return {
    invalidate() { epoch += 1; },
    capture() { return { epoch, language: getLanguage(), uid: getUid() }; },
    isCurrent(token) { return token.epoch === epoch && token.language === getLanguage() && token.uid === getUid(); },
  };
}

export function storyDisplayPresentation(reader, entry, language, uid, placeholder) {
  const translated = reader.peek(entry, language, uid);
  return translated || { title: placeholder, text: "", language, pendingTranslation: true };
}
