import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import { generateStory, normalizeStoryResult } from '../../services/ai-service.js';
import { normalizeCritic, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
import { PremiumQualityValidator } from '../../story-engine/validation/premium-quality-validator.js';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
test.beforeEach(t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('NETWORK_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw new Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw new Error('ADC_DISCOVERY_FORBIDDEN'); });
});
const clone = value => JSON.parse(JSON.stringify(value));
const fixture = () => ({
  title: 'Dimitrie and the Brass Compass',
  storyBible: { protagonistWant: 'Restore the compass', protagonistNeed: 'Test patiently', actTwoFlaw: 'Rushing misaligns the needle', worldRule: 'Only careful measurements restore directions', immutableTraits: ['kind magician', 'brass wand'] },
  beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'uncertainty to curiosity', obstacleOrReversal: 'the needle sticks', sensoryDetail: 'brass clicks' })),
  sections: Array.from({ length: 5 }, (_, scene) => `Dimitrie tested the compass and chose a better route because the needle was stuck. ${Array.from({ length: 156 }, (_, i) => `detail-${scene}-${i}`).join(' ')}. The ship settled as he returned home to sleep.`),
  continuitySummary: 'Dimitrie restored the compass through patient magic.', doorwayDiscovery: 'A paper doorway glows beside the wheel.',
  heroState: { chapterNumber: 1, powers: ['careful magic'], inventory: ['brass wand'] },
  usedSeed: { seedId: 'fixed-seed', category: 'magic', setting: 'Compass Quay', sidekick: 'none', hook: 'restore directions', mechanic: 'careful magic', problem: 'stuck compass', sensoryDetail: 'brass clicks', resolution: 'patient testing', plotFingerprint: 'fixed-fingerprint' },
});
const inputs = { name: 'Dimitrie', age: 7, language: 'en-GB', everlastingStory: true, coreDream: 'being a magician', chapterNumber: 1 };
const criticAt = score => normalizeCritic({ stakes: score, pacing: score, emotionalPayoff: score, dialogue: score, originality: score, weakestScenes: [], specificCritique: 'Coherent child-led chapter.' });
// Other gate tests must not accidentally exercise the conditional polish branch.
const goodCritic = criticAt(9);
function harness(overrides = {}) {
  return createPipelineContext({
    generateGeminiStory: async () => fixture(), applyPostProcessing: async ({ story }) => ({ story }),
    scoreFinalStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
    criticStory: async () => goodCritic, ...overrides,
  });
}
test('all rejected sevens fail closed and report the real best score, not zero', async () => {
  let calls = 0;
  const h = harness({ scoreFinalStoryQuality: () => ({ score: 7, passed: false, reasons: ['strengthen causality'] }), criticStory: async () => { calls++; return goodCritic; } });
  await assert.rejects(h.run(inputs), error => error.code === 'QUALITY_GATE_FAILED' && error.bestScore === 7 && error.diagnostics.length === 3);
  assert.equal(calls, 0); assert.ok(h.logs.some(log => log.includes('bestScore=7/10')));
});
test('numeric nine with a critical narrative defect cannot be accepted', async () => {
  const h = harness({ scoreFinalStoryQuality: () => ({ score: 9, passed: false, reasons: ['unrequested companion introduced'] }) });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' });
});
test('safe compliant eight is independently judged before being returned', async () => {
  let calls = 0;
  const h = harness({ criticStory: async () => { calls++; return goodCritic; } });
  const result = await h.run(inputs);
  assert.equal(result.qualityScore, 8); assert.equal(result.criticScores.weakestScore, 9); assert.equal(calls, 1);
});
test('critic overall score is the five-score average and never replaces the minimum-seven gate', () => {
  const mixed = normalizeCritic({ stakes: 10, pacing: 9, emotionalPayoff: 9, dialogue: 7, originality: 9.5 });
  assert.equal(mixed.overallScore, 8.9); assert.equal(mixed.weakestScore, 7); assert.equal(mixed.passed, true);
  const weak = normalizeCritic({ stakes: 10, pacing: 10, emotionalPayoff: 10, dialogue: 6, originality: 10 });
  assert.equal(weak.overallScore, 9.2); assert.equal(weak.passed, false);
});
for (const score of [8, 8.9, 9]) {
  test(`critic average ${score} ${score < 9 ? 'receives exactly one literary polish with all gates and critic repeated' : 'skips literary polish'}`, async () => {
    const requests = []; const judgedStories = []; let qualityCalls = 0; let postCalls = 0;
    const h = harness({
      generateGeminiStory: async ({ runtimeContext }) => {
        requests.push(clone(runtimeContext.storyInputs));
        const draft = fixture();
        if (requests.length > 1) draft.sections = draft.sections.map(section => section.replace('Dimitrie tested', 'Dimitrie polished'));
        return draft;
      },
      applyPostProcessing: async ({ story }) => { postCalls++; return { story }; },
      scoreFinalStoryQuality: () => { qualityCalls++; return { score: 8, passed: true, reasons: [] }; },
      criticStory: async ({ story }) => {
        judgedStories.push(story);
        // Mixed scores distinguish the average threshold from the weakest gate.
        return score === 8.9 ? normalizeCritic({ ...goodCritic, stakes: 10, dialogue: 7, originality: 9.5 })
          : score === 9 ? normalizeCritic({ ...goodCritic, stakes: 10, dialogue: 8 }) : criticAt(score);
      },
    });
    const result = await h.run(inputs);
    const passes = score < 9 ? 2 : 1;
    assert.equal(requests.length, passes); assert.equal(postCalls, passes); assert.equal(qualityCalls, passes); assert.equal(judgedStories.length, passes);
    assert.equal(result.criticScores.overallScore, score);
    if (score < 9) {
      assert.equal(requests[1].qualityRepair.repairKind, 'polish');
      assert.deepEqual(requests[1].qualityRepair.sections, fixture().sections);
      assert.deepEqual(requests[1].qualityRepair.storyBible, fixture().storyBible);
      assert.deepEqual(requests[1].qualityRepair.beatSheet, fixture().beatSheet);
      assert.deepEqual(requests[1].qualityRepair.usedSeed, fixture().usedSeed);
      assert.match(judgedStories[1], /Dimitrie polished/); assert.match(result.story, /Dimitrie polished/);
    } else assert.equal(requests[0].qualityRepair, null);
  });
}
test('critic average below eight skips polish and preserves acceptance when every dimension is at least seven', async () => {
  const requests = []; let judges = 0;
  const h = harness({
    generateGeminiStory: async ({ runtimeContext }) => { requests.push(clone(runtimeContext.storyInputs)); return fixture(); },
    criticStory: async () => { judges++; return criticAt(7.8); },
  });
  const result = await h.run(inputs);
  assert.equal(result.criticScores.overallScore, 7.8); assert.equal(result.criticScores.passed, true);
  assert.equal(judges, 1); assert.equal(requests.length, 1); assert.equal(requests[0].qualityRepair, null);
});
for (const defect of ['unsafe', 'under-length', 'over-length']) {
  test(`${defect} literary polish is rejected before the critic and cannot fall back to the approved original`, async () => {
    const requests = []; let judges = 0;
    const h = harness({
      generateGeminiStory: async ({ runtimeContext }) => {
        requests.push(clone(runtimeContext.storyInputs)); const draft = fixture();
        if (requests.length > 1) draft.sections = draft.sections.map(section => defect === 'unsafe' ? `${section} fuck.` : defect === 'under-length' ? 'Dimitrie rested safely at home.' : `${section} ${'extra '.repeat(100)}`);
        return draft;
      },
      criticStory: async () => { judges++; return criticAt(8); },
    });
    await assert.rejects(h.run(inputs), error => error.code === 'QUALITY_GATE_FAILED' && error.diagnostics.some(diagnostic => diagnostic.code === (defect === 'unsafe' ? 'CHILD_SAFETY_FAILED' : 'STORY_LENGTH_INVALID')));
    assert.ok(requests.length >= 2); assert.equal(requests[1].qualityRepair.repairKind, 'polish');
    assert.equal(requests.filter(request => request.qualityRepair?.repairKind === 'polish').length, 1); assert.equal(judges, 1);
  });
}
test('literary polish must pass narrative quality again and cannot reuse the original passing result', async () => {
  let generated = 0; let scored = 0; let judges = 0;
  const h = harness({
    generateGeminiStory: async () => { generated++; return fixture(); },
    scoreFinalStoryQuality: () => ++scored === 1 ? { score: 8, passed: true, reasons: [] } : { score: 9, passed: false, reasons: ['unrequested companion introduced'] },
    criticStory: async () => { judges++; return criticAt(8); },
  });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' });
  assert.ok(generated >= 2); assert.ok(scored >= 2); assert.equal(judges, 1);
});
test('a literary polish with a failing re-critic is not returned using its original approval', async () => {
  let judges = 0;
  const h = harness({ criticStory: async () => ++judges === 1 ? criticAt(8.9) : normalizeCritic({ ...goodCritic, dialogue: 6, weakestScenes: [2], specificCritique: 'Scene 2 lost purposeful dialogue during polish.' }) });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' });
  assert.ok(judges >= 2);
});
test('critic failure receives one targeted repair with actual draft and unchanged planning', async () => {
  const requests = []; let judges = 0;
  const h = harness({ generateGeminiStory: async ({ runtimeContext }) => { requests.push(clone(runtimeContext.storyInputs)); return fixture(); }, criticStory: async () => ++judges === 1 ? normalizeCritic({ ...goodCritic, dialogue: 6, weakestScenes: [3], specificCritique: 'Scene 3 needs a purposeful spoken question.' }) : goodCritic });
  const result = await h.run(inputs);
  assert.equal(result.criticScores.passed, true); assert.equal(requests.length, 2);
  assert.deepEqual(requests[1].qualityRepair.sections, fixture().sections);
  assert.deepEqual(requests[1].qualityRepair.rewriteScenes, [3]);
  assert.deepEqual(requests[1].qualityRepair.storyBible, fixture().storyBible);
  assert.match(requests[1].qualityGateFeedback, /Scene 3/);
});
test('repeated independent critic failure never falls back to an unapproved high score', async () => {
  let calls = 0;
  const h = harness({ criticStory: async () => { calls++; return normalizeCritic({ ...goodCritic, pacing: 6, weakestScenes: [2], specificCritique: 'The midpoint is unearned.' }); } });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' }); assert.equal(calls, 2);
});
test('unsafe post-processing cannot bypass the final safety gate or be fed to the critic', async () => {
  let calls = 0;
  const h = harness({ applyPostProcessing: async () => ({ story: 'fuck '.repeat(800) }), criticStory: async () => { calls++; return goodCritic; } });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' }); assert.equal(calls, 0);
});
test('substantial recycled wording is rejected, common three-word phrasing is not', () => {
  const { context } = createPipelineContext();
  assert.equal(context.hasRepetition('Dimitrie reached for the wheel. He reached for the compass.'), false);
  assert.equal(context.hasRepetition('the brass needle pointed to nowhere '.repeat(3)), true);
});
test('British closing speech is complete, but a truncated quote is not', () => {
  const validator = new PremiumQualityValidator();
  for (const quote of ['”', '’', '"', "'"]) assert.equal(validator.validate(`Dimitrie rested. Goodnight.${quote}`).warnings.some(w => w.type === 'incomplete_ending'), false);
  assert.equal(validator.validate('Dimitrie rested and').warnings.some(w => w.type === 'incomplete_ending'), true);
});
test('critic scene IDs cannot target planning beats outside the five prose scenes', () => {
  assert.deepEqual(normalizeCritic({ ...goodCritic, weakestScenes: [0, 6, 3, 3, 4] }).weakestScenes, [3, 4]);
});
test('actual prose repair skips replanning and enforces untouched scenes, seed and Bible', async t => {
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'test-no-network';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
  const ai = new GoogleGenAI({ apiKey: 'test-no-network' });
  const prototype = Object.getPrototypeOf(ai.models); const requests = [];
  const draft = fixture();
  const intercept = async request => {
    requests.push(request); const candidate = fixture();
    candidate.sections = candidate.sections.map(section => section.replace('Dimitrie tested', 'Dimitrie repaired'));
    candidate.storyBible.protagonistWant = 'An unrelated bakery'; candidate.usedSeed.seedId = 'untrusted-replacement';
    return { text: JSON.stringify(candidate), usageMetadata: { candidatesTokenCount: 0 } };
  };
  t.mock.method(prototype, 'generateContentInternal', intercept);
  t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [3] }, qualityGateFeedback: 'Repair scene 3 dialogue.' } } });
  assert.equal(requests.length, 1); assert.match(requests[0].config.systemInstruction, /SOLO SPOKEN DIALOGUE/);
  assert.match(requests[0].contents, /DRAFT-PRESERVING REPAIR/);
  assert.equal(result.sections[0], draft.sections[0]); assert.match(result.sections[2], /Dimitrie repaired/);
  assert.deepEqual(result.storyBible, draft.storyBible); assert.equal(result.usedSeed.seedId, draft.usedSeed.seedId);
  assert.equal(result.heroState.chapterNumber, 1);
});

test('actual literary polish uses one bounded Flash Lite request and preserves unlisted prose and canon', async t => {
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'offline-literary-polish';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
  const prototype = Object.getPrototypeOf(new GoogleGenAI({ apiKey: 'offline-only-never-sent' }).models);
  const requests = []; const draft = fixture();
  const intercept = async request => {
    requests.push(request);
    return { text: JSON.stringify({ sections: draft.sections.map(section => section.replace('Dimitrie tested', 'Dimitrie polished')), title: 'Untrusted title', heroState: { chapterNumber: 99 }, usedSeed: { seedId: 'untrusted-seed' } }) };
  };
  t.mock.method(prototype, 'generateContentInternal', intercept);
  t.mock.method(prototype, 'generateContentWithContinuation', () => { throw new Error('CONTINUATION_FORBIDDEN'); });
  const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [4, 5], repairKind: 'polish' }, qualityGateFeedback: 'Improve warmth and read-aloud rhythm without changing the plot.' } } });
  assert.equal(requests.length, 1); const request = requests[0];
  assert.equal(request.model, STORY_HELPER_MODEL);
  assert.deepEqual(request.config.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.equal(request.config.temperature, undefined); assert.equal(request.config.maxOutputTokens, 4096);
  assert.deepEqual(Object.keys(request.config.responseSchema.properties), ['sections']);
  assert.match(request.contents, /ONE TARGETED LITERARY POLISH/);
  assert.match(request.contents, /only literary polish pass/);
  assert.deepEqual(result.sections.slice(0, 3), draft.sections.slice(0, 3));
  assert.match(result.sections[3], /Dimitrie polished/); assert.match(result.sections[4], /Dimitrie polished/);
  assert.equal(result.title, draft.title); assert.deepEqual(result.storyBible, draft.storyBible); assert.deepEqual(result.beatSheet, draft.beatSheet);
  assert.equal(result.usedSeed.seedId, draft.usedSeed.seedId); assert.equal(result.heroState.chapterNumber, 1);
});

test('structured post-processing preserves accepted 849-word prose, paragraphs and final image', async () => {
  const { applyPostProcessing } = await import('../../story-engine/runtime/story-runtime.js');
  const story = Array.from({ length: 5 }, (_, scene) => `${Array.from({ length: scene === 4 ? 165 : 169 }, (_, i) => `scene${scene}-word${i}`).join(' ')}.`).join('\n\n');
  assert.equal(story.split(/\s+/u).length, 841);
  const result = await applyPostProcessing({ story, childName: 'Dimitrie', mode: 'long-surprise', language: 'en-GB', preserveContent: true });
  assert.equal(result.story, story); assert.ok(result.structuralValidation);
});
test('solo random and exhausted-bank seed selection never require an invented creature or visitor', async () => {
  const { createStorySeed } = await import('../../services/ai-service.js');
  for (let step = 0; step <= 100; step++) {
    const random = () => Math.min(0.999, step / 100);
    for (const usedSeedIds of [[], ['unused-seed']]) {
      const seed = createStorySeed([], random, { solo: true, usedSeedIds });
      assert.doesNotMatch(seed.problem, /creature|visitor/i); assert.doesNotMatch(seed.resolution, /people|listening all|asking a precise question/i);
    }
  }
});

test('under-length retries receive measured scene budgets without replanning or changing canon', async t => {
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'test-no-network';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
  const ai = new GoogleGenAI({ apiKey: 'test-no-network' });
  const prototype = Object.getPrototypeOf(ai.models); const requests = [];
  const draft = fixture();
  const intercept = async request => { requests.push(request); return { text: JSON.stringify({ sections: draft.sections }), usageMetadata: { candidatesTokenCount: 0 } }; };
  t.mock.method(prototype, 'generateContentInternal', intercept); t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [1, 2, 3, 4, 5], repairKind: 'length' }, qualityGateFeedback: '706 words, below the contractual minimum.' } } });
  assert.equal(requests.length, 1); assert.match(requests[0].contents, /MEASURED SECTION BUDGETS/);
  assert.match(requests[0].contents, /additionalWordsNeeded/); assert.match(requests[0].contents, /706 words/);
  assert.match(requests[0].contents, /Never add padding/);
  assert.equal(requests[0].model, STORY_HELPER_MODEL);
  assert.deepEqual(requests[0].config.thinkingConfig, { thinkingLevel: 'MINIMAL' });
  assert.equal(requests[0].config.temperature, undefined); assert.equal(requests[0].config.maxOutputTokens, 4096);
  assert.deepEqual(result.storyBible, draft.storyBible); assert.equal(result.usedSeed.seedId, draft.usedSeed.seedId);
  assert.equal(result.doorwayDiscovery, draft.doorwayDiscovery); assert.equal(result.heroState.chapterNumber, 1);
});
test('the actual length gate supplies counted scenes to the next bounded retry', async () => {
  const requests = [];
  const h = harness({ generateGeminiStory: async ({ runtimeContext }) => { requests.push(clone(runtimeContext.storyInputs)); const draft = fixture(); if (requests.length === 1) draft.sections = draft.sections.map(section => section.split(/\s+/u).slice(0, 120).join(' ') + '.'); return draft; } });
  const result = await h.run(inputs);
  assert.equal(result.qualityScore, 8); assert.equal(requests.length, 2);
  assert.equal(requests[1].qualityRepair.repairKind, 'length');
  assert.deepEqual(requests[1].qualityRepair.sectionWordCounts, [120, 120, 120, 120, 120]);
});
test('narrative rejection is repaired within the same bounded request with exact editorial feedback', async () => {
  const requests = []; let scores = 0;
  const h = harness({ generateGeminiStory: async ({ runtimeContext }) => { requests.push(clone(runtimeContext.storyInputs)); return fixture(); }, scoreFinalStoryQuality: () => ++scores === 1 ? { score: 8, passed: false, reasons: ['the child does not make enough meaningful choices or actions', 'the child\'s choices need clearer consequences'] } : { score: 9, passed: true, reasons: [] } });
  const result = await h.run(inputs);
  assert.equal(result.qualityScore, 9); assert.equal(requests.length, 2);
  assert.equal(requests[1].qualityRepair.repairKind, 'narrative');
  assert.match(requests[1].qualityGateFeedback, /meaningful choices/);
  assert.deepEqual(requests[1].qualityRepair.usedSeed, fixture().usedSeed);
});
test('compact quality repair returns prose only and ignores replacement metadata or protected scenes', async t => {
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'test-no-network';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
  const ai = new GoogleGenAI({ apiKey: 'test-no-network' });
  const prototype = Object.getPrototypeOf(ai.models); const requests = []; const draft = fixture();
  const intercept = async request => { requests.push(request); return { text: JSON.stringify({ sections: draft.sections.map(section => section.replace('Dimitrie tested', 'Dimitrie repaired')), title: 'Different story', doorwayDiscovery: 'Different doorway', heroState: { chapterNumber: 80 }, usedSeed: { seedId: 'replacement' } }), usageMetadata: { candidatesTokenCount: 0 } }; };
  t.mock.method(prototype, 'generateContentInternal', intercept); t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [2], repairKind: 'critic' }, qualityGateFeedback: 'Scene 2: a real child-led decision must change the outcome.' } } });
  assert.equal(requests.length, 1);
  assert.deepEqual(Object.keys(requests[0].config.responseSchema.properties), ['sections']);
  assert.match(requests[0].contents, /actual scene-level correction/); assert.match(requests[0].contents, /Scene 2/);
  assert.match(requests[0].config.systemInstruction, /three distinct purposeful choices/);
  assert.match(requests[0].config.systemInstruction, /MANDATORY EDITORIAL CORRECTIONS: Scene 2/);
  assert.match(requests[0].config.systemInstruction, /remove every mention and action/);
  assert.match(requests[0].config.systemInstruction, /only unlisted scenes are locked/);
  assert.equal(result.sections[0], draft.sections[0]); assert.match(result.sections[1], /Dimitrie repaired/); assert.equal(result.sections[4], draft.sections[4]);
  assert.equal(result.title, draft.title); assert.equal(result.doorwayDiscovery, draft.doorwayDiscovery); assert.equal(result.usedSeed.seedId, draft.usedSeed.seedId); assert.equal(result.heroState.chapterNumber, 1);
});
test('normalization requires exactly five non-empty actual strings before any coercion or slicing', () => {
  const draft = fixture();
  for (const sections of [draft.sections.slice(0, 4), [...draft.sections, draft.sections[0]], new Array(5), [null, ...draft.sections.slice(1)], [{ text: draft.sections[0] }, ...draft.sections.slice(1)], [200, ...draft.sections.slice(1)], ['', ...draft.sections.slice(1)]]) {
    assert.throws(() => normalizeStoryResult({ ...draft, sections }, inputs), { code: 'STORY_OUTPUT_INVALID' });
  }
});
test('a six-scene repair cannot bypass exact protected-scene restoration', async t => {
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'test-no-network';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
  const ai = new GoogleGenAI({ apiKey: 'test-no-network' }); const prototype = Object.getPrototypeOf(ai.models); const draft = fixture();
  const intercept = async () => ({ text: JSON.stringify({ sections: [...draft.sections.map(section => section.replace('Dimitrie tested', 'Dimitrie repaired')), draft.sections[0]] }), usageMetadata: { candidatesTokenCount: 0 } });
  t.mock.method(prototype, 'generateContentInternal', intercept); t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  await assert.rejects(generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [3], repairKind: 'critic' }, qualityGateFeedback: 'Scene 3 dialogue.' } } }), { code: 'STORY_OUTPUT_INVALID' });
});
