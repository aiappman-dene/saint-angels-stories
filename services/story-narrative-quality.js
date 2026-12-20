const COMFORT_WORDS = ["calm", "quiet", "soft", "gentle", "peaceful", "still", "warm", "glow", "moonlight"];
const PROBLEM_WORDS = ["lost", "missing", "forgot", "couldn't", "could not", "needed", "problem", "unsure", "worried", "puzzle", "clue", "search"];
const RESOLUTION_WORDS = ["solved", "returned", "found", "repaired", "shared", "helped", "opened", "restored", "answered", "together"];
const ACTION_WORDS = ["noticed", "chose", "decided", "asked", "followed", "searched", "examined", "offered", "carried", "made", "tried", "solved", "helped", "found", "returned", "opened"];

function countWords(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}

function sentences(text) {
  return String(text || "").split(/[.!?]+/).map((part) => part.trim()).filter(Boolean);
}

function countOccurrences(text, word) {
  return (String(text || "").toLowerCase().match(new RegExp(`\\b${word}\\b`, "g")) || []).length;
}

/**
 * Deterministic prose checks that complement the model-based quality score.
 * These are intentionally conservative: a failure means the draft should be
 * regenerated, not shown to a child.
 */
export function assessNarrativeQuality(text, { childName = "", interests = [] } = {}) {
  const value = String(text || "").trim();
  const lower = value.toLowerCase();
  const list = sentences(value);
  const defects = [];
  const first = list[0] || "";
  const name = String(childName || "").trim().toLowerCase();
  const normalizedInterests = (Array.isArray(interests) ? interests : String(interests || "").split(/[;,]/))
    .map((item) => String(item).trim().toLowerCase()).filter((item) => item.length >= 3).slice(0, 8);

  if (/^(once upon a time|there was once|in a quiet|one day)/i.test(first)) {
    defects.push("generic opening; begin with a specific child-led moment");
  }

  const comfortCounts = COMFORT_WORDS.map((word) => [word, countOccurrences(lower, word)]);
  const comfortTotal = comfortCounts.reduce((sum, [, count]) => sum + count, 0);
  const dominantComfort = comfortCounts.filter(([, count]) => count >= 4).map(([word]) => word);
  if (dominantComfort.length || comfortTotal > Math.max(8, Math.floor(countWords(value) * 0.045))) {
    defects.push("repetitive comfort wording overwhelms the prose");
  }

  const problemPresent = PROBLEM_WORDS.some((word) => lower.includes(word));
  const resolutionPresent = RESOLUTION_WORDS.some((word) => lower.includes(word));
  if (!problemPresent || !resolutionPresent) {
    defects.push("the story lacks a clear problem and satisfying resolution");
  }

  const namedActionSentences = name
    ? list.filter((sentence) => sentence.toLowerCase().includes(name) && ACTION_WORDS.some((word) => new RegExp(`\\b${word}\\b`, "i").test(sentence))).length
    : 0;
  if (name && namedActionSentences < 2) {
    defects.push("the child does not make enough meaningful choices or actions");
  }

  if (list.length < 12) {
    defects.push("the narrative is too compressed to develop a beginning, turn, consequence, and ending");
  }

  const paragraphs = value.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  if (paragraphs.length < 5 || paragraphs.some((paragraph) => countWords(paragraph) < 35)) {
    defects.push("each story section needs enough detail to feel like a developed scene");
  }

  const middle = list.slice(2, -2).join(" ").toLowerCase();
  const hasTurn = PROBLEM_WORDS.some((word) => middle.includes(word))
    && ACTION_WORDS.some((word) => new RegExp(`\\b${word}\\b`, "i").test(middle));
  if (!hasTurn) {
    defects.push("the middle needs a clear child-led turn rather than a sequence of descriptions");
  }

  const interestUsed = normalizedInterests.some((interest) => {
    const forms = [interest];
    if (interest.endsWith("s")) forms.push(interest.slice(0, -1));
    else forms.push(`${interest}s`);
    return forms.some((form) => lower.includes(form));
  });
  if (normalizedInterests.length && !interestUsed) {
    defects.push("the child's stated interest is not used naturally");
  }

  return {
    passed: defects.length === 0,
    defects,
    comfortTotal,
    namedActionSentences,
    sentenceCount: list.length,
  };
}
