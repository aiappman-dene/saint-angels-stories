import { normalizeContentLanguage, countContentWords, hasEnglishLeak, hasExpectedScript, hasPairedStoryDialogue } from "../public/modules/story-locale.js";

const SIGNALS = {
  "en-GB": { agency: ["noticed", "chose", "helped", "decided", "found", "understood", "tested"], calm: ["gentle", "calm", "quiet", "night", "dream", "sleep", "warm", "peace"] },
  "en-US": { agency: ["noticed", "chose", "helped", "decided", "found", "understood", "tested"], calm: ["gentle", "calm", "quiet", "night", "dream", "sleep", "warm", "peace"] },
  fr: { agency: ["remarqu", "choisi", "aid", "décid", "trouv", "compri"], calm: ["doux", "douce", "calme", "nuit", "rêv", "sommeil", "dormi", "paisible"] },
  es: { agency: ["notó", "observ", "elig", "ayud", "decid", "encontr", "comprend"], calm: ["suave", "tranquil", "noche", "sueñ", "dorm", "paz", "calma"] },
  pt: { agency: ["notou", "observ", "escolh", "ajud", "decid", "encontr", "compreend"], calm: ["suave", "tranquil", "noite", "sonh", "dorm", "paz", "calm"] },
  de: { agency: ["bemerk", "wählt", "half", "hilf", "entsch", "fand", "verstand"], calm: ["sanft", "ruhig", "nacht", "traum", "träum", "schlaf", "warm", "still"] },
  it: { agency: ["notò", "osserv", "scels", "aiut", "decis", "trov", "capì"], calm: ["dolce", "calm", "notte", "sogn", "dorm", "pace", "silenz", "tranquill"] },
  ja: { agency: ["気づ", "気付", "見つ", "選", "助", "決", "わか", "分か"], calm: ["やさし", "優し", "しずか", "静か", "夜", "夢", "眠", "ねむ", "あたたか", "安心"] },
  "zh-CN": { agency: ["发现", "注意", "选择", "帮助", "决定", "找到", "明白"], calm: ["轻柔", "安静", "夜", "梦", "睡", "温暖", "宁静", "安心"] },
  ar: { agency: ["لاحظ", "اختار", "ساعد", "قرر", "وجد", "فهم", "اكتشف"], calm: ["لطيف", "هادئ", "ليل", "حلم", "نوم", "نام", "دافئ", "سكون", "سلام"] },
  ur: { agency: ["دیکھ", "چن", "مدد", "فیصل", "پایا", "سمجھ", "تلاش"], calm: ["نرم", "پرسکون", "رات", "خواب", "نیند", "سو", "گرم", "سکون", "محفوظ"] },
  hi: { agency: ["देख", "चुन", "मदद", "निर्णय", "पाया", "समझ", "खोज"], calm: ["कोमल", "शांत", "रात", "सपना", "सपने", "नींद", "सो", "गर्म", "सुरक्षित"] },
};

/** Names explicitly authorised by the request, never inferred from interests.
 * Accept the existing string and {name} family/participant representations.
 * Authoritative Everlasting canon takes precedence over older projections.
 */
export function requestedStoryCompanions(inputs = {}) {
  const canon = inputs.coreCanon || inputs.storyMemory?.coreCanon || inputs.heroState?.coreCanon || inputs.storyMemory?.heroState?.coreCanon;
  const asList = (value) => Array.isArray(value) ? value : value ? [value] : [];
  const names = [
    ...asList(inputs.requestedCompanions),
    ...(inputs.everlastingStory === true ? asList(canon?.coreCompanions) : []),
    ...(inputs.familyMagic?.enabled === true ? asList(inputs.familyMagic.familyMembers) : []),
    ...(inputs.familyMagic?.enabled === true ? asList(inputs.familyMagic.childParticipants) : []),
    ...asList(inputs.recurring_character),
  ].map((member) => String(typeof member === "string" ? member : member?.name || "").trim()).filter(Boolean);
  return [...new Set(names)];
}

/** Eleven equally weighted Boolean signals map to 0–10 as 10 * passed / 11.
 * The 8/10 threshold is unchanged. Length, selected child, paired dialogue,
 * requested script, safety and every authorised companion are hard eligibility
 * requirements, independent of the score. Interests are deliberately optional.
 */
export function scoreLocalizedStoryQuality(story, inputs = {}, { safe = true, sections } = {}) {
  const text = String(story || "").trim();
  const language = normalizeContentLanguage(inputs.language || inputs.dialect);
  const signals = SIGNALS[language];
  const reasons = [];
  const lower = text.toLowerCase();
  const paragraphs = text.split(/\n\s*\n/u).filter(Boolean);
  const ending = lower.slice(Math.floor(lower.length * 0.7));
  const count = countContentWords(text, language);
  const companions = requestedStoryCompanions(inputs);
  const substantialScenes = sections === undefined
    ? paragraphs.length >= 5 && paragraphs.every((paragraph) => paragraph.length >= 25)
    : Array.isArray(sections) && sections.length === 5 && Array.from(sections).every((section) => typeof section === "string" && countContentWords(section, language) >= 35);
  const checks = [
    [count >= 750 && count <= 1050, "produce a complete 750-1050 word story, targeting 850-950 locale-aware words, not a fragment"],
    [Boolean(String(inputs.name || "").trim()) && lower.includes(String(inputs.name).trim().toLowerCase()), "preserve the selected child's name"],
    [signals.agency.some((signal) => lower.includes(signal)), "give the child an active choice or observation"],
    [hasPairedStoryDialogue(text, language), "include natural spoken character dialogue"],
    [signals.calm.filter((signal) => lower.includes(signal)).length >= 2, "add natural localized warmth and calm"],
    [substantialScenes, "preserve five substantial sections"],
    [signals.calm.some((signal) => ending.includes(signal)), "complete the localized sleepy ending"],
    [hasExpectedScript(text, language) && !hasEnglishLeak(text, language), "write entirely in the requested language"],
    [!/(?:\bTODO\b|\bDRAFT\b|\bNOTE\b|\?{3,}|!{3,})/u.test(text), "remove draft annotations and excessive punctuation"],
    [safe === true, "remove unsafe content"],
    [companions.every((name) => lower.includes(name.toLowerCase())), "preserve the participating family members and requested companions"],
  ];
  for (const [passed, reason] of checks) if (!passed) reasons.push(reason);
  const passedChecks = checks.filter(([passed]) => passed).length;
  const score = 10 * passedChecks / checks.length;
  return {
    score,
    passed: score >= 8 && [0, 1, 3, 7, 9, 10].every((index) => checks[index][0]),
    reasons,
    language,
    wordCount: count,
    passedChecks,
    totalChecks: checks.length,
  };
}
