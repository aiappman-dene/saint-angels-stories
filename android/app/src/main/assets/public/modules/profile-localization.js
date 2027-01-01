/**
 * Display-only profile localization. Originals, names and edit values are never
 * changed. No analytics, persistent storage, or third-party translation calls.
 */
export const PROFILE_LANGUAGES = Object.freeze(["en-GB", "en-US", "es", "fr", "pt", "de", "it", "ja", "zh-CN", "ar", "hi", "ur"]);
const WORD_LANGUAGES = ["es", "fr", "pt", "de", "it", "ja", "zh-CN", "ar", "hi", "ur"];
// Fixed, non-personal vocabulary only. Rows follow WORD_LANGUAGES above.
const THEME_ROWS = {
  dragons: ["dragones", "dragons", "dragões", "Drachen", "draghi", "ドラゴン", "龙", "التنانين", "ड्रैगन", "اژدہے"],
  dinosaurs: ["dinosaurios", "dinosaures", "dinossauros", "Dinosaurier", "dinosauri", "恐竜", "恐龙", "الديناصورات", "डायनासोर", "ڈائنوسار"],
  pirates: ["piratas", "pirates", "piratas", "Piraten", "pirati", "海賊", "海盗", "القراصنة", "समुद्री डाकू", "قزاق"],
  magic: ["magia", "magie", "magia", "Magie", "magia", "魔法", "魔法", "السحر", "जादू", "جادو"],
  "fun adventures": ["aventuras divertidas", "aventures amusantes", "aventuras divertidas", "lustige Abenteuer", "avventure divertenti", "楽しい冒険", "有趣的冒险", "مغامرات ممتعة", "मज़ेदार रोमांच", "مزے دار مہم جوئیاں"],
  "magical adventures": ["aventuras mágicas", "aventures magiques", "aventuras mágicas", "magische Abenteuer", "avventure magiche", "魔法の冒険", "魔法冒险", "مغامرات سحرية", "जादुई रोमांच", "جادوئی مہم جوئیاں"],
  adventures: ["aventuras", "aventures", "aventuras", "Abenteuer", "avventure", "冒険", "冒险", "المغامرات", "रोमांच", "مہم جوئیاں"],
  animals: ["animales", "animaux", "animais", "Tiere", "animali", "動物", "动物", "الحيوانات", "जानवर", "جانور"],
  fairies: ["hadas", "fées", "fadas", "Feen", "fate", "妖精", "仙女", "الجنيات", "परियाँ", "پریاں"],
  space: ["espacio", "espace", "espaço", "Weltraum", "spazio", "宇宙", "太空", "الفضاء", "अंतरिक्ष", "خلا"],
  unicorns: ["unicornios", "licornes", "unicórnios", "Einhörner", "unicorni", "ユニコーン", "独角兽", "وحيدات القرن", "यूनिकॉर्न", "ایک سینگ والے گھوڑے"],
  princesses: ["princesas", "princesses", "princesas", "Prinzessinnen", "principesse", "お姫さま", "公主", "الأميرات", "राजकुमारियाँ", "شہزادیاں"],
  superheroes: ["superhéroes", "super-héros", "super-heróis", "Superhelden", "supereroi", "スーパーヒーロー", "超级英雄", "الأبطال الخارقون", "सुपरहीरो", "سپر ہیرو"],
  robots: ["robots", "robots", "robôs", "Roboter", "robot", "ロボット", "机器人", "الروبوتات", "रोबोट", "روبوٹ"],
  trains: ["trenes", "trains", "comboios", "Züge", "treni", "電車", "火车", "القطارات", "रेलगाड़ियाँ", "ریل گاڑیاں"],
  vehicles: ["vehículos", "véhicules", "veículos", "Fahrzeuge", "veicoli", "乗り物", "交通工具", "المركبات", "वाहन", "گاڑیاں"],
  mermaids: ["sirenas", "sirènes", "sereias", "Meerjungfrauen", "sirene", "人魚", "美人鱼", "حوريات البحر", "जलपरियाँ", "جل پریاں"],
  elephants: ["elefantes", "éléphants", "elefantes", "Elefanten", "elefanti", "ゾウ", "大象", "الفيلة", "हाथी", "ہاتھی"],
  football: ["fútbol", "football", "futebol", "Fußball", "calcio", "サッカー", "足球", "كرة القدم", "फ़ुटबॉल", "فٹ بال"],
  sport: ["deporte", "sport", "desporto", "Sport", "sport", "スポーツ", "运动", "الرياضة", "खेल", "کھیل"],
  dance: ["baile", "danse", "dança", "Tanz", "danza", "ダンス", "舞蹈", "الرقص", "नृत्य", "رقص"],
  music: ["música", "musique", "música", "Musik", "musica", "音楽", "音乐", "الموسيقى", "संगीत", "موسیقی"],
  art: ["arte", "art", "arte", "Kunst", "arte", "アート", "艺术", "الفن", "कला", "فن"],
  nature: ["naturaleza", "nature", "natureza", "Natur", "natura", "自然", "自然", "الطبيعة", "प्रकृति", "قدرت"],
  friendship: ["amistad", "amitié", "amizade", "Freundschaft", "amicizia", "友情", "友谊", "الصداقة", "दोस्ती", "دوستی"],
  science: ["ciencia", "science", "ciência", "Wissenschaft", "scienza", "科学", "科学", "العلوم", "विज्ञान", "سائنس"],
  cooking: ["cocina", "cuisine", "culinária", "Kochen", "cucina", "料理", "烹饪", "الطبخ", "खाना बनाना", "کھانا پکانا"],
  reading: ["lectura", "lecture", "leitura", "Lesen", "lettura", "読書", "阅读", "القراءة", "पढ़ना", "پڑھنا"],
};
const ALIASES = {
  dragon: "dragons", dinosaur: "dinosaurs", pirate: "pirates", fairy: "fairies",
  unicorn: "unicorns", princess: "princesses", superhero: "superheroes",
  robot: "robots", train: "trains", mermaid: "mermaids", elephant: "elephants",
  adventure: "adventures", "fun adventure": "fun adventures", "magical adventure": "magical adventures",
  sports: "sport", dancing: "dance", "outer space": "space", "ڈائناسور": "dinosaurs",
};
const STATUS = {
  "en-GB": ["Translating profile details…", "Translation unavailable. Your original details are saved and can be edited."],
  "en-US": ["Translating profile details…", "Translation unavailable. Your original details are saved and can be edited."],
  es: ["Traduciendo los detalles del perfil…", "Traducción no disponible. Los datos originales están guardados y se pueden editar."],
  fr: ["Traduction des détails du profil…", "Traduction indisponible. Les informations originales sont enregistrées et modifiables."],
  pt: ["A traduzir os detalhes do perfil…", "Tradução indisponível. Os dados originais estão guardados e podem ser editados."],
  de: ["Profildetails werden übersetzt…", "Übersetzung nicht verfügbar. Die ursprünglichen Angaben sind gespeichert und können bearbeitet werden."],
  it: ["Traduzione dei dettagli del profilo…", "Traduzione non disponibile. I dati originali sono salvati e possono essere modificati."],
  ja: ["プロフィールを翻訳中…", "翻訳を利用できません。元の情報は保存されており、編集できます。"],
  "zh-CN": ["正在翻译个人资料…", "暂时无法翻译。原始信息已保存，可以编辑。"],
  ar: ["جارٍ ترجمة تفاصيل الملف…", "الترجمة غير متاحة. التفاصيل الأصلية محفوظة ويمكن تعديلها."],
  hi: ["प्रोफ़ाइल का अनुवाद हो रहा है…", "अनुवाद उपलब्ध नहीं है। मूल जानकारी सुरक्षित है और बदली जा सकती है।"],
  ur: ["پروفائل کی تفصیلات کا ترجمہ ہو رہا ہے…", "ترجمہ دستیاب نہیں۔ اصل تفصیلات محفوظ ہیں اور ان میں ترمیم کی جا سکتی ہے۔"],
};
const MAX_TEXT = 1000;
const MAX_PRIVATE_TEXT = 12000;
const CACHE_TTL = 5 * 60 * 1000;
const cache = new Map();
const pending = new Map();
const renders = new WeakMap();
let owner = null;
let generation = 0;
let config = {
  getUser: () => null,
  getLanguage: () => globalThis[Symbol.for("saint-angels-stories.ui-language")]?.lang || "en-GB",
  getStatus: null,
  getNativePlugin: () => {
    const cap = globalThis.Capacitor;
    if (cap?.getPlatform?.() !== "android" || !cap.isPluginAvailable?.("PrivateTranslation")) return null;
    return cap.Plugins?.PrivateTranslation || cap.registerPlugin?.("PrivateTranslation") || null;
  },
};

export function normalizeProfileLanguage(language) {
  const aliases = { en: "en-GB", zh: "zh-CN", "en-gb": "en-GB", "en-us": "en-US", "zh-cn": "zh-CN" };
  const normalized = aliases[String(language).toLowerCase()] || language;
  return PROFILE_LANGUAGES.includes(normalized) ? normalized : null;
}
export function profileLocalizationStatus(language, status = "unavailable") {
  const target = normalizeProfileLanguage(language) || "en-GB";
  const key = status === "pending" ? "profile_translation_pending" : status === "downloading" ? "private_translation_downloading" : ["download-required", "offline", "unsupported", "busy"].includes(status) ? `private_translation_${status.replaceAll("-", "_")}` : "profile_translation_unavailable";
  const supplied = config.getStatus?.(key);
  if (typeof supplied === "string" && supplied !== key) return supplied;
  if (["download-required", "offline", "downloading"].includes(status)) {
    const models = {
      "en-GB": "Connect to Wi-Fi to download the on-device language model.", "en-US": "Connect to Wi-Fi to download the on-device language model.",
      es: "Conéctate a Wi-Fi para descargar el modelo de idioma del dispositivo.", fr: "Connectez-vous au Wi-Fi pour télécharger le modèle de langue sur l’appareil.",
      pt: "Ligue-se ao Wi-Fi para descarregar o modelo de idioma no dispositivo.", de: "Mit WLAN verbinden, um das Sprachmodell auf das Gerät herunterzuladen.",
      it: "Collegati al Wi-Fi per scaricare il modello linguistico sul dispositivo.", ja: "Wi-Fiに接続して端末用の言語モデルをダウンロードしてください。", "zh-CN": "请连接 Wi-Fi，下载设备端语言模型。",
      ar: "اتصل بشبكة Wi-Fi لتنزيل نموذج اللغة على الجهاز.", hi: "डिवाइस पर भाषा मॉडल डाउनलोड करने के लिए वाई-फ़ाई से जुड़ें।", ur: "آلے پر زبان کا ماڈل ڈاؤن لوڈ کرنے کے لیے وائی فائی سے جڑیں۔",
    };
    return models[target];
  }
  return STATUS[target][status === "pending" ? 0 : 1];
}
function canonical(value) { return String(value).normalize("NFKC").toLocaleLowerCase().replace(/\s+/g, " ").trim(); }
const themeLookup = new Map();
for (const [key, row] of Object.entries(THEME_ROWS)) {
  themeLookup.set(canonical(key), key);
  for (const translated of row) themeLookup.set(canonical(translated), key);
}
for (const [alias, key] of Object.entries(ALIASES)) themeLookup.set(canonical(alias), key);
export function localizeProfileText(value, language, { sourceLanguage } = {}) {
  const target = normalizeProfileLanguage(language);
  if (!target || typeof value !== "string" || value.length > MAX_TEXT) return null;
  if (!value.trim()) return "";
  // Only explicit source-language metadata can authorize arbitrary verbatim text.
  if (normalizeProfileLanguage(sourceLanguage) === target) return value;
  const key = themeLookup.get(canonical(value));
  if (key) return target.startsWith("en-") ? key : THEME_ROWS[key][WORD_LANGUAGES.indexOf(target)];
  const pieces = value.split(/[,;،؛]/);
  if (pieces.length > 1) {
    const translated = pieces.map((piece) => localizeProfileText(piece.trim(), target));
    if (translated.every((piece) => piece !== null)) return translated.join(target === "ur" || target === "ar" ? "، " : ", ");
  }
  // Do not guess language, translate names, or partially expose free text.
  return null;
}
export function localizeProfileField(child, field, language) {
  if (!["interests", "appearance", "customIdea", "heroIdea"].includes(field)) return { status: "unavailable" };
  const original = child?.[field];
  const values = Array.isArray(original) && field === "interests" ? original : [original || ""];
  if (values.length > 20 || values.some((value) => typeof value !== "string") || values.join("").length > MAX_TEXT) return { status: "unavailable" };
  const translated = values.map((value) => localizeProfileText(value, language, { sourceLanguage: child?.profileLanguage }));
  if (translated.some((value) => value === null)) return { status: "unavailable" };
  return { status: "ready", text: translated.filter(Boolean).join(["ur", "ar"].includes(language) ? "، " : ", ") };
}

export function clearProfileLocalizationCache() {
  cache.clear();
  pending.clear();
  owner = null;
  generation += 1;
}
export function configureProfileLocalization(options = {}) {
  clearProfileLocalizationCache();
  config = { ...config, ...options };
}
function currentOwner() {
  const uid = config.getUser()?.uid || null;
  if (uid !== owner) {
    clearProfileLocalizationCache();
    owner = uid;
  }
  return uid;
}
function signature(child, field) { return JSON.stringify([child?.id || null, child?.[field] || "", child?.profileLanguage || null]); }
function remember(key, result) {
  cache.delete(key);
  if (cache.size >= 100) cache.delete(cache.keys().next().value);
  cache.set(key, { result, until: Date.now() + CACHE_TTL });
}
function nativeLanguage(language) { return language?.startsWith("en-") ? "en" : language === "zh-CN" ? "zh" : language; }
function preserveParts(text, names) {
  const safe = [...new Set((names || []).filter((name) => typeof name === "string" && name.trim() && name.length <= 100))].sort((a, b) => b.length - a.length).slice(0, 20);
  if (!safe.length) return [{ text, name: false }];
  const escaped = safe.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(${escaped.join("|")})(?![\\p{L}\\p{N}])`, "gu");
  const parts = [];
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    if (match.index > start) parts.push({ text: text.slice(start, match.index), name: false });
    parts.push({ text: match[0], name: true });
    start = match.index + match[0].length;
  }
  if (start < text.length) parts.push({ text: text.slice(start), name: false });
  return parts;
}
export async function translatePrivateText(text, language, options = {}) {
  const target = normalizeProfileLanguage(language);
  if (!target || typeof text !== "string" || text.length > MAX_PRIVATE_TEXT) return { status: "unavailable" };
  if (!text.trim()) return { status: "ready", text: "" };
  const local = localizeProfileText(text, target, { sourceLanguage: options.sourceLanguage });
  if (local !== null) return { status: "ready", text: local };
  const uid = currentOwner();
  const epoch = generation;
  if (!uid) return { status: "unavailable" };
  const key = JSON.stringify([uid, text, target, options.sourceLanguage || null, options.preserveNames || [], options.allowDownload !== false, options.wifiOnly !== false]);
  const hit = cache.get(key);
  if (hit?.until > Date.now()) return hit.result;
  if (pending.has(key)) return pending.get(key);
  if (pending.size >= 2) return { status: "busy" };
  const notify = (status) => { try { options.onStatus?.(status); } catch {} };
  notify("pending");
  const task = (async () => {
    try {
      const plugin = config.getNativePlugin();
      if (!plugin?.translate || !plugin?.detect) return { status: "unavailable" };
      let source = nativeLanguage(normalizeProfileLanguage(options.sourceLanguage));
      if (!source) {
        const detected = await plugin.detect({ text });
        if (detected?.status !== "ready" || typeof detected.language !== "string") return { status: detected?.status || "unavailable" };
        source = detected.language;
      }
      if (epoch !== generation || currentOwner() !== uid) return { status: "unavailable" };
      if (nativeLanguage(normalizeProfileLanguage(source)) === nativeLanguage(target)) return { status: "ready", text, language: source };
      const parts = preserveParts(text, options.preserveNames);
      if (parts.length > 40) return { status: "unavailable" };
      const output = [];
      for (const part of parts) {
        if (epoch !== generation || currentOwner() !== uid) return { status: "unavailable" };
        if (part.name || !/[\p{L}\p{N}]/u.test(part.text)) { output.push(part.text); continue; }
        const [, leading, core, trailing] = part.text.match(/^(\s*)(.*?)(\s*)$/s);
        const known = localizeProfileText(core, target);
        if (known !== null) { output.push(leading + known + trailing); continue; }
        const args = { text: core, source, target: nativeLanguage(target), allowDownload: false, wifiOnly: options.wifiOnly !== false };
        let result = await plugin.translate(args);
        if (result?.status === "download-required" && options.allowDownload !== false) {
          notify("downloading");
          result = await plugin.translate({ ...args, allowDownload: true });
        }
        if (result?.status !== "ready" || typeof result.text !== "string" || !result.text.trim() || result.text.length > MAX_PRIVATE_TEXT * 2 || result.text === core) return { status: ["download-required", "offline", "unsupported", "busy"].includes(result?.status) ? result.status : "unavailable" };
        output.push(leading + result.text.trim() + trailing);
      }
      return { status: "ready", text: output.join(""), language: source };
    } catch { return { status: "unavailable" }; }
  })().then((result) => {
    if (epoch === generation && currentOwner() === uid && result.status === "ready") remember(key, result);
    notify(result.status);
    return result;
  }).finally(() => { if (pending.get(key) === task) pending.delete(key); });
  pending.set(key, task);
  return task;
}
function profileNames(child) {
  return [child?.name, child?.pet, child?.bestFriend, child?.favToy].filter((name) => typeof name === "string" && name.trim());
}
async function display(element, child, field) {
  // Never overwrite editing controls; never put private originals in attributes.
  if (!element || ["INPUT", "TEXTAREA", "SELECT"].includes(element.tagName) || element.isContentEditable) return;
  const uid = currentOwner();
  const epoch = generation;
  const language = normalizeProfileLanguage(config.getLanguage()) || "en-GB";
  const source = signature(child, field);
  const token = {};
  renders.set(element, token);
  const local = localizeProfileField(child, field, language);
  element.dir = ["ur", "ar"].includes(language) ? "rtl" : "ltr";
  element.lang = language;
  const current = () => renders.get(element) === token && element.isConnected !== false && epoch === generation && currentOwner() === uid && (normalizeProfileLanguage(config.getLanguage()) || "en-GB") === language && signature(child, field) === source;
  element.textContent = local.status === "ready" ? local.text : profileLocalizationStatus(language, "pending");
  if (local.status === "ready") return local;
  if (!uid) { element.textContent = profileLocalizationStatus(language); return { status: "unavailable" }; }
  const original = child?.[field];
  const text = Array.isArray(original) ? original.join(", ") : typeof original === "string" ? original : "";
  if (text.length > MAX_TEXT || !["interests", "appearance", "customIdea", "heroIdea"].includes(field)) { element.textContent = profileLocalizationStatus(language); return { status: "unavailable" }; }
  const result = await translatePrivateText(text, language, { sourceLanguage: child?.profileLanguage, preserveNames: profileNames(child), onStatus: (status) => { if (current()) element.textContent = profileLocalizationStatus(language, status); } });
  if (!current()) return result;
  element.textContent = result.status === "ready" ? result.text : profileLocalizationStatus(language, result.status);
  return result;
}
export function displayProfileInterests(element, child) { return display(element, child, "interests"); }
export function displayProfileDescription(element, child, field = "appearance") { return display(element, child, field); }
