const COMFORT_WORDS = ["calm", "quiet", "soft", "gentle", "peaceful", "still", "warm", "glow", "moonlight"];
const PROBLEM_WORDS = ["lost", "missing", "forgot", "couldn't", "could not", "needed", "problem", "unsure", "worried", "puzzle", "clue", "search"];
const RESOLUTION_WORDS = ["solved", "returned", "found", "repaired", "shared", "helped", "opened", "restored", "answered", "together"];
const ACTION_WORDS = ["noticed", "chose", "decided", "asked", "followed", "searched", "examined", "offered", "carried", "made", "tried", "solved", "helped", "found", "returned", "opened"];
const TURN_WORDS = ["but", "however", "instead", "when", "although", "because", "then", "finally"];
const CONSEQUENCE_WORDS = ["so", "therefore", "which meant", "as a result", "that allowed", "after", "until"];
const AUTOMATIC_COMPANIONS = ["parrot", "sleepy otter", "robin", "tortoise", "badger", "fox cub", "patient heron", "mouse librarian", "moth-sized robot", "friendly seal", "squirrel"];

function countWords(text) {
  return String(text || "").trim().split(/\s+/).filter(Boolean).length;
}

function sentences(text) {
  return String(text || "").split(/[.!?]+/).map((part) => part.trim()).filter(Boolean);
}

function countOccurrences(text, word) {
  return (String(text || "").toLowerCase().match(new RegExp(`\\b${word}\\b`, "g")) || []).length;
}

function repeatedSentenceCount(list) {
  const seen = new Map();
  for (const sentence of list) {
    const normalized = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
    if (normalized.length >= 25) seen.set(normalized, (seen.get(normalized) || 0) + 1);
  }
  return [...seen.values()].filter((count) => count > 1).reduce((sum, count) => sum + count - 1, 0);
}

/**
 * Deterministic prose checks that complement the model-based quality score.
 * These are intentionally conservative: a failure means the draft should be
 * regenerated, not shown to a child.
 */
export function assessNarrativeQuality(text, { childName = "", interests = [], requestedCompanions = [], requireStandardLength = false } = {}) {
  const value = String(text || "").trim();
  const lower = value.toLowerCase();
  const list = sentences(value);
  const defects = [];
  const first = list[0] || "";
  const name = String(childName || "").trim().toLowerCase();
  const words = countWords(value);
  const normalizedInterests = (Array.isArray(interests) ? interests : String(interests || "").split(/[;,]/))
    .map((item) => String(item).trim().toLowerCase()).filter((item) => item.length >= 3).slice(0, 8);
  const allowedCompanions = [
    ...normalizedInterests,
    ...(Array.isArray(requestedCompanions) ? requestedCompanions : [requestedCompanions]),
  ].map((item) => String(item).trim().toLowerCase()).filter(Boolean);

  if (/^(once upon a time|there was once|in a quiet|one day)/i.test(first)) {
    defects.push("generic opening; begin with a specific child-led moment");
  }

  if (requireStandardLength && words < 750) defects.push(`bedtime stories require at least 750 words (received ${words})`);
  if (requireStandardLength && words > 1050) defects.push(`bedtime stories must stay within 1050 words (received ${words})`);
  if (requireStandardLength && !/["“”«»].+["“”«»]|^[^\n]{0,80}:/mu.test(value)) defects.push("the story must contain spoken character dialogue");

  const repeatedSentences = repeatedSentenceCount(list);
  if (repeatedSentences > 0) defects.push("repeated sentences or filler phrases weaken originality");
  if (/the peaceful sea was simply pleased/i.test(value)) defects.push("known filler phrase is not allowed");

  const unrequestedCompanions = AUTOMATIC_COMPANIONS.filter((companion) =>
    lower.includes(companion) && !allowedCompanions.some((allowed) => allowed.includes(companion) || companion.includes(allowed))
  );
  if (unrequestedCompanions.length) {
    defects.push(`unrequested companion introduced: ${unrequestedCompanions.join(", ")}`);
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

  const distinctSentences = new Set(list.map((sentence) => sentence.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim()));
  if (list.length >= 12 && distinctSentences.size / list.length < 0.82) {
    defects.push("too much sentence-level repetition makes the story feel templated");
  }

  const concreteNouns = (lower.match(/\b(boat|ship|map|key|door|bridge|garden|tower|river|cave|book|bell|lantern|shell|wheel|garden|island|path|star|window|pocket|rope|island)\b/g) || []).length;
  if (words >= 300 && concreteNouns < 4) {
    defects.push("the adventure needs more concrete objects and places for the child to interact with");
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

  const turnCount = TURN_WORDS.filter((word) => new RegExp(`\\b${word}\\b`, "i").test(lower)).length;
  const consequenceCount = CONSEQUENCE_WORDS.filter((word) => lower.includes(word)).length;
  if (words >= 300 && turnCount < 2) {
    defects.push("the plot needs at least two visible turns or changes in direction");
  }
  if (words >= 300 && consequenceCount < 2) {
    defects.push("the child's choices need clearer consequences so events do not feel like a list");
  }

  const interestUsed = normalizedInterests.some((interest) => {
    const forms = [interest];
    if (interest.endsWith("s")) forms.push(interest.slice(0, -1));
    else forms.push(`${interest}s`);
    return forms.some((form) => lower.includes(form));
  });
  const criticalDefects = defects.filter((defect) => /at least 750|within 1050|spoken character dialogue|clear problem and satisfying resolution|meaningful choices or actions|too compressed|five substantial sections|repeated sentences or filler|sentence-level repetition/i.test(defect));
  return {
    passed: criticalDefects.length === 0,
    defects,
    comfortTotal,
    namedActionSentences,
    sentenceCount: list.length,
    wordCount: words,
    repeatedSentences,
    interestUsed,
  };
}
