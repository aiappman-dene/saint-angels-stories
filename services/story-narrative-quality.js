import { countContentWords, pairedSpeechSpans, isEnglishContent } from "../public/modules/story-locale.js";
import { authorizedCohesionContract } from "./story-quality-passes.js";

const COMFORT_WORDS = ["calm", "quiet", "soft", "gentle", "peaceful", "still", "warm", "glow", "moonlight"];
const PROBLEM_WORDS = ["lost", "missing", "forgot", "couldn't", "could not", "needed", "problem", "unsure", "worried", "puzzle", "clue", "search", "blocked", "broken", "refused", "jammed", "stuck", "tangled", "locked", "cracked", "challenge", "rival", "obstacle", "contest", "guarded"];
const RESOLUTION_WORDS = ["solved", "returned", "found", "repaired", "shared", "helped", "opened", "restored", "answered", "cleared", "loosened", "mended", "fixed", "untangled", "unblocked", "unlocked", "freed", "worked again", "swung open", "slid open", "melted", "began to thaw", "won", "earned", "outsmarted", "overcame", "succeeded"];
const ACTION_WORDS = ["noticed", "chose", "decided", "asked", "followed", "searched", "examined", "offered", "carried", "made", "tried", "solved", "helped", "found", "returned", "opened", "adjusted", "tested", "repaired", "compared", "measured", "checked", "marked", "traced", "counted", "discovered", "changed", "used", "lifted", "moved", "built", "tied", "turned", "cleared", "loosened", "mended", "fixed", "untangled", "unblocked", "unlocked", "freed", "crossed", "collected", "sorted", "connected", "pressed", "pulled", "pushed", "placed", "fitted", "replaced", "secured", "balanced", "selected", "planned", "drew", "wrote", "read", "listened", "cast", "guided", "held", "slid", "set", "put", "tapped", "nudged", "knelt", "tucked", "steadied"];
ACTION_WORDS.push("dodged", "flew", "soared", "leapt", "climbed", "steered", "summoned", "outsmarted", "won", "earned", "overcame");
const TURN_WORDS = ["but", "however", "instead", "when", "although", "because", "then", "finally"];
const CONSEQUENCE_WORDS = ["so", "therefore", "which meant", "as a result", "that allowed", "after", "until", "allowing", "revealing", "led to", "made it", "this meant"];
const AUTOMATIC_COMPANIONS = ["parrot", "sleepy otter", "robin", "tortoise", "badger", "fox cub", "patient heron", "mouse librarian", "moth-sized robot", "friendly seal", "squirrel"];
const CHARACTER_NOUNS = ["sister", "brother", "mother", "father", "mum", "dad", "friend", "keeper", "gardener", "captain", "girl", "boy", "child", "guide", "wizard", "turtle", "parrot", "otter", "robin", "tortoise", "badger", "fox", "heron", "mouse", "robot", "seal", "squirrel", "dragon", "knight", "rival", "opponent", "judge"];
const SUBJECT_VERBS = [...ACTION_WORDS, "watched", "saw", "said", "told", "smiled", "laughed", "waited", "thanked", "stood", "walked", "looked", "nodded", "whispered", "replied", "took", "felt", "stepped", "reached", "leaned", "sat", "realised", "was", "were", "is", "has", "had", "became"];
const SUBJECT_MODIFIERS = "(?:(?:[\\p{L}]+ly|already|also|then|first|next|finally|still|just|had|has|have)\\s+)*";

function countWords(text, language = "en-GB") {
  return countContentWords(text, language);
}

function sentences(text) {
  return String(text || "").split(/[.!?]+/).map((part) => part.trim()).filter(Boolean);
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function wordPattern(word) {
  return `(?<![\\p{L}\\p{N}_])${escapeRegExp(word).replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}_])`;
}

function countOccurrences(text, word) {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  return (String(text || "").toLowerCase().match(new RegExp(wordPattern(word), "gu")) || []).length;
}

function hasWord(text, word) {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  return new RegExp(wordPattern(word), "iu").test(text);
}

// A single quote may open speech only at a word boundary, never after a
// letter: contractions and both singular/plural possessives are not dialogue.
function speechSpans(text, language = "en-GB") {
  return pairedSpeechSpans(text, language);
}

function withoutSpeech(text) {
  // Use UTF-16 offsets consistently with the quote scanner.
  const parts = [];
  let previous = 0;
  for (const [start, end] of speechSpans(text)) {
    parts.push(text.slice(previous, start), text.slice(start, end).replace(/[^.!?\n]/g, " "));
    previous = end;
  }
  parts.push(text.slice(previous));
  return parts.join("");
}

function hasPlotSignal(text, words) {
  return words.some((word) => {
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
    const pattern = new RegExp(wordPattern(word), "giu");
    for (const match of text.matchAll(pattern)) {
      // Negative statements such as "not yet repaired" are not a resolution.
      // "could not" is itself an intentional problem signal.
      const prefix = text.slice(0, match.index).split(/[.!?;,]/).pop();
      if (!/^could(?: not|n't)$/.test(word)
        && /\b(?:not|never|no|without|cannot|can't|couldn't|didn't|wasn't|isn't|hasn't|hadn't)\s+(?:(?:yet|ever|been|being|still|fully|quite|really|completely)\s+){0,3}$/i.test(prefix)) continue;
      return true;
    }
    return false;
  });
}

/**
 * Count sentences containing an actual child-subject action, not verbs merely
 * near the child's name. He/She inherits the child only while the reference is
 * unambiguous; another named/character actor or a different pronoun clears it.
 * Both fields deliberately use the same sentence count (multiple verbs in one
 * sentence are one agency sentence), preserving the scorer's >=2 threshold.
 * @returns {{count: number, namedActionSentences: number}}
 */
export function measureChildAgency(text, childName) {
  const name = String(childName || "").trim();
  if (!name) return { count: 0, namedActionSentences: 0 };
  const childPattern = wordPattern(name);
  const actionPattern = ACTION_WORDS.map(escapeRegExp).join("|");
  const predicatePattern = SUBJECT_VERBS.map(escapeRegExp).join("|");
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const childSubject = new RegExp(`${childPattern}(?:,?\\s+who)?\\s+${SUBJECT_MODIFIERS}(${actionPattern})\\b`, "giu");
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const childPredicate = new RegExp(`${childPattern}\\s+${SUBJECT_MODIFIERS}(?:${predicatePattern})\\b`, "iu");
  const pronounPredicate = new RegExp(`\\b(he|she)\\s+${SUBJECT_MODIFIERS}(${predicatePattern})\\b`, "giu");
  const otherCharacter = new RegExp(`\\b(?:${CHARACTER_NOUNS.join("|")})\\b`, "giu");
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const childRole = new RegExp(`${childPattern}\\s+(?:was|is|became)\\s+(?:an?\\s+)?(?:(?:brave|famous|celebrated|young|little|apprentice|mighty)\\s+)*(?:wizard|knight|dragon)\\b`, "giu");
  const nonNames = new Set(["He", "She", "They", "It", "The", "A", "An", "I", "We", "You"]);
  let childReference = false;
  let childPronoun = "";
  let count = 0;

  for (const sentence of sentences(withoutSpeech(String(text || "")))) {
    const isHypothetical = (position) => /\b(?:if|unless|suppose|supposing)\b/i.test(sentence.slice(0, position));
    const isConcreteAction = (verb, remainder) => verb.toLowerCase() !== "set" || !/^\s+out\b/i.test(remainder);
    const namedMatches = [...sentence.matchAll(childSubject)].filter((match) => !isHypothetical(match.index) && isConcreteAction(match[1], sentence.slice(match.index + match[0].length)));
    let hasAction = namedMatches.length > 0;
    const otherPositions = [];
    // An object-name mention also makes a subsequent He/She ambiguous.
    // Preserve offsets, and remove the whole child name before looking for
    // other names, including names with spaces, hyphens, or accented letters.
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
    const unnamedText = sentence.replace(new RegExp(childPattern, "giu"), (match) => " ".repeat(match.length));
    const ownRoleRanges = [...sentence.matchAll(childRole)].map(match => [match.index, match.index + match[0].length]);
    for (const match of unnamedText.matchAll(otherCharacter)) {
      // "Dimitrie was a knight" establishes the child, not a second actor.
      if (!ownRoleRanges.some(([start, end]) => match.index >= start && match.index < end)) otherPositions.push(match.index);
    }
    const otherNameMention = /(?<![\p{L}\p{N}_])\p{Lu}[\p{L}]+(?![\p{L}\p{N}_])/gu;
    const sentenceStarters = new Set(["At", "After", "Before", "Because", "But", "When", "While", "Although", "Then", "Finally", "Inside", "Outside", "Beneath", "With", "Without", "Instead", "Together", "Later", "There", "This", "That", "His", "Her", "Their", "Tonight", "Suddenly", "Nearby", "Underfoot", "Just"]);
    for (const match of unnamedText.matchAll(otherNameMention)) {
      if (!nonNames.has(match[0]) && !sentenceStarters.has(match[0])) otherPositions.push(match.index);
    }
    const namedSubjectPosition = sentence.search(childPredicate);
    for (const match of sentence.matchAll(pronounPredicate)) {
      const pronoun = match[1].toLowerCase();
      const established = childReference || (namedSubjectPosition >= 0 && namedSubjectPosition < match.index);
      const competingActor = otherPositions.some((position) => position < match.index);
      const competingPronoun = /\b(?:they|we|you)\b/i.test(sentence.slice(0, match.index));
      if (established && !competingActor && !competingPronoun && !isHypothetical(match.index) && (!childPronoun || childPronoun === pronoun)) {
        if (ACTION_WORDS.includes(match[2].toLowerCase()) && isConcreteAction(match[2], sentence.slice(match.index + match[0].length))) hasAction = true;
        childPronoun = pronoun;
      }
    }
    if (hasAction) count += 1;
    if (otherPositions.length || /\b(?:they|we|you)\b/i.test(sentence)
      || (childPronoun && new RegExp(`\\b${childPronoun === "he" ? "she" : "he"}\\b`, "i").test(sentence))) {
      childReference = false;
    } else if (namedSubjectPosition >= 0) {
      childReference = true;
    }
  }
  return { count, namedActionSentences: count };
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
 * regenerated, not shown to a child. Optional sections are the actual generator
 * sections; mobile paragraph spacing must never be treated as scene metadata.
 */
export function assessNarrativeQuality(text, { childName = "", interests = [], requestedCompanions = [], sections, requireStandardLength = false, language = "en-GB", dreamAdventure, cohesion, safetyPreferences, coreDream, customIdea, childWish, solo, explicitSolo } = {}) {
  const value = String(text || "").trim();
  const lower = value.toLowerCase().replace(/’/g, "'");
  const list = sentences(value);
  const defects = [];
  const first = list[0] || "";
  const name = String(childName || "").trim().toLowerCase();
  const words = countWords(value, language);
  const normalizedInterests = (Array.isArray(interests) ? interests : String(interests || "").split(/[;,]/))
    .map((item) => String(item).trim().toLowerCase()).filter((item) => item.length >= 3).slice(0, 8);
  const allowedCompanions = (Array.isArray(requestedCompanions) ? requestedCompanions : [requestedCompanions])
    .map((item) => String(typeof item === "string" ? item : item?.name || "").trim().toLowerCase()).filter(Boolean);
  const activeCohesion = authorizedCohesionContract({ dreamAdventure, cohesion, safetyPreferences, coreDream, customIdea, childWish, solo, explicitSolo, requestedCompanions });
  const fantasyCast = activeCohesion?.supportingCast || [];

  if (name && !hasWord(lower, name)) defects.push("the selected child must be clearly present");
  const missingCompanions = allowedCompanions.filter((companion) => !hasWord(lower, companion.replace(/’/g, "'")));
  if (missingCompanions.length) defects.push(`requested companions must be present: ${missingCompanions.join(", ")}`);

  // This local vocabulary is English, not a semantic classifier for 12 locales.
  // Translated causality/cast/momentum are independently judged by the model.
  if (!isEnglishContent(language)) {
    if (requireStandardLength && words < 750) defects.push(`bedtime stories require at least 750 words (received ${words})`);
    if (requireStandardLength && words > 1050) defects.push(`bedtime stories must stay within 1050 words (received ${words})`);
    if (requireStandardLength && !speechSpans(value, language).length) defects.push("the story must contain spoken character dialogue");
    if (sections !== undefined && (!Array.isArray(sections) || sections.length !== 5 || sections.some(section => typeof section !== "string" || countWords(section, language) < 35))) defects.push("the story must contain five substantial sections, each with at least 35 words of developed scene detail");
    return { passed: defects.length === 0, defects, comfortTotal: 0, namedActionSentences: 0, sentenceCount: list.length, wordCount: words, repeatedSentences: 0, interestUsed: false };
  }

  if (/^(once upon a time|there was once|in a quiet|one day)/i.test(first)) {
    defects.push("generic opening; begin with a specific child-led moment");
  }

  if (requireStandardLength && words < 750) defects.push(`bedtime stories require at least 750 words (received ${words})`);
  if (requireStandardLength && words > 1050) defects.push(`bedtime stories must stay within 1050 words (received ${words})`);
  if (requireStandardLength && !speechSpans(value, language).length && !/^[^\n]{0,80}:/mu.test(value)) defects.push("the story must contain spoken character dialogue");

  const repeatedSentences = repeatedSentenceCount(list);
  if (repeatedSentences > 0) defects.push("repeated sentences or filler phrases weaken originality");
  if (/the peaceful sea was simply pleased/i.test(value)) defects.push("known filler phrase is not allowed");

  const unrequestedCompanions = AUTOMATIC_COMPANIONS.filter((companion) =>
    hasWord(lower, companion) && !allowedCompanions.some((allowed) => hasWord(allowed, companion) || hasWord(companion, allowed))
      && !fantasyCast.some(member => hasWord(`${member.role} ${member.character}`, companion) && hasWord(lower, member.character))
  );
  if (unrequestedCompanions.length) {
    defects.push(`unrequested companion introduced: ${unrequestedCompanions.join(", ")}`);
  }
  if (activeCohesion && /\b(?:sister|brother|sibling|mother|father|mum|dad)\b/iu.test(lower)) {
    // A requested family speaker is valid. Otherwise only detect an actual
    // relational actor, not a passing comparison such as a mother-of-pearl map.
    const relations = /\b(?:his|her|their|the child'?s|[\p{L}]+['’]s)\s+(?:sister|brother|sibling|mother|father|mum|dad)\b[^.!?\n]{0,100}/giu;
    for (const match of lower.matchAll(relations)) {
      if (!allowedCompanions.some(allowed => hasWord(match[0], allowed))) defects.push("unrequested companion introduced: a real family member or sibling");
    }
  }

  const comfortCounts = COMFORT_WORDS.map((word) => [word, countOccurrences(lower, word)]);
  const comfortTotal = comfortCounts.reduce((sum, [, count]) => sum + count, 0);
  const dominantComfort = comfortCounts.filter(([, count]) => count >= 4).map(([word]) => word);
  if (dominantComfort.length || comfortTotal > Math.max(8, Math.floor(countWords(value) * 0.045))) {
    defects.push("repetitive comfort wording overwhelms the prose");
  }

  const problemPresent = hasPlotSignal(lower, PROBLEM_WORDS);
  const resolutionPresent = hasPlotSignal(lower, RESOLUTION_WORDS);
  if (!problemPresent || !resolutionPresent) {
    defects.push("the story lacks a clear problem and satisfying resolution");
  }

  const { namedActionSentences } = measureChildAgency(value, childName);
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

  const concreteNouns = (lower.match(/\b(boat|ship|map|key|door|bridge|garden|tower|river|cave|book|bell|lantern|shell|wheel|garden|island|path|star|window|pocket|rope|island|castle|dragon|wand|armour|spell|treasure)\b/g) || []).length;
  if (words >= 300 && concreteNouns < 4) {
    defects.push("the adventure needs more concrete objects and places for the child to interact with");
  }

  if (sections !== undefined && (!Array.isArray(sections) || sections.length !== 5
    || Array.from(sections).some((section) => typeof section !== "string" || countWords(section, language) < 35))) {
    defects.push("the story must contain five substantial sections, each with at least 35 words of developed scene detail");
  }

  const middle = list.slice(2, -2).join(" ").toLowerCase().replace(/’/g, "'");
  const hasTurn = hasPlotSignal(middle, PROBLEM_WORDS)
    && ACTION_WORDS.some((word) => hasWord(middle, word));
  if (!hasTurn) {
    defects.push("the middle needs a clear child-led turn rather than a sequence of descriptions");
  }

// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const turnCount = TURN_WORDS.filter((word) => new RegExp(`\\b${word}\\b`, "i").test(lower)).length;
  const consequenceCount = CONSEQUENCE_WORDS.filter((word) => hasWord(lower, word)).length;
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
  const criticalDefects = defects.filter((defect) => /at least 750|within 1050|spoken character dialogue|clear problem and satisfying resolution|meaningful choices or actions|too compressed|five substantial sections|selected child must|requested companions must|unrequested companion|repeated sentences or filler|sentence-level repetition/i.test(defect));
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
