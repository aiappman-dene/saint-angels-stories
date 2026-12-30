import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import { STORY_LANGUAGES, countContentWords, hasPairedStoryDialogue, pairedSpeechSpans } from '../../public/modules/story-locale.js';
import { scoreLocalizedStoryQuality, requestedStoryCompanions } from '../../services/localized-story-quality.js';
import { createNarrativeBlueprint, formatNarrativeBlueprint, validateNarrativeBlueprint, normalizeChapterSummary, createStorySectionBudgets, storyLengthUnit } from '../../services/narrative-engine.js';
import { normalizeStoryResult, generateStory, GEMINI_MODEL } from '../../services/ai-service.js';
import { REQUIRED_STORY_MODEL, STORY_GEMINI_MODEL, STORY_HELPER_MODEL, criticStory, normalizeCritic } from '../../services/story-quality-passes.js';
import { assessNarrativeQuality } from '../../services/story-narrative-quality.js';
import { buildStoryMemoryContext } from '../../services/story-memory.js';

const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
test.beforeEach(t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('NETWORK_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw new Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw new Error('ADC_DISCOVERY_FORBIDDEN'); });
});

// Native-language unit fixtures, not generated or independently judged stories.
// Repeating these short passages calibrates deterministic counts only. No test
// claims literary fluency, semantic originality, real AI quality or live proof.
const FIXTURES = {
  'en-GB': { name: 'Dimitrie', family: 'Mum', title: 'The map at night', passage: 'Dimitrie noticed a missing line on the map and chose to test the route. “I can compare these marks,” Dimitrie said. The window was warm, the night was quiet, and sleep came after the repair.' },
  'en-US': { name: 'Dimitrie', family: 'Mom', title: 'The map at night', passage: 'Dimitrie noticed a missing line on the map and chose to test the route. “I can compare these marks,” Dimitrie said. The window was warm, the night was quiet, and sleep came after the repair.' },
  es: { name: 'Dimitrie', family: 'Mamá', title: 'El mapa de la noche', passage: 'Dimitrie observó el mapa y eligió probar otro camino. «Puedo comparar las marcas», dijo Dimitrie. La ventana mostraba una noche tranquila. Después de encontrar la línea, el sueño llegó con calma y una brisa suave.' },
  fr: { name: 'Dimitrie', family: 'Maman', title: 'La carte de la nuit', passage: 'Dimitrie remarqua le chemin et choisit de comparer les marques. « Je peux essayer cette idée », dit Dimitrie. La nuit était douce et calme. Une fois la carte réparée, le sommeil revint près de la fenêtre.' },
  pt: { name: 'Dimitrie', family: 'Mamãe', title: 'O mapa da noite', passage: 'Dimitrie observou o mapa e escolheu testar outro caminho. «Posso comparar as marcas», disse Dimitrie. A noite estava tranquila e a janela recebia uma brisa suave. Depois da descoberta, o sono chegou com paz e calma.' },
  de: { name: 'Dimitrie', family: 'Mama', title: 'Die Karte der Nacht', passage: 'Dimitrie bemerkte die Lücke und wählt einen anderen Weg auf der Karte. „Ich kann die Linien vergleichen“, sagte Dimitrie. Die Nacht war ruhig und warm. Nach der Entdeckung kam der Schlaf mit einem sanften Traum am Fenster.' },
  it: { name: 'Dimitrie', family: 'Mamma', title: 'La mappa della notte', passage: 'Dimitrie osservò la mappa e scelse di provare un altro sentiero. «Posso confrontare i segni», disse Dimitrie. La notte era tranquilla e la brezza dolce. Dopo la scoperta, il sonno portò pace e un sogno calmo.' },
  ja: { name: 'ひかり', family: 'お母さん', title: '夜の地図', passage: 'ひかりは地図の小さな線に気づいた。窓から見える道を選び、印をゆっくり比べた。「ここを確かめよう」とひかりは話した。紙の端をそろえると、帰り道が見つかった。静かな夜に、やさしい風が窓をなでた。ひかりは安心して目を閉じ、あたたかな夢を見ながら眠った。' },
  'zh-CN': { name: '小明', family: '妈妈', title: '夜晚的地图', passage: '小明发现地图上少了一条线，便选择仔细比较路边的标记。“我可以先试一试。”小明轻声说。纸张铺平后，回家的道路终于找到了。温暖的灯光照着窗台，安静的夜里有轻柔的风。小明安心地闭上眼睛，带着柔和的梦睡着了。' },
  ar: { name: 'ليلى', family: 'ماما', title: 'خريطة الليل', passage: 'لاحظت ليلى خطاً صغيراً في الخريطة واختارت أن تقارن العلامات قرب النافذة. «يمكنني تجربة هذا الطريق»، قالت ليلى. وجدت الطريق بعد المحاولة وصار الليل هادئاً. كان الضوء دافئاً والهواء لطيفاً، ثم جاء النوم مع حلم جميل وسلام.' },
  hi: { name: 'आशा', family: 'माँ', title: 'रात का नक्शा', passage: 'आशा ने नक्शे में एक छोटी रेखा देखी और दूसरे रास्ते को चुन लिया। “मैं इन निशानों को समझ सकती हूँ,” आशा ने कहा। कोशिश के बाद घर का रास्ता मिल गया। शांत रात में कोमल हवा आई और आशा सुरक्षित होकर एक प्यारा सपना देखते हुए नींद में सो गई।' },
  ur: { name: 'عائشہ', family: 'امی', title: 'رات کا نقشہ', passage: 'عائشہ نے نقشے پر ایک چھوٹی لکیر دیکھی اور دوسرا راستہ چن لیا۔ «میں ان نشانوں کو سمجھ سکتی ہوں»، عائشہ نے کہا۔ کوشش کے بعد گھر کا راستہ مل گیا۔ نرم ہوا کے ساتھ رات پرسکون تھی اور عائشہ محفوظ ہو کر خوبصورت خواب اور نیند میں سو گئی۔' },
};
const MODES = [
  { label: 'Quick Story', mode: 'random', storyType: 'quick', length: 'medium' },
  { label: 'Sleepy Story', mode: 'sleepy', storyType: 'sleepy', length: 'medium' },
  { label: 'Magic Adventure', mode: 'long-surprise', storyType: 'magic', length: 'long' },
  { label: 'Family Magic', mode: 'family-magic', storyType: 'family-magic', length: 'medium', family: true },
  { label: 'Everlasting', mode: 'long-surprise', storyType: 'everlasting', length: 'long', everlastingStory: true, chapterNumber: 1 },
];
const observations = [];
test.after(() => {
  if (process.env.LOCALIZED_QUALITY_EVIDENCE_PATH) fs.writeFileSync(process.env.LOCALIZED_QUALITY_EVIDENCE_PATH, JSON.stringify({ scope: 'Offline deterministic native-language count/identity/quote contracts. Prose samples are repeated unit fixtures, not live semantic or independent-model proof.', observations, liveProof: 'BLOCKED: strict £0 lock until 25 January 2027' }, null, 2) + '\n');
});
function candidate(language) {
  const fixture = FIXTURES[language];
  let section = '';
  const parts = ['ja', 'zh-CN'].includes(language) ? [...new Intl.Segmenter(language, { granularity: 'sentence' }).segment(fixture.passage)].map(part => part.segment) : [fixture.passage];
  let index = 0;
  while (countContentWords(section, language) < 170) section += (['ja', 'zh-CN'].includes(language) ? '' : ' ') + parts[index++ % parts.length];
  section = section.trim();
  const result = {
    title: fixture.title, sections: Array(5).fill(section), continuitySummary: fixture.passage,
    storyBible: { protagonistWant: 'Repair the map', protagonistNeed: 'Compare patiently', actTwoFlaw: 'Rushing', worldRule: 'Marks reveal the route', immutableTraits: ['map', 'patient voice'] },
    beatSheet: Array.from({ length: 6 }, (_, index) => ({ scene: index + 1, emotionalChange: 'uncertainty to reassurance', obstacleOrReversal: 'missing line', sensoryDetail: 'paper' })),
    usedSeed: { seedId: 'offline-unit-seed', setting: 'offline-unit-realm' }, doorwayDiscovery: fixture.title,
  };
  assert.ok(countContentWords(result.sections.join('\n\n'), language) <= 1050, language);
  return result;
}
function context(language, mode = MODES[0]) {
  const fixture = FIXTURES[language];
  return { ...mode, name: fixture.name, language, age: 7, interests: ['this unrequested interest is deliberately unused'],
    ...(mode.family ? { familyMagic: { enabled: true, familyMembers: [{ name: fixture.family }], childParticipants: [] } } : {}),
    ...(mode.everlastingStory ? { coreCanon: { coreDream: 'map making', heroIdentity: fixture.name, keyPowers: [], coreItems: ['map'], coreCompanions: [] } } : {}),
  };
}

test('all 12 locales × five active modes preserve native count, name, family and 0–10 score', async t => {
  for (const language of STORY_LANGUAGES) for (const mode of MODES) await t.test(`${language} / ${mode.label}`, () => {
    const draft = candidate(language); const inputs = context(language, mode);
    if (mode.family) draft.sections[0] += ` ${FIXTURES[language].family}`;
    const story = draft.sections.join('\n\n');
    const graph = validateNarrativeBlueprint(draft.sections, { childName: inputs.name, language, requireStandardLength: true });
    assert.equal(graph.passed, true, JSON.stringify(graph));
    assert.equal(graph.wordCount, countContentWords(story, language));
    assert.deepEqual(graph.sectionWordCounts, draft.sections.map(section => countContentWords(section, language)));
    const normalized = normalizeStoryResult(draft, inputs);
    assert.deepEqual(normalized.sections, draft.sections);
    assert.ok(countContentWords(normalized.continuitySummary, language) <= 60);
    const quality = scoreLocalizedStoryQuality(story, inputs, { sections: draft.sections });
    assert.equal(quality.score, 10, JSON.stringify(quality)); assert.equal(quality.passed, true, JSON.stringify(quality));
    assert.equal(quality.wordCount, graph.wordCount);
    assert.deepEqual(requestedStoryCompanions(inputs), mode.family ? [FIXTURES[language].family] : []);
    assert.equal(normalizeCritic({ stakes: 7, pacing: 7, emotionalPayoff: 7, dialogue: 7, originality: 7 }).passed, true);
    const plan = createNarrativeBlueprint({ childName: inputs.name, interests: [], language });
    assert.equal(JSON.parse(formatNarrativeBlueprint(plan)).language, language);
    observations.push({ language, mode: mode.label, units: graph.wordCount, sceneCounts: graph.sectionWordCounts, normalizedScore: quality.score, chapterSummaryUnits: countContentWords(normalized.continuitySummary, language), execution: 'EXECUTED_LOCAL', status: 'PASS' });
  });
});

test('Japanese and Chinese native scenes are not rejected as one whitespace word', () => {
  for (const language of ['ja', 'zh-CN']) {
    const draft = candidate(language);
    assert.equal(draft.sections[0].split(/\s+/u).length, 1);
    assert.ok(countContentWords(draft.sections[0], language) >= 170);
    assert.equal(normalizeStoryResult(draft, context(language)).language, language);
    const budgets = createStorySectionBudgets(draft.sections, { language, repairKind: 'length', rewriteScenes: [1, 3] });
    for (let index = 0; index < 5; index++) {
      assert.equal(budgets[index].measuredWords, countContentWords(draft.sections[index], language));
      assert.equal(budgets[index].targetWords, 180);
      assert.equal(budgets[index].additionalWordsNeeded, Math.max(0, 180 - budgets[index].measuredWords));
      assert.equal(budgets[index].rewrite, [1, 3].includes(index + 1));
    }
  }
});

test('paired native and localized speech supports nesting, apostrophes, spacing and exact offsets', () => {
  const good = [
    ['ja', 'ひかりは「道を選ぼう」と話した。'], ['ja', 'ひかりは『印を比べよう』と話した。'],
    ['ja', 'ひかりは「『左』を調べよう」と話した。'], ['zh-CN', '小明说：“我可以试试。”'],
    ['de', '„Ich kann vergleichen“, sagte Dimitrie.'], ['de', '»Ich kann vergleichen«, sagte Dimitrie.'],
    ['fr', '« Je peux essayer », dit Dimitrie.'], ['hi', 'आशा ने कहा, “मैं कोशिश करूँगी।”'],
    ['en-GB', "'I can’t move the gardener’s latch,' Dimitrie said."],
    ['en-GB', '“The pirates’ map is here,” Dimitrie said.'], ['en-GB', '‘I can try,’ Dimitrie said.'],
  ];
  for (const [language, text] of good) {
    assert.equal(hasPairedStoryDialogue(text, language), true, text);
    for (const [start, end] of pairedSpeechSpans(text, language)) assert.ok(text.slice(start, end).length > 2);
  }
  for (const text of ['「道を選ぼう', '『道を選ぼう', '「道を選ぼう』', '“I can try»', '«Je peux essayer”', '「外側『閉じない」', '“I can try', "The gardener's latch couldn't move.", 'The pirates’ map.', '「」', '“  ”', 'ひかり: 未完成']) assert.equal(hasPairedStoryDialogue(text, 'ja'), false, text);
});

test('native quote removal/mismatch remains mandatory regardless of a high normalized score', () => {
  for (const language of ['ja', 'zh-CN', 'hi']) {
    const draft = candidate(language); const inputs = context(language);
    const text = draft.sections.join('\n\n').replace(/[「」『』“”]/gu, '');
    const result = scoreLocalizedStoryQuality(text, inputs, { sections: draft.sections });
    assert.ok(result.score >= 8); assert.equal(result.passed, false); assert.ok(result.reasons.includes('include natural spoken character dialogue'));
  }
});

test('selected child and every requested family/companion are mandatory independently of score', () => {
  for (const language of STORY_LANGUAGES) {
    const draft = candidate(language); const inputs = context(language);
    const story = draft.sections.join('\n\n');
    const wrongChild = scoreLocalizedStoryQuality(story.replaceAll(inputs.name, 'Sofia'), inputs, { sections: draft.sections });
    assert.ok(wrongChild.score >= 8); assert.equal(wrongChild.passed, false);
    assert.ok(wrongChild.reasons.includes("preserve the selected child's name"));
    for (const extra of [
      { familyMagic: { enabled: true, familyMembers: [{ name: 'Missing Parent' }], childParticipants: [] } },
      { familyMagic: { enabled: true, familyMembers: [], childParticipants: [{ name: 'Missing Child' }] } },
      { requestedCompanions: ['Missing Companion'] },
      { recurring_character: 'Missing Friend' },
      { everlastingStory: true, storyMemory: { coreCanon: { coreCompanions: ['Missing Canon Companion'] } } },
      { everlastingStory: true, storyMemory: { heroState: { coreCanon: { coreCompanions: ['Missing Hero Companion'] } } } },
    ]) {
      const quality = scoreLocalizedStoryQuality(story, { ...inputs, ...extra }, { sections: draft.sections });
      assert.ok(quality.score >= 8); assert.equal(quality.passed, false); assert.ok(quality.reasons.some(reason => reason.includes('requested companions')));
    }
    const omittedDisabledFamily = scoreLocalizedStoryQuality(story, { ...inputs, familyMagic: { enabled: false, familyMembers: [{ name: 'Not participating' }] } }, { sections: draft.sections });
    assert.equal(omittedDisabledFamily.passed, true);
  }
  assert.deepEqual(requestedStoryCompanions({ everlastingStory: true, coreCanon: { coreCompanions: ['Canonical'] }, storyMemory: { coreCanon: { coreCompanions: ['Stale'] } }, familyMagic: { enabled: true, familyMembers: ['Parent', { name: 'Canonical' }], childParticipants: [{ name: 'Sibling' }] }, recurring_character: 'Friend', interests: ['Unrequested animal'] }), ['Canonical', 'Parent', 'Sibling', 'Friend']);
});

test('eleven equally weighted checks map mathematically to ten without lowering the eight-point threshold', () => {
  const draft = candidate('es'); const inputs = context('es'); const story = draft.sections.join('\n\n');
  const perfect = scoreLocalizedStoryQuality(story, inputs, { sections: draft.sections });
  assert.equal(perfect.score, 10); assert.equal(perfect.totalChecks, 11);
  const oneFailure = scoreLocalizedStoryQuality(story + ' TODO', inputs, { sections: draft.sections });
  assert.equal(oneFailure.passedChecks, 10); assert.equal(oneFailure.score, 100 / 11); assert.equal(oneFailure.passed, true);
  const twoFailures = scoreLocalizedStoryQuality(story.replace(/observó|eligió|encontrar/gu, 'miró') + ' TODO', inputs, { sections: draft.sections });
  assert.equal(twoFailures.passedChecks, 9); assert.equal(twoFailures.score, 90 / 11); assert.equal(twoFailures.passed, true);
  const threeFailures = scoreLocalizedStoryQuality(story.replace(/observó|eligió|encontrar/gu, 'miró') + ' TODO', inputs, { sections: draft.sections.slice(0, 4) });
  assert.equal(threeFailures.passedChecks, 8); assert.equal(threeFailures.score, 80 / 11); assert.equal(threeFailures.passed, false);
  assert.equal(scoreLocalizedStoryQuality(story, inputs, { safe: false, sections: draft.sections }).passed, false);
  assert.equal(scoreLocalizedStoryQuality(story, inputs, { safe: 'true', sections: draft.sections }).passed, false);
});

test('750–1050 locale-aware total limits remain inclusive and native scene minima remain 35', () => {
  for (const language of STORY_LANGUAGES) {
    const draft = candidate(language); const inputs = context(language);
    const story = draft.sections.join('\n\n');
    function prefixAt(count) {
      const expanded = story.repeat(3);
      if (['ja', 'zh-CN'].includes(language)) {
        const ends = [...new Intl.Segmenter(language, { granularity: 'word' }).segment(expanded)].filter(part => part.isWordLike).map(part => part.index + part.segment.length);
        return expanded.slice(0, ends[count - 1]);
      }
      return expanded.trim().split(/\s+/u).slice(0, count).join(' ');
    }
    for (const units of [749, 750, 1050, 1051]) {
      const text = prefixAt(units); assert.equal(countContentWords(text, language), units);
      const quality = scoreLocalizedStoryQuality(text, inputs, { sections: draft.sections });
      assert.equal(quality.reasons.some(reason => reason.includes('750-1050')), units < 750 || units > 1050, `${language} ${units}`);
      assert.equal(quality.passed, units >= 750 && units <= 1050, `${language} ${units}: ${JSON.stringify(quality)}`);
    }
    for (const units of [34, 35]) {
      const sections = [prefixAt(units), ...draft.sections.slice(1)];
      const graph = validateNarrativeBlueprint(sections, { language, childName: inputs.name, requireStandardLength: true });
      assert.equal(graph.defects.some(defect => defect.includes('beat 1 is too short')), units < 35, language);
    }
  }
});

test('summary cap is locale-aware, retains complete fitting sentences, and does not change canonical/rolling ledgers', () => {
  assert.equal(countContentWords(normalizeChapterSummary('go '.repeat(100) + '.', 'en-GB'), 'en-GB'), 60);
  assert.equal(normalizeChapterSummary('One complete sentence. ' + 'go '.repeat(100) + '.', 'en-GB'), 'One complete sentence.');
  assert.equal(normalizeChapterSummary('First. Second. Third. Fourth.', 'en-GB'), 'First. Second. Third.');
  for (const language of STORY_LANGUAGES) {
    const draft = candidate(language); const inputs = context(language);
    const prior = { coreCanon: { coreDream: 'Original permanent dream', heroIdentity: inputs.name, keyPowers: ['original power'], coreItems: ['original item'], coreCompanions: [] }, powers: Array.from({ length: 100 }, (_, index) => `power-${index}`), inventory: Array.from({ length: 100 }, (_, index) => `item-${index}`), visitedRealms: Array.from({ length: 100 }, (_, index) => `realm-${index}`), usedSeedIds: Array.from({ length: 100 }, (_, index) => `seed-${index}`), chapterNumber: 1 };
    const rollingSummary = 'Anchored original dream. ' + 'rolling '.repeat(100);
    const snapshot = structuredClone(prior);
    draft.continuitySummary = FIXTURES[language].passage.repeat(10);
    const result = normalizeStoryResult(draft, { ...inputs, everlastingStory: true, chapterNumber: 2, heroState: prior, rollingSummary });
    assert.ok(countContentWords(result.continuitySummary, language) <= 60);
    assert.ok(result.continuitySummary.length <= 360);
    assert.equal(result.heroState.continuitySummary, result.continuitySummary);
    assert.deepEqual(result.coreCanon, prior.coreCanon); assert.deepEqual(prior, snapshot);
    assert.ok(result.heroState.powers.includes('power-0')); assert.ok(result.heroState.powers.includes('power-99'));
    assert.ok(result.heroState.inventory.includes('item-99')); assert.ok(result.heroState.visitedRealms.includes('realm-99'));
    assert.ok(result.heroState.usedSeedIds.includes('seed-99'));
    assert.equal(buildStoryMemoryContext({ everlastingStory: true, heroState: prior, rollingSummary }).rollingSummary, rollingSummary.trim().slice(0, 800));
  }
  const segmenter = Intl.Segmenter;
  try {
    Intl.Segmenter = undefined;
    for (const language of ['ja', 'zh-CN']) {
      const summary = normalizeChapterSummary(FIXTURES[language].passage.repeat(10), language);
      assert.ok(countContentWords(summary, language) <= 60); assert.ok(summary.length <= 360); assert.doesNotMatch(summary, /[\uD800-\uDBFF]$/u);
    }
  } finally { Intl.Segmenter = segmenter; }
});

test('localized scene metadata does not mistake short spoken paragraphs for short scenes', () => {
  const draft = candidate('ja'); const inputs = context('ja');
  const story = draft.sections.join('\n\n').replaceAll('「ここを確かめよう」', '\n\n「ここを確かめよう」\n\n');
  assert.equal(scoreLocalizedStoryQuality(story, inputs, { sections: draft.sections }).passed, true);
  const malformed = [null, {}, [], draft.sections.slice(0, 4), [...draft.sections, draft.sections[0]], new Array(5), [12, ...draft.sections.slice(1)]];
  for (const sections of malformed) assert.ok(scoreLocalizedStoryQuality(story, inputs, { sections }).reasons.includes('preserve five substantial sections'));
});

test('English narrative retained companion names are hard requirements and interests remain optional', () => {
  const report = assessNarrativeQuality('Dimitrie measured the broken latch. He repaired the wheel. A parrot watched.', { childName: 'Dimitrie', requestedCompanions: [{ name: 'Missing Parent' }], interests: ['parrot'] });
  assert.equal(report.passed, false); assert.ok(report.defects.some(defect => defect.includes('requested companions must'))); assert.ok(report.defects.some(defect => defect.includes('unrequested companion')));
  const native = candidate('ja'); const nativeReport = assessNarrativeQuality(native.sections.join('\n\n'), { language: 'ja', childName: FIXTURES.ja.name, sections: native.sections, requireStandardLength: true });
  assert.equal(nativeReport.wordCount, countContentWords(native.sections.join('\n\n'), 'ja'));
  assert.equal(nativeReport.defects.some(defect => /at least 750|within 1050|spoken character dialogue|five substantial sections/u.test(defect)), false);
  // English semantic checks are not claimed as a native-language semantic scorer.
});

test('writer defaults to Flash and helpers to Flash Lite without environment or availability probes', () => {
  const env = { ...process.env }; delete env.GEMINI_MODEL; delete env.GEMINI_HELPER_MODEL;
  const output = spawnSync(process.execPath, ['--input-type=module', '-e', "globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); }; const {GEMINI_MODEL} = await import('./services/ai-service.js'); const {STORY_GEMINI_MODEL, REQUIRED_STORY_MODEL, STORY_HELPER_MODEL} = await import('./services/story-quality-passes.js'); console.log(JSON.stringify([GEMINI_MODEL, STORY_GEMINI_MODEL, REQUIRED_STORY_MODEL, STORY_HELPER_MODEL]));"], { cwd: new URL('../..', import.meta.url), env, encoding: 'utf8' });
  assert.equal(output.status, 0, output.stderr); assert.deepEqual(JSON.parse(output.stdout.trim()), ['gemini-3.5-flash', 'gemini-3.5-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite']);
  assert.equal(REQUIRED_STORY_MODEL, 'gemini-3.5-flash'); assert.equal(GEMINI_MODEL, STORY_GEMINI_MODEL);
  assert.equal(STORY_HELPER_MODEL, 'gemini-3.5-flash-lite');
  for (const file of ['../../services/ai-service.js', '../../services/story-quality-passes.js']) assert.doesNotMatch(fs.readFileSync(new URL(file, import.meta.url), 'utf8'), /gemini-2\.5/u);
});

test('intercepted native repair and critic requests carry locale budgets, names and Flash Lite helper config', async t => {
  const keys = ['GOOGLE_CLOUD_PROJECT', 'GCP_PROJECT_ID', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'];
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  process.env.GOOGLE_CLOUD_PROJECT = 'offline-localized-repair'; delete process.env.GEMINI_API_KEY; delete process.env.GOOGLE_API_KEY;
  t.after(() => { for (const [key, value] of Object.entries(saved)) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  const prototype = Object.getPrototypeOf(new GoogleGenAI({ vertexai: true, project: 'offline-localized-repair', location: 'global' }).models);
  const requests = []; let response;
  const intercept = async request => { requests.push(request); return { text: JSON.stringify(response), usageMetadata: { candidatesTokenCount: 0 } }; };
  // Both SDK paths terminate here before networking, ADC or provider billing.
  t.mock.method(prototype, 'generateContentInternal', intercept); t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  for (const language of ['ja', 'zh-CN', 'hi']) {
    const draft = candidate(language); const inputs = context(language);
    response = { sections: draft.sections };
    const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, repairKind: 'length', rewriteScenes: [1, 2, 3, 4, 5] } } } });
    assert.deepEqual(result.sections, draft.sections);
    const request = requests.at(-1); assert.equal(request.model, STORY_HELPER_MODEL);
    assert.deepEqual(Object.keys(request.config.responseSchema.properties), ['sections']);
    assert.deepEqual(request.config.thinkingConfig, { thinkingLevel: 'MINIMAL' });
    assert.equal(request.config.temperature, undefined); assert.equal(request.config.maxOutputTokens, 4096);
    const line = request.contents.split('\n').find(line => line.startsWith('MEASURED SECTION BUDGETS: '));
    const budgets = JSON.parse(line.slice('MEASURED SECTION BUDGETS: '.length).split(']. ')[0] + ']');
    assert.deepEqual(budgets.map(budget => budget.measuredWords), draft.sections.map(section => countContentWords(section, language)));
    assert.ok(budgets.every(budget => budget.language === language && budget.lengthUnit === storyLengthUnit(language)));
    assert.match(request.config.systemInstruction, /at most 60/u); assert.match(request.config.systemInstruction, /The only permitted companions are exactly \[\]/u);
    assert.match(request.config.systemInstruction, /never add an unrequested sibling, animal sidekick, guide or rescuer/u);
    assert.match(request.config.systemInstruction, /rival is not an accompanying helper/u);
    assert.match(request.config.systemInstruction, /Interests are optional/u); assert.match(request.contents, /Never add padding/u);
  }
  response = { stakes: 7, pacing: 7, emotionalPayoff: 7, dialogue: 7, originality: 7, weakestScenes: [], specificCritique: 'Intercepted local critic fixture, not semantic judgement.' };
  const judged = await criticStory({ story: candidate('ja').sections.join('\n\n'), language: 'ja', requestContext: { childName: FIXTURES.ja.name, mode: 'family-magic', familyMagic: { enabled: true }, requestedCompanions: [FIXTURES.ja.family] } });
  assert.equal(judged.passed, true); assert.equal(judged.weakestScore, 7); assert.equal(requests.length, 4);
  assert.equal(judged.overallScore, 7);
  assert.equal(requests.at(-1).model, STORY_HELPER_MODEL); assert.ok(requests.at(-1).contents.includes(FIXTURES.ja.family)); assert.ok(requests.at(-1).contents.includes('family-magic'));
  assert.ok(requests.at(-1).config.responseSchema.properties.stakes);
  assert.deepEqual(requests.at(-1).config.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.equal(requests.at(-1).config.temperature, undefined); assert.equal(requests.at(-1).config.maxOutputTokens, 900);
  assert.equal(normalizeCritic({ ...response, dialogue: 6 }).passed, false);
});
