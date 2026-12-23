import { normalizeContentLanguage, countContentWords, hasEnglishLeak, hasExpectedScript } from "../public/modules/story-locale.js";

const SIGNALS = {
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
export function scoreLocalizedStoryQuality(story, inputs = {}, { safe = true } = {}) {
  const text = String(story || "").trim();
  const language = normalizeContentLanguage(inputs.language);
  const signals = SIGNALS[language];
  const reasons = [];
  const lower = text.toLowerCase();
  const paragraphs = text.split(/\n\s*\n/u).filter(Boolean);
  const ending = lower.slice(Math.floor(lower.length * 0.7));
  const count = countContentWords(text, language);
  const bounds = { min: 950, targetMin: 1000, targetMax: 1200, max: 1250 };
  const checks = [
    [count >= bounds.min && count <= bounds.max, "produce a complete 950-1250 word story, targeting 1000-1200 words, not a fragment"],
    [Boolean(inputs.name) && lower.includes(String(inputs.name).toLowerCase()), "preserve the selected child's name"],
    [signals?.agency?.some((signal) => lower.includes(signal)), "give the child an active choice or observation"],
    [/(["“”«»]).{2,}?["“”«»]|^[^\n]{0,80}:/mu.test(text), "include natural spoken character dialogue"],
    [signals?.calm.filter((signal) => lower.includes(signal)).length >= 2, "add natural localized warmth and calm"],
    [paragraphs.length >= 5 && paragraphs.every((paragraph) => paragraph.length >= 25), "preserve five substantial sections"],
    [signals?.calm.some((signal) => ending.includes(signal)), "complete the localized sleepy ending"],
    [hasExpectedScript(text, language) && !hasEnglishLeak(text, language), "write entirely in the requested language"],
    [!/(?:\bTODO\b|\bDRAFT\b|\bNOTE\b|\?{3,}|!{3,})/u.test(text), "remove draft annotations and excessive punctuation"],
    [safe, "remove unsafe content"],
    [inputs.familyMagic?.enabled !== true || (inputs.familyMagic.familyMembers || []).every((member) => !member.name || text.includes(member.name)), "preserve the participating family members"],
  ];
  for (const [passed, reason] of checks) if (!passed) reasons.push(reason);
  const score = checks.filter(([passed]) => passed).length;
  return {
    score,
    // Length, dialogue, requested script, and safety are non-negotiable even
    // when the remaining rubric signals are strong.
    passed: score >= 8 && checks[0][0] && checks[3][0] && checks[7][0] && checks[9][0],
    reasons,
    language,
  };
}
