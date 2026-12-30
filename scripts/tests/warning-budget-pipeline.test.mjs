import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
import { createStoryBudget, createJobCostReservation, boundRequestInput } from '../../services/story-cost-budget.js';
import { STORY_BUDGET_ENV, STORY_CALL_LIMITS, STORY_INPUT_TOKEN_CEILING } from '../../config/story-budget.js';
import { countContentWords } from '../../public/modules/story-locale.js';
import { DREAMBRAIN_SYSTEM_PROMPT } from '../../services/ai-service.js';

const NOW = Date.parse('2026-12-29T12:00:00Z');
const FLASH = STORY_BUDGET_ENV.GEMINI_MODEL;
const HELPER = STORY_BUDGET_ENV.GEMINI_HELPER_MODEL;
const sdkModels = Object.getPrototypeOf(new GoogleGenAI({ apiKey: 'offline-never-sent' }).models);
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
const clone = structuredClone;
const MODES = [
  { label: 'Quick Story', mode: 'random', storyType: 'quick', length: 'medium' },
  { label: 'Sleepy Story', mode: 'sleepy', storyType: 'sleepy', length: 'medium' },
  { label: 'Magic Adventure', mode: 'long-surprise', storyType: 'magic', length: 'long' },
  { label: 'Family Magic', mode: 'family-magic', storyType: 'family-magic', length: 'medium', familyMagic: { enabled: true, familyMembers: [{ name: 'Mum' }] } },
  { label: 'Everlasting', mode: 'long-surprise', storyType: 'everlasting', length: 'long', everlastingStory: true, chapterNumber: 30 },
];

// Original offline prose, not live generated text or a semantic-quality claim.
// The REAL local safety/length/narrative gates run; their scores/passes are not mocked.
// Only SDK transport supplies critic JSON; the real independent gate consumes it.
function sections(family = false) {
  return [
    `Dimitrie measured the brass wheel beside the harbour door and noticed a missing tooth. The bridge had stopped halfway across the little stream, leaving the garden path blocked. He placed his map on a flat stone and compared its drawing with the mechanism. A folded corner showed a narrow route beneath the handrail, but that passage ended at the same wheel. Dimitrie chose to examine the wooden handle before trying to turn it. "The marks might show what moved," he said, tracing a line with one fingertip. The copper smelled like pennies after rain. He counted the spaces between the teeth, then checked the small pieces resting in a tray. One piece fitted the gap, although its base was thicker than the others. Instead of forcing it into place, he set it beside the drawing. That allowed him to see where the handle had rubbed a pale stripe into the wood. ${family ? 'Mum stood nearby and held the map while Dimitrie made the next measurement.' : 'The stripe curved towards a loose screw beneath the rim, showing where his investigation should continue.'}`,
    `Dimitrie tested the loose screw with the little key hanging from the gate. It turned once, and the handle shifted sideways rather than forwards. The bridge moved a finger width, so he marked that distance on the map. He had hoped the first test would clear the passage, but the tooth still caught against the copper strip. Dimitrie compared the stripe with his new mark and chose a slower approach. "I need to support this edge first," he said. Beneath the stone shelf lay three smooth wooden wedges in different sizes. He selected the shortest one and slid it under the strip without bending the metal. The stream carried a leaf beneath the bridge, revealing how little clearance remained. Dimitrie withdrew the wedge and measured the gap again. Because the narrow end was too thin, the weight had tilted it. He turned the same wedge around and recorded the change, keeping each useful result instead of starting over. The rougher edge now rested steadily against the stone, but another part of the wheel still needed attention.`,
    `Dimitrie examined the lower wheel through an opening in the railing. A cotton ribbon had slipped around its spindle and tightened when he moved the handle. He followed the ribbon to a knot beneath the shelf, where a tiny wooden tag had become trapped. The first idea had helped the upper strip, but it could not free this separate obstruction. Dimitrie changed his strategy and placed the key back on its hook. He chose to loosen the knot with his fingertips instead of cutting the ribbon. As a result, the tag slid out without losing its carved markings. "This belongs above the spindle," he said, comparing its outline with the map. He threaded the ribbon through an empty loop and held it away from the turning parts. That allowed the lower wheel to move freely when he tested it. The map's folded corner showed exactly this loop, a clue he had missed while watching the larger handle. Dimitrie smiled at the small discovery, then checked the wooden support before returning to the missing tooth.`,
    `Dimitrie fitted the thicker tooth into the measured gap and held the wheel steady. Its base sat level now that the wedge supported the copper strip. He adjusted the screw one quarter turn, then tested the handle without pushing hard. The cleared mechanism clicked into place, so the bridge opened safely across the stream. Dimitrie crossed halfway and compared the handrail with the drawing, checking that nothing leaned towards the water. He returned to secure the ribbon above the spindle, leaving enough length for the tag to hang without catching. The repaired wheel turned smoothly through another complete test. Instead of putting every spare piece into the mechanism, he sorted them back into their tray. That left the useful parts easy to find next time. The path was restored because each measurement had changed his next choice. Dimitrie marked the final position on the map and wrote a short explanation beside the drawing. A stripe of evening light reached the gate, and he could walk home without any unfinished problem tugging at his thoughts.`,
    `Dimitrie returned the key to its hook and closed the tray beneath the stone shelf. He compared his final marks with the first measurements, remembering how the sideways movement had revealed the hidden ribbon. The garden path lay open behind him, and the stream carried its leaf beyond the bridge. He folded the map carefully so the new explanation stayed on the outside. At home, Dimitrie washed the copper smell from his hands and placed the map beside his bed. He was proud of the patient choices that had restored the crossing. A small doorway pattern appeared along the folded paper, promising another discovery on a different evening. Tonight there was nothing more to mend. Dimitrie tucked the cover around his feet and rested his cheek against the pillow. He pictured the little wedge holding its place beneath the wheel, steady without needing to be watched. His fingers relaxed beside the map as the garden settled beyond the window. Sleep arrived with the remembered shape of that useful piece of wood, and the bridge remained open for morning.`,
  ];
}
const bible = { protagonistWant: 'Restore the bridge', protagonistNeed: 'Compare patiently', actTwoFlaw: 'Watching only the large handle', worldRule: 'Measurements reveal obstructions', immutableTraits: ['map maker', 'brass key'] };
const beats = Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'uncertainty to reassurance', obstacleOrReversal: 'wheel catches', sensoryDetail: 'copper and wood' }));

// Atomic in-memory DB: real production reservations/settlements, no emulator,
// Firestore client, listeners, ADC discovery or network calls.
function database() {
  const docs = new Map();
  const ref = path => ({ path, collection: name => collection(`${path}/${name}`) });
  const collection = path => ({ doc: id => ref(`${path}/${id}`) });
  const db = { collection, async runTransaction(fn) {
    const writes = [];
    const result = await fn({
      async get(r) { assert.equal(writes.length, 0); const data = docs.get(r.path); return { exists: data !== undefined, data: () => clone(data) }; },
      set(r, data, options) { writes.push({ r, data, merge: options?.merge }); },
      update(r, data) { assert.ok(docs.has(r.path)); writes.push({ r, data, merge: true }); },
    });
    for (const { r, data, merge } of writes) docs.set(r.path, clone(merge ? { ...docs.get(r.path), ...data } : data));
    return result;
  } };
  return { db, docs };
}

function offline(t) {
  t.mock.method(globalThis, 'fetch', () => { throw Error('NETWORK_FORBIDDEN'); });
  t.mock.method(Math, 'random', () => 0.25);
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw Error('ADC_FORBIDDEN'); });
  for (const method of ['generateContentInternal', 'generateContentWithContinuation']) t.mock.method(sdkModels, method, async () => { throw Error('LIVE_MODEL_FORBIDDEN'); });
  const previous = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'offline-fixture-no-cloud';
  t.after(() => previous === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previous);
  // Collapse only transport backoff; real job deadlines remain in force.
  const timer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', (fn, delay, ...args) => timer(fn, delay <= 1000 ? 0 : delay, ...args));
}

async function chargedPipeline(t, f, input, id, { padToCeiling = true } = {}) {
  const logs = [], dispatches = [], stageAttempts = new Map();
  const requestBounds = [];
  let currentStage, critics = 0;
  const reserve = createJobCostReservation({ db: f.db, jobId: id, workerId: 'offline-worker', environment: 'production', now: () => NOW, logger: row => logs.push(row) });
  const budget = createStoryBudget({ env: { ...STORY_BUDGET_ENV, GOOGLE_CLOUD_LOCATION: 'global' }, now: () => NOW, reserve, logger: row => logs.push(row) });
  // Model transport fixture enriches each ACTUAL request to the complete reviewed
  // 32768 software input envelope BEFORE real admission/reservation. The very
  // same padded contents are dispatched; nothing skips/no-ops preflight.
  const beforeAttempt = budget.beforeAttempt;
  budget.beforeAttempt = async (req, stage) => {
    currentStage = stage;
    const c = req.config;
    const rawBound = Buffer.byteLength(JSON.stringify({ contents: req.contents, systemInstruction: c.systemInstruction || '',
      responseSchema: c.responseSchema || c.responseJsonSchema || {}, responseMimeType: c.responseMimeType || '' }), 'utf8') + 1024;
    assert.ok(rawBound <= STORY_INPUT_TOKEN_CEILING, `${id} ${stage} actual production bound ${rawBound} exceeds ${STORY_INPUT_TOKEN_CEILING}`);
    const unpaddedBound = boundRequestInput(req);
    requestBounds.push({ stage: stage === 'critic' && critics > 0 ? 'recritic' : stage, bound: unpaddedBound });
    if (stage === 'writer') assert.ok(req.config.systemInstruction.startsWith(DREAMBRAIN_SYSTEM_PROMPT), 'current Dreambrain policy reaches admission and dispatch, never the retired framework');
    if (stage === 'planning' || stage === 'writer' || stage === 'polish') {
      const text = `${req.config.systemInstruction || ''}\n${req.contents}`;
      for (const rule of [/minimum quality 8\/10/, /three distinct purposeful choices/, /750–1050/, /unique.*sleep/i,
        /Requested companions:/, /Permitted genre-native fictional living cast:/,
        /Introduce each chosen character by name, role and motive before acting/,
        /Never invent an unrequested sibling, real person or rescuer/,
        /Explicit solo=false overrides accompanying helpers; parent exclusions override all cast/,
        /The child remains the decisive solver/,
        /FANTASY SAFETY/, /non-injuring victory/, /No gore, injury, cruelty/, /ADVENTURE PROMISE/]) assert.match(text, rule);
      if (input.everlastingStory && input.coreCanon) {
        assert.ok(text.includes(input.coreCanon.coreDream));
        assert.ok(text.includes(input.coreCanon.heroIdentity));
      }
      if (stage === 'planning') {
        const line = req.contents.split('\n').find(value => value.startsWith('Request context: '));
        const context = JSON.parse(line.slice('Request context: '.length));
        assert.ok(context.recentChapters.length <= 3);
        if (input.coreCanon) assert.deepEqual(context.coreCanon, input.coreCanon);
      }
    }
    if (padToCeiling) req.contents += ' '.repeat(STORY_INPUT_TOKEN_CEILING - unpaddedBound);
    assert.ok(boundRequestInput(req) <= STORY_INPUT_TOKEN_CEILING);
    return beforeAttempt(req, stage);
  };
  const intercept = async req => {
    assert.ok(boundRequestInput(req) <= STORY_INPUT_TOKEN_CEILING);
    if (padToCeiling) assert.equal(boundRequestInput(req), STORY_INPUT_TOKEN_CEILING);
    assert.equal(req.config.maxOutputTokens, STORY_CALL_LIMITS[currentStage].maxOutputTokens);
    assert.equal(req.model, currentStage === 'writer' ? FLASH : HELPER);
    assert.deepEqual(req.config.thinkingConfig, { thinkingLevel: currentStage === 'writer' ? 'LOW' : 'MINIMAL' });
    assert.equal(req.config.automaticContinuation, false);
    assert.equal(req.config.httpOptions.retryOptions.attempts, 1);
    const key = `${currentStage}-${critics}`;
    const number = (stageAttempts.get(key) || 0) + 1; stageAttempts.set(key, number);
    dispatches.push(currentStage);
    const persisted = f.docs.get(`jobs/${id}`).storyCostBudget;
    assert.equal(persisted.attempts, dispatches.length, 'every real mock dispatch has durable allocation first');
    if (number < 3) throw Object.assign(Error('offline explicit provider rejection'), { status: number === 1 ? 429 : 503 });
    let value;
    if (currentStage === 'planning') value = { storyBible: bible, beatSheet: beats };
    else if (currentStage === 'critic') {
      critics++;
      const score = critics === 1 ? 8.5 : 9;
      // The current critic schema requires semantic dimensions too. Omitting
      // them correctly fails the real gate; it must not turn polish into repair.
      value = { stakes: score, pacing: score, emotionalPayoff: score, dialogue: score, originality: score,
        cohesion: score, plotMomentum: score, weakestScenes: [4, 5], specificCritique: 'Review the final transition and preserve the measured solution.' };
    } else if (currentStage === 'polish') value = { sections: sections(input.familyMagic?.enabled) };
    else value = { title: 'The Measured Bridge', storyBible: bible, beatSheet: beats, sections: sections(input.familyMagic?.enabled),
      usedSeed: { seedId: `offline-seed-${id}`, setting: `offline-realm-${id}` },
      continuitySummary: 'Dimitrie repaired the bridge by measuring the wheel and freeing a trapped ribbon.',
      doorwayDiscovery: 'A folded paper doorway waits for another evening.', heroState: { chapterNumber: input.chapterNumber || 1 } };
    // Successful mock attempts charge FULL input and combined thinking/output.
    // Rejected attempts retain full unknown reservations, not free retries.
    return { text: JSON.stringify(value), usageMetadata: { promptTokenCount: boundRequestInput(req), thoughtsTokenCount: 64,
      candidatesTokenCount: req.config.maxOutputTokens - 64 } };
  };
  for (const method of ['generateContentInternal', 'generateContentWithContinuation']) t.mock.method(sdkModels, method, intercept);
  const pipeline = createPipelineContext({ createStoryBudget });
  const result = await pipeline.run(input, { ...input, cleanName: input.name, costBudget: budget });
  assert.ok(result.qualityScore >= 8);
  assert.equal(result.criticScores.passed, true);
  assert.equal(result.criticScores.cohesion, 9);
  assert.equal(result.criticScores.plotMomentum, 9);
  assert.ok(result.criticScores.weakestScore >= 7);
  assert.equal(result.literaryPolishUsed, true);
  assert.ok(countContentWords(result.story, 'en-GB') >= 750 && countContentWords(result.story, 'en-GB') <= 1050);
  assert.deepEqual(dispatches, ['planning', 'writer', 'critic', 'polish', 'critic'].flatMap(stage => [stage, stage, stage]));
  assert.equal(result.tokenCost.policy, 'warning_only');
  if (padToCeiling) {
    assert.equal(result.tokenCost.allocatedNanoGbp, 383_309_880);
    assert.equal(result.tokenCost.actualEstimatedNanoGbp, 127_769_960);
  }
  assert.equal(result.tokenCost.selectedEnvelopeNanoGbp, 127_769_960);
  assert.equal(result.tokenCost.selectedRetryEnvelopeNanoGbp, 383_309_880);
  assert.equal(result.tokenCost.attempts, 15); assert.equal(result.tokenCost.unknownUsageAttempts, 10);
  assert.equal(result.tokenCost.blocked, false);
  if (padToCeiling) assert.equal(result.tokenCost.targetExceeded, true);
  const persisted = f.docs.get(`jobs/${id}`).storyCostBudget;
  assert.equal(persisted.allocatedNanoGbp, result.tokenCost.allocatedNanoGbp);
  assert.equal(persisted.actualEstimatedNanoGbp, result.tokenCost.actualEstimatedNanoGbp);
  assert.equal(persisted.unknownUsageAttempts, 10);
  assert.equal(Object.keys(persisted.attemptUsage).length, 15);
  for (const log of logs.filter(row => row.event === 'story.cost_warning')) {
    assert.equal(log.severity, 'WARNING');
    assert.ok(Object.keys(log).every(key => !/uid|child|inputToken|thinkingToken|outputToken|prompt|model/i.test(key)), JSON.stringify(log));
  }
  result.requestBounds = requestBounds;
  return result;
}

function job() { return { uid: 'offline-owner', environment: 'production', status: 'running', workerId: 'offline-worker', leaseUntil: NOW + 60000 }; }

function boundsSummary(rows) {
  return Object.fromEntries(['planning', 'writer', 'critic', 'polish', 'recritic'].map(stage => {
    // Retries reuse the dispatched padded request; only each stage's first
    // attempt measures the natural production request before fixture padding.
    const values = rows.filter((row, index) => index % 3 === 0 && row.stage === stage).map(row => row.bound);
    return [stage, { min: Math.min(...values), max: Math.max(...values) }];
  }));
}

test('five real pipeline modes execute full inputs, all selected stages and three charged transport attempts at a warning-only 10p target', async t => {
  offline(t); const f = database(); const bounds = [];
  const path = 'users/offline-owner/aiCostBudgets/production-2026-12';
  f.docs.set(path, { allocatedNanoGbp: 3_000_000_001, blocked: true });
  for (const [index, mode] of MODES.entries()) await t.test(mode.label, async () => {
    const id = `mode-${index}`; f.docs.set(`jobs/${id}`, job());
    const result = await chargedPipeline(t, f, { name: 'Dimitrie', age: 7, language: 'en-GB', ...mode }, id);
    bounds.push(...result.requestBounds);
    t.diagnostic(`${mode.label} actual production bounds: ${JSON.stringify(boundsSummary(result.requestBounds))}`);
  });
  assert.equal(f.docs.get(path).allocatedNanoGbp, 3_000_000_001 + MODES.length * 383_309_880);
  assert.equal(f.docs.get(path).blocked, false);
  t.diagnostic(`Five-mode unpadded bounds: ${JSON.stringify(boundsSummary(bounds))}`);
});

test('Everlasting Nights 1–30 use the real accepted pipeline with complete input/retries and honest shared-month overshoot', async t => {
  offline(t); const f = database(); const bounds = [];
  const canon = { coreDream: 'map making', heroIdentity: 'Dimitrie the map maker', keyPowers: ['read maps'], coreItems: ['brass compass'], coreCompanions: [] };
  let previous = { chapterNumber: 0, coreCanon: canon, powers: ['read maps'], inventory: ['brass compass'], visitedRealms: [], usedSeedIds: [] };
  for (let night = 1; night <= 30; night++) await t.test(`Night ${night}`, async () => {
    const id = `night-${night}`; f.docs.set(`jobs/${id}`, job());
    const input = { name: 'Dimitrie', age: 7, language: 'en-GB', mode: 'long-surprise', storyType: 'everlasting', length: 'long',
      everlastingStory: true, chapterNumber: night, coreDream: canon.coreDream, coreCanon: canon, heroState: previous,
      currentWorld: 'The map garden', recentChapters: Array.from({ length: Math.min(night - 1, 5) }, (_, i) => ({ chapterNumber: night - i - 1, summary: 'A bridge was repaired.' })) };
    const before = clone(input); const result = await chargedPipeline(t, f, input, id);
    bounds.push(...result.requestBounds);
    assert.deepEqual(input, before, 'pipeline must not mutate authoritative input canon/history');
    assert.deepEqual(result.heroState.coreCanon, canon);
    assert.equal(result.heroState.chapterNumber, night);
    assert.ok(result.heroState.powers.includes('read maps')); assert.ok(result.heroState.inventory.includes('brass compass'));
    for (const realm of previous.visitedRealms) assert.ok(result.heroState.visitedRealms.includes(realm));
    for (const seed of previous.usedSeedIds) assert.ok(result.heroState.usedSeedIds.includes(seed));
    previous = result.heroState;
  });
  const monthly = f.docs.get('users/offline-owner/aiCostBudgets/production-2026-12');
  assert.equal(monthly.allocatedNanoGbp, 11_499_296_400);
  assert.equal(monthly.actualEstimatedNanoGbp, 3_833_098_800);
  assert.equal(monthly.unknownUsageAttempts, 300);
  assert.equal(monthly.attempts, 450);
  assert.equal(monthly.targetExceeded, true); assert.equal(monthly.blocked, false);
  t.diagnostic(`Nights 1–30 unpadded bounds: ${JSON.stringify(boundsSummary(bounds))}`);
});

test('real production prompt succeeds through every stage below the unchanged structural input ceiling', async t => {
  offline(t); const f = database(); const id = 'production-unpadded';
  f.docs.set(`jobs/${id}`, job());
  const result = await chargedPipeline(t, f, { name: 'Dimitrie', age: 7, language: 'en-GB', length: 'long' }, id, { padToCeiling: false });
  assert.ok(result.requestBounds.every(row => row.bound <= STORY_INPUT_TOKEN_CEILING));
  assert.deepEqual([...new Set(result.requestBounds.map(row => row.stage))], ['planning', 'writer', 'critic', 'polish', 'recritic']);
  assert.equal(result.tokenCost.blocked, false);
  t.diagnostic(`Unpadded conservative request bounds: ${JSON.stringify(result.requestBounds.filter((_, i) => i % 3 === 0))}`);
});
