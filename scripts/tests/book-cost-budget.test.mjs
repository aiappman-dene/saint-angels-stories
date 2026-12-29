import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import {
  STORY_BUDGET_ENV, STORY_MODEL_PRICES, STORY_CALL_LIMITS,
  STORY_INPUT_TOKEN_CEILING, STORY_MAX_GBP, MONTHLY_STORY_TARGET_GBP,
  MONTHLY_STORY_MAX_NANO_GBP, storyModelConfig,
} from '../../config/story-budget.js';
import { boundRequestInput, createStoryBudget, createJobCostReservation } from '../../services/story-cost-budget.js';
import { createProviderLimiter, generateContentWithRetry } from '../../services/provider-retry.js';
import { generateStory } from '../../services/ai-service.js';
import { STORY_GEMINI_MODEL, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';

// STRICT £0: no server import, listeners, cloud, ADC, deployment, live models or
// fetch. SDK entry points are denied even in cases expected to fail preflight.
// Synthetic tiny requests below test accounting, NOT a successful full story.
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
const sdkModels = Object.getPrototypeOf(new GoogleGenAI({ apiKey: 'offline-never-sent' }).models);
test.beforeEach(t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('NETWORK_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw new Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw new Error('ADC_DISCOVERY_FORBIDDEN'); });
  t.mock.method(sdkModels, 'generateContentInternal', async () => { throw new Error('LIVE_MODEL_FORBIDDEN'); });
  t.mock.method(sdkModels, 'generateContentWithContinuation', async () => { throw new Error('LIVE_MODEL_FORBIDDEN'); });
});

const NOW = Date.parse('2026-12-29T00:00:00Z');
const LIMIT = 55_000_000;
const MONTHLY_LIMIT = 1_650_000_000;
const FLASH = 'gemini-3.5-flash';
const HELPER = 'gemini-3.5-flash-lite';
const env = overrides => ({ ...STORY_BUDGET_ENV, GOOGLE_CLOUD_LOCATION: 'global', ...overrides });
const code = value => ({ code: value });
const clone = value => structuredClone(value);
function fixture(options = {}) {
  const reservations = []; const logs = [];
  const budget = createStoryBudget({ env: env(), now: () => NOW,
    reserve: async row => { reservations.push(clone(row)); },
    logger: row => logs.push(clone(row)), ...options });
  return { budget, reservations, logs };
}
function request({ model = HELPER, contents = 'synthetic accounting fixture', maxOutputTokens = 16, config = {} } = {}) {
  return { model, contents, config: { ...storyModelConfig(model), maxOutputTokens, ...config } };
}
function requestCost(value, fx = 0.85) {
  const price = STORY_MODEL_PRICES[value.model];
  return Math.ceil(boundRequestInput(value) * price.input * fx * 1000)
    + Math.ceil(value.config.maxOutputTokens * price.output * fx * 1000);
}
const knownUsage = (overrides = {}) => ({ usageMetadata: { promptTokenCount: 2, thoughtsTokenCount: 3, candidatesTokenCount: 4, ...overrides } });
function retryOptions(budget, stage = 'writer', overrides = {}) {
  let time = NOW;
  return { costBudget: budget, stage, now: () => time, deadlineAt: NOW + 60000,
    limiter: createProviderLimiter({ maxConcurrent: 1 }), random: () => 0,
    sleep: async delay => { time += delay; }, ...overrides };
}
function deferred() {
  let resolve; let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

const MODES = [
  { label: 'Quick Story', mode: 'random', storyType: 'quick', length: 'medium' },
  { label: 'Sleepy Story', mode: 'sleepy', storyType: 'sleepy', length: 'medium' },
  { label: 'Magic Adventure', mode: 'long-surprise', storyType: 'magic', length: 'long' },
  { label: 'Family Magic', mode: 'family-magic', storyType: 'family-magic', length: 'medium', familyMagic: { enabled: true, familyMembers: [{ name: 'Synthetic Parent' }] } },
  { label: 'Everlasting', mode: 'long-surprise', storyType: 'everlasting', length: 'long', everlastingStory: true, chapterNumber: 1 },
];
function blockedPipeline(t) {
  const calls = { sdk: 0, generation: 0, memory: 0, critic: 0 };
  t.mock.method(sdkModels, 'generateContentInternal', async () => { calls.sdk++; throw new Error('SDK_MUST_NOT_RUN'); });
  t.mock.method(sdkModels, 'generateContentWithContinuation', async () => { calls.sdk++; throw new Error('SDK_MUST_NOT_RUN'); });
  // Explicit bindings also let this test use the harness while its default
  // budget wiring is being updated. The per-run costBudget remains REAL.
  const pipeline = createPipelineContext({ STORY_GEMINI_MODEL, STORY_HELPER_MODEL, createStoryBudget,
    generateGeminiStory: async options => { calls.generation++; return generateStory(options); },
    getRecentUsedSeeds: async () => { calls.memory++; return []; },
    getChildStoryMemory: async () => { calls.memory++; return null; },
    criticStory: async () => { calls.critic++; throw new Error('CRITIC_MUST_NOT_RUN'); },
  });
  return { pipeline, calls };
}

test('reviewed caps and combined thinking/output model settings are explicit', () => {
  assert.equal(STORY_MAX_GBP, 0.055);
  assert.equal(STORY_BUDGET_ENV.AI_STORY_MAX_GBP, '0.055');
  assert.equal(STORY_BUDGET_ENV.GEMINI_MODEL, FLASH);
  assert.equal(Math.floor(STORY_MAX_GBP * 1e9), LIMIT);
  assert.equal(Math.round(MONTHLY_STORY_TARGET_GBP * 1e9), MONTHLY_LIMIT);
  assert.equal(MONTHLY_STORY_MAX_NANO_GBP, MONTHLY_LIMIT);
  assert.equal(MONTHLY_LIMIT, 30 * LIMIT);
  assert.equal(STORY_CALL_LIMITS.writer.maxOutputTokens, 4096);
  assert.deepEqual(STORY_CALL_LIMITS, {
    planning: { maxOutputTokens: 4096 }, writer: { maxOutputTokens: 4096 },
    critic: { maxOutputTokens: 900 }, repair: { maxOutputTokens: 4096 }, polish: { maxOutputTokens: 4096 },
  }, 'real full-story stage caps must not be reduced to make accounting fixtures pass');
  assert.equal(STORY_GEMINI_MODEL, FLASH);
  assert.equal(STORY_HELPER_MODEL, HELPER);
  assert.deepEqual(STORY_MODEL_PRICES[FLASH], { input: 1.50, output: 9, tier: 'flash', thinkingLevel: 'LOW' });
  assert.equal(STORY_MODEL_PRICES[HELPER].input, 0.30);
  assert.equal(STORY_MODEL_PRICES[HELPER].output, 2.50);
  assert.deepEqual(storyModelConfig(FLASH), { thinkingConfig: { thinkingLevel: 'LOW' }, candidateCount: 1 });
  for (const [model, price] of Object.entries(STORY_MODEL_PRICES)) {
    assert.deepEqual(storyModelConfig(model), { thinkingConfig: { thinkingLevel: price.thinkingLevel }, candidateCount: 1 });
    assert.equal('thinkingBudget' in storyModelConfig(model).thinkingConfig, false);
  }
});

test('all five actual modes full-input selected envelopes are infeasible before provider/memory, not due to output-only cost', async t => {
  const { pipeline, calls } = blockedPipeline(t);
  for (const mode of MODES) await t.test(mode.label, async () => {
    const f = fixture();
    await assert.rejects(pipeline.run({ name: 'Synthetic Child', age: 7, language: 'en-GB', ...mode },
      { ...mode, cleanName: 'Synthetic Child', costBudget: f.budget }), code('STORY_BUDGET_INFEASIBLE'));
    assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
    assert.equal(f.budget.snapshot().attempts, 0);
    assert.deepEqual(f.reservations, []);
    assert.deepEqual(f.logs, []);
    assert.deepEqual(calls, { sdk: 0, generation: 0, memory: 0, critic: 0 });
  });
});

test('Everlasting Nights 1–30 full-input selected envelopes are honestly blocked, not simulated successful stories', async t => {
  const { pipeline, calls } = blockedPipeline(t);
  const canon = { coreDream: 'map the living sky', heroIdentity: 'Synthetic Child the cartographer', keyPowers: ['read maps'], coreItems: ['brass compass'], coreCompanions: [] };
  for (let night = 1; night <= 30; night++) await t.test(`Night ${night}: STORY_BUDGET_INFEASIBLE / zero calls`, async () => {
    // This is supplied prior history, not generated/accepted chapters.
    const input = { name: 'Synthetic Child', age: 7, language: 'en-GB', everlastingStory: true,
      mode: 'long-surprise', storyType: 'everlasting', chapterNumber: night, coreCanon: canon,
      coreDream: canon.coreDream, currentWorld: 'Synthetic original world',
      heroState: { chapterNumber: night - 1, coreCanon: canon, powers: ['read maps'], inventory: ['brass compass'],
        visitedRealms: Array.from({ length: night - 1 }, (_, index) => `prior-realm-${index + 1}`),
        usedSeedIds: Array.from({ length: night - 1 }, (_, index) => `prior-seed-${index + 1}`),
        activeCliffhanger: night > 1 ? `prior-doorway-${night - 1}` : '' },
      recentChapters: Array.from({ length: Math.min(night - 1, 5) }, (_, index) => ({ chapterNumber: night - 1 - index, summary: 'Previously supplied digest' })),
    };
    const before = clone(input); const f = fixture();
    await assert.rejects(pipeline.run(input, { mode: input.mode, length: 'long', costBudget: f.budget }), code('STORY_BUDGET_INFEASIBLE'));
    assert.deepEqual(input, before, 'blocked runs must not advance the durable history');
    assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
    assert.equal(f.budget.snapshot().attempts, 0);
    assert.equal(f.reservations.length, 0);
    assert.deepEqual(calls, { sdk: 0, generation: 0, memory: 0, critic: 0 });
  });
});

test('Flash complete 4096-token combined output cap costs £0.0313344 and writer-only preflight passes 5.5p', () => {
  // Official global standard text rates, reviewed 2026-12-29:
  // https://cloud.google.com/model-garden/pricing — Flash $1.50/M input,
  // $9/M output INCLUDING reasoning; Flash-Lite $0.30/M and $2.50/M.
  // £0.85/USD is the configured conservative assumption, NOT a live FX quote.
  const outputOnlyNanoGbp = Number(4096n * 900n * 85n / 10n);
  assert.equal(outputOnlyNanoGbp, 31_334_400);
  assert.equal(outputOnlyNanoGbp / 1e9, 0.0313344);
  assert.equal(outputOnlyNanoGbp, Math.ceil(STORY_CALL_LIMITS.writer.maxOutputTokens * STORY_MODEL_PRICES[FLASH].output * 0.85 * 1000));
  assert.ok(outputOnlyNanoGbp < LIMIT, 'writer output fits, not the mandatory complete pipeline');
  const f = fixture();
  assert.doesNotThrow(() => f.budget.preflightWriter(FLASH));
  assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  assert.throws(() => fixture({ env: env({ AI_STORY_MAX_GBP: '0.01' }) }).budget.preflightWriter(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  assert.equal(f.budget.snapshot().attempts, 0);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
  assert.deepEqual(f.reservations, []);
  const exactRoom = fixture({ state: { allocatedNanoGbp: LIMIT - outputOnlyNanoGbp } });
  assert.doesNotThrow(() => exactRoom.budget.preflightWriter(FLASH));
  const noRoom = fixture({ state: { allocatedNanoGbp: LIMIT - outputOnlyNanoGbp + 1 } });
  assert.throws(() => noRoom.budget.preflightWriter(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  assert.equal(noRoom.budget.snapshot().allocatedNanoGbp, LIMIT - outputOnlyNanoGbp + 1);
});

test('hypothetical smaller output arithmetic does not change the retained complete writer cap', () => {
  const hypotheticalOutputNanoGbp = Number(3072n * 900n * 85n / 10n);
  assert.equal(hypotheticalOutputNanoGbp, 23_500_800);
  assert.equal(hypotheticalOutputNanoGbp / 1e9, 0.0235008);
  assert.ok(hypotheticalOutputNanoGbp < LIMIT);
  assert.equal(STORY_CALL_LIMITS.writer.maxOutputTokens, 4096);
});

test('selected outputs fit 5.5p/£1.65, but full-input envelope and retries exceed policy', () => {
  // This is a reservation-envelope calculation, NOT generated token usage or
  // thirty accepted stories. One polish is the worst-case eligible 8.0–8.9
  // branch; recritic uses the existing critic cap, not an invented extra stage.
  // Published rate cents and configured FX cents keep exact rational arithmetic.
  // No chars/4 input estimate, discounted cache, free tier or smaller real caps.
  const stages = [
    { stage: 'planning', cap: STORY_CALL_LIMITS.planning.maxOutputTokens, model: HELPER, inputCents: 30, outputCents: 250 },
    { stage: 'writer', cap: STORY_CALL_LIMITS.writer.maxOutputTokens, model: FLASH, inputCents: 150, outputCents: 900 },
    { stage: 'critic', cap: STORY_CALL_LIMITS.critic.maxOutputTokens, model: HELPER, inputCents: 30, outputCents: 250 },
    { stage: 'polish', cap: STORY_CALL_LIMITS.polish.maxOutputTokens, model: HELPER, inputCents: 30, outputCents: 250 },
    { stage: 'recritic', cap: STORY_CALL_LIMITS.critic.maxOutputTokens, model: HELPER, inputCents: 30, outputCents: 250 },
  ];
  // Nanos per GBP / tokens per million / two cents scales = 1e9/1e6/1e4 = 1/10.
  const cost = (tokens, rateCents) => Number((BigInt(tokens) * BigInt(rateCents) * 85n + 9n) / 10n);
  for (const row of stages) {
    assert.equal(STORY_MODEL_PRICES[row.model].input, row.inputCents / 100);
    assert.equal(STORY_MODEL_PRICES[row.model].output, row.outputCents / 100);
  }
  const outputOnly = stages.reduce((sum, row) => sum + cost(row.cap, row.outputCents), 0);
  const fullEnvelope = stages.reduce((sum, row) => sum + cost(STORY_INPUT_TOKEN_CEILING, row.inputCents) + cost(row.cap, row.outputCents), 0);
  const allThreeAttemptsOutputOnly = outputOnly * 3;
  const allThreeAttemptsFullEnvelope = fullEnvelope * 3;
  assert.equal(outputOnly, 52_567_400);
  assert.equal(fullEnvelope, 127_769_960);
  assert.equal(allThreeAttemptsOutputOnly, 157_702_200);
  assert.equal(allThreeAttemptsFullEnvelope, 383_309_880);
  assert.equal(allThreeAttemptsOutputOnly * 30, 4_731_066_000);
  assert.equal(allThreeAttemptsFullEnvelope * 30, 11_499_296_400);
  const mandatoryOutputOnly = stages.slice(0, 3).reduce((sum, row) => sum + cost(row.cap, row.outputCents), 0);
  assert.equal(mandatoryOutputOnly, 41_950_900);
  const mandatoryFullEnvelope = stages.slice(0, 3).reduce((sum, row) => sum + cost(STORY_INPUT_TOKEN_CEILING, row.inputCents) + cost(row.cap, row.outputCents), 0);
  assert.equal(mandatoryFullEnvelope, 100_441_780);
  assert.ok(mandatoryOutputOnly < LIMIT, 'mandatory planning/writer/critic outputs now fit 5.5p before inputs');
  assert.ok(outputOnly < LIMIT, 'selected output-only reservation now fits £0.055 before inputs');
  assert.ok(mandatoryFullEnvelope > LIMIT, 'full-input mandatory chain is still infeasible');
  assert.ok(fullEnvelope > LIMIT, 'full-input selected chain is still infeasible');
  assert.equal(LIMIT - outputOnly, 2_432_600, 'only £0.0024326 remains for ALL selected inputs, with no retries');
  assert.equal(outputOnly * 30, 1_577_022_000);
  assert.ok(outputOnly * 30 < MONTHLY_LIMIT, 'no-retry zero-input selected monthly outputs now fit £1.65');
  assert.ok(allThreeAttemptsOutputOnly * 30 > MONTHLY_LIMIT, 'three-attempt output-only monthly lower bound exceeds £1.65');
  assert.ok(allThreeAttemptsFullEnvelope > LIMIT, 'one full three-attempt envelope exceeds the per-story limit');
  assert.ok(allThreeAttemptsFullEnvelope < MONTHLY_LIMIT, 'do not falsely claim one selected three-attempt chain exceeds £1.65');
  assert.ok(allThreeAttemptsFullEnvelope * 30 > MONTHLY_LIMIT);
});

test('complete preflight is fail-closed for retained or overridden models and never reserves or logs', () => {
  for (const model of [HELPER, 'gemini-3.1-pro-preview', 'gemini-4-neon']) {
    const f = fixture();
    assert.throws(() => f.budget.preflightPipeline(model), code('STORY_WRITER_FLASH_REQUIRED'));
    assert.deepEqual(f.reservations, []); assert.deepEqual(f.logs, []);
  }
  for (const model of [FLASH, 'gemini-3.1-pro-preview', 'gemini-4-neon']) {
    assert.throws(() => fixture().budget.preflightPipeline(FLASH, model), code('STORY_HELPER_LITE_REQUIRED'));
    assert.throws(() => fixture({ env: env({ GEMINI_HELPER_MODEL: model }) }).budget.preflightPipeline(FLASH), code('STORY_HELPER_LITE_REQUIRED'));
  }
  for (const model of ['unpriced-model', '__proto__', 'constructor', 'toString']) {
    assert.throws(() => fixture().budget.preflightPipeline(model), code('STORY_MODEL_UNPRICED'));
    assert.throws(() => fixture().budget.preflightPipeline(FLASH, model), code('STORY_MODEL_UNPRICED'));
  }
  const retained = fixture({ state: { allocatedNanoGbp: 1000 } });
  assert.throws(() => retained.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  assert.equal(retained.budget.snapshot().allocatedNanoGbp, 1000, 'preflight cannot release historical allocation');
  const poisoned = fixture({ state: { allocatedNanoGbp: 1000, blocked: true } });
  assert.throws(() => poisoned.budget.preflightPipeline(FLASH), code('STORY_COST_BLOCKED'));
  assert.deepEqual(retained.reservations, []); assert.deepEqual(retained.logs, []);
});

test('full-cap writer/critic PARTIAL accounting envelope can fit 5.5p, not planning or a generated full-story objective', async () => {
  const f = fixture();
  assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  const writer = request({ model: FLASH, contents: '', maxOutputTokens: STORY_CALL_LIMITS.writer.maxOutputTokens,
    config: { responseMimeType: 'application/json', responseSchema: { type: 'object', properties: { sections: { type: 'array', minItems: 5, maxItems: 5, items: { type: 'string' } } }, required: ['sections'] } } });
  writer.contents = 'a'.repeat(4096 - boundRequestInput(writer));
  const critic = request({ contents: '', maxOutputTokens: STORY_CALL_LIMITS.critic.maxOutputTokens });
  critic.contents = 'a'.repeat(2048 - boundRequestInput(critic));
  assert.equal(boundRequestInput(writer), 4096); assert.equal(boundRequestInput(critic), 2048);
  let calls = 0;
  const client = { models: { generateContent: async () => { calls++; return knownUsage(); } } };
  await generateContentWithRetry(client, writer, retryOptions(f.budget, 'writer'));
  await generateContentWithRetry(client, critic, retryOptions(f.budget, 'critic'));
  assert.equal(requestCost(writer), 36_556_800);
  assert.equal(requestCost(critic), 2_434_740);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, 38_991_540);
  assert.ok(f.budget.snapshot().allocatedNanoGbp < LIMIT);
  assert.equal(calls, 2);
  assert.equal(f.budget.snapshot().attempts, 2);
  assert.throws(() => f.budget.preflightWriter(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  // Mock usage is an accounting fixture, NOT a full story, independent critic
  // proof, real prompt/tokenizer measurement, planning or conditional polish.
});

test('only the priced Flash writer tier is permitted; helper and retained Pro models are rejected before allocation', () => {
  for (const model of [HELPER, 'gemini-3.1-pro-preview', 'gemini-4-neon']) {
    assert.throws(() => fixture().budget.preflightWriter(model), code('STORY_WRITER_FLASH_REQUIRED'));
  }
});

test('tiny synthetic accounting stages reserve below 5.5p; these are NOT generated full stories', async () => {
  const f = fixture(); let expected = 0;
  assert.doesNotThrow(() => f.budget.preflightWriter(FLASH));
  assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
  for (const stage of ['planning', 'critic', 'repair', 'polish', 'writer']) {
    const value = request({ model: stage === 'writer' ? FLASH : HELPER, maxOutputTokens: 32 });
    const cost = requestCost(value);
    const reservation = await f.budget.beforeAttempt(value, stage);
    expected += cost;
    assert.deepEqual(f.reservations.at(-1), { previousNanoGbp: expected - cost, allocatedNanoGbp: expected, ceilingNanoGbp: LIMIT, stage });
    await reservation.finish(knownUsage());
    assert.equal(f.budget.snapshot().allocatedNanoGbp, expected, 'known usage must never release any reservation');
    assert.ok(expected < LIMIT);
  }
  assert.equal(f.budget.snapshot().attempts, 5);
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 0);
  assert.equal(f.budget.snapshot().inputTokens, 10);
  assert.equal(f.budget.snapshot().thinkingTokens, 15);
  assert.equal(f.budget.snapshot().outputTokens, 20);
  assert.equal(f.budget.snapshot().estimatedGbpCost, expected / 1e9);
});

test('full reservations survive known usage, missing usage, unfinished attempts and budget recreation', async () => {
  const f = fixture(); const value = request({ model: FLASH, maxOutputTokens: 100 }); const cost = requestCost(value);
  const known = await f.budget.beforeAttempt(value, 'writer');
  await known.finish(knownUsage()); await known.finish(knownUsage({ promptTokenCount: 999999 }));
  assert.equal(f.logs.length, 1, 'finish is idempotent');
  const missing = await f.budget.beforeAttempt(value, 'writer'); await missing.finish({ text: 'no usage' });
  await f.budget.beforeAttempt(value, 'writer'); // Crash/ambiguous outstanding work.
  assert.equal(f.budget.snapshot().allocatedNanoGbp, cost * 3);
  assert.equal(f.budget.snapshot().attempts, 3);
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 2);
  const resumed = fixture({ state: f.budget.snapshot() });
  assert.equal(resumed.budget.snapshot().allocatedNanoGbp, cost * 3);
  const next = await resumed.budget.beforeAttempt(value, 'writer'); await next.finish(knownUsage());
  assert.equal(resumed.budget.snapshot().allocatedNanoGbp, cost * 4);
  assert.equal(resumed.reservations[0].previousNanoGbp, cost * 3);
});

test('usage is known only when prompt, thoughts AND candidates counts are nonnegative safe integers', async t => {
  const cases = [{ label: 'no response', response: undefined }, { label: 'no usage', response: {} },
    { label: 'total only', response: { usageMetadata: { totalTokenCount: 9 } } }];
  for (const field of ['promptTokenCount', 'thoughtsTokenCount', 'candidatesTokenCount']) {
    const missing = knownUsage(); delete missing.usageMetadata[field];
    cases.push({ label: `${field} missing`, response: missing });
    for (const invalid of [undefined, null, -1, 0.5, '2', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      cases.push({ label: `${field} invalid ${String(invalid)}`, response: knownUsage({ [field]: invalid }) });
    }
  }
  for (const item of cases) await t.test(item.label, async () => {
    const f = fixture(); const value = request(); const reserved = await f.budget.beforeAttempt(value, 'critic');
    await reserved.finish(item.response);
    assert.equal(f.budget.snapshot().unknownUsageAttempts, 1);
    assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(value));
    assert.equal(f.logs[0].usageKnown, false);
    assert.equal(f.budget.snapshot().inputTokens, 0);
    assert.equal(f.budget.snapshot().thinkingTokens, 0);
    assert.equal(f.budget.snapshot().outputTokens, 0);
  });
  const f = fixture(); const reserved = await f.budget.beforeAttempt(request(), 'critic');
  await reserved.finish(knownUsage({ promptTokenCount: 0, thoughtsTokenCount: 0, candidatesTokenCount: 0 }));
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 0, 'explicit zero counts are known, not omitted');
});

test('provider usage outside either reserved envelope blocks the job without falsifying its allocation', async () => {
  const value = request();
  for (const usage of [{ promptTokenCount: boundRequestInput(value) + 1 }, { thoughtsTokenCount: 9, candidatesTokenCount: 8 }]) {
    const f = fixture(); const reserved = await f.budget.beforeAttempt(value, 'critic');
    await assert.rejects(reserved.finish(knownUsage(usage)), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
    assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(value));
    assert.equal(f.budget.snapshot().blocked, true);
    assert.equal(f.logs[0].usageExceededEnvelope, true);
    await assert.rejects(f.budget.beforeAttempt(value, 'critic'), code('STORY_COST_BLOCKED'));
    assert.equal(f.reservations.length, 1);
  }
  const f = fixture(); const reserved = await f.budget.beforeAttempt(value, 'critic');
  await reserved.finish(knownUsage({ promptTokenCount: boundRequestInput(value), thoughtsTokenCount: 8, candidatesTokenCount: 8 }));
  assert.equal(f.logs[0].usageExceededEnvelope, false, 'the combined cap is inclusive');
});

test('generative retries reserve afresh before EACH mocked provider dispatch', async () => {
  const order = []; const logs = []; const value = request({ model: FLASH, maxOutputTokens: 100 }); const cost = requestCost(value);
  const f = fixture({ reserve: async row => order.push(['reserve', row.allocatedNanoGbp]), logger: row => logs.push(row) });
  let calls = 0;
  const client = { models: { generateContent: async received => {
    calls++; order.push(['provider', calls]);
    assert.equal(received.config.automaticContinuation, false);
    assert.equal(received.config.httpOptions.retryOptions.attempts, 1);
    assert.equal(f.budget.snapshot().allocatedNanoGbp, calls * cost);
    if (calls < 3) throw Object.assign(new Error('mock explicit provider rejection'), { status: calls === 1 ? 429 : 503 });
    return { text: 'synthetic result', ...knownUsage() };
  } } };
  assert.equal((await generateContentWithRetry(client, value, retryOptions(f.budget))).text, 'synthetic result');
  assert.equal(calls, 3);
  assert.deepEqual(order, [['reserve', cost], ['provider', 1], ['reserve', cost * 2], ['provider', 2], ['reserve', cost * 3], ['provider', 3]]);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, cost * 3);
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 2);
  assert.equal(logs.length, 3);
});

test('no affordable retry is blocked BEFORE provider dispatch and does not refill failed allocation', async () => {
  const value = request({ model: FLASH, maxOutputTokens: 100 }); const cost = requestCost(value);
  const initial = LIMIT - cost * 2;
  const f = fixture({ state: { allocatedNanoGbp: initial } }); let calls = 0;
  const client = { models: { generateContent: async () => { calls++; throw Object.assign(new Error('mock unavailable'), { status: 503 }); } } };
  await assert.rejects(generateContentWithRetry(client, value, retryOptions(f.budget)), code('STORY_COST_LIMIT'));
  assert.equal(calls, 2);
  assert.equal(f.reservations.length, 2);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, LIMIT);
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 2);
  const noRoom = fixture({ state: { allocatedNanoGbp: LIMIT - cost + 1 } });
  await assert.rejects(generateContentWithRetry(client, value, retryOptions(noRoom.budget)), code('STORY_COST_LIMIT'));
  assert.equal(calls, 2, 'unaffordable initial attempt also makes zero additional provider calls');
  assert.equal(noRoom.budget.snapshot().attempts, 0);
  assert.deepEqual(noRoom.reservations, []);
});

test('unknown transport failure and successful missing-usage responses still consume full allocations', async () => {
  for (const outcome of ['unknown failure', 'missing usage']) {
    const f = fixture(); const value = request({ model: FLASH, maxOutputTokens: 100 }); let calls = 0;
    const error = new TypeError('ambiguous mocked transport');
    const client = { models: { generateContent: async () => { calls++; if (outcome === 'unknown failure') throw error; return { text: 'synthetic' }; } } };
    const run = generateContentWithRetry(client, value, retryOptions(f.budget));
    if (outcome === 'unknown failure') await assert.rejects(run, caught => caught === error); else await run;
    assert.equal(calls, 1);
    assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(value));
    assert.equal(f.budget.snapshot().unknownUsageAttempts, 1);
    assert.equal(f.logs.length, 1);
  }
});

test('durable reservation failure aborts before provider dispatch and leaves local allocation unchanged', async () => {
  const problem = new Error('mock transaction failed');
  const f = fixture({ reserve: async () => { throw problem; } }); let calls = 0;
  await assert.rejects(generateContentWithRetry({ models: { generateContent: async () => { calls++; } } }, request(),
    retryOptions(f.budget, 'critic')), caught => caught === problem);
  assert.equal(calls, 0);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
  assert.equal(f.budget.snapshot().attempts, 0);
  assert.deepEqual(f.logs, []);
});

test('concurrent reservation is rejected while the first durable compare-and-set is pending', async () => {
  const gate = deferred(); let reservations = 0;
  const f = fixture({ reserve: async () => { reservations++; await gate.promise; } });
  const value = request(); const first = f.budget.beforeAttempt(value, 'critic');
  await assert.rejects(f.budget.beforeAttempt(value, 'critic'), code('STORY_BUDGET_CONCURRENT_CALL'));
  assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_CONCURRENT_CALL'));
  assert.equal(reservations, 1);
  gate.resolve(); await (await first).finish(knownUsage());
  await (await f.budget.beforeAttempt(value, 'critic')).finish(knownUsage());
  assert.equal(reservations, 2);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(value) * 2);
});

test('cancellation during durable reservation never dispatches a late provider call and retains reserved cost', async () => {
  const started = deferred(); const gate = deferred(); const completed = deferred();
  const f = fixture({ reserve: async () => { started.resolve(); await gate.promise; } });
  const controller = new AbortController(); const reason = new Error('synthetic cancellation'); let calls = 0;
  const realBefore = f.budget.beforeAttempt;
  const trackingBudget = { ...f.budget, beforeAttempt: async (...args) => {
    const reservation = await realBefore(...args); completed.resolve(); return reservation;
  } };
  const result = generateContentWithRetry({ models: { generateContent: async () => { calls++; return knownUsage(); } } }, request(),
    retryOptions(trackingBudget, 'critic', { signal: controller.signal }));
  await started.promise; controller.abort(reason);
  await assert.rejects(result, caught => caught === reason);
  gate.resolve(); await completed.promise;
  // Drain the already-owned promise chain, not a clock/network delay.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 0);
  assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(request()));
  assert.equal(f.budget.snapshot().unknownUsageAttempts, 1);
});

test('malformed FX, cap, validity and persisted allocations fail closed', () => {
  const invalidConfig = [
    ...['', 'garbage', 'NaN', 'Infinity', '-1', '0', '0.849', '10.001'].map(value => ({ AI_GBP_PER_USD: value })),
    ...['', 'NaN', 'Infinity', '0', '-1', '0.055000001'].map(value => ({ AI_STORY_MAX_GBP: value })),
    ...['not-a-date', '2027-01-27', '2099-01-01'].map(value => ({ AI_PRICE_VALID_UNTIL: value })),
  ];
  for (const config of invalidConfig) assert.throws(() => fixture({ env: env(config) }), code('STORY_BUDGET_CONFIG_INVALID'), JSON.stringify(config));
  for (const allocatedNanoGbp of [-1, 0.5, '0', NaN, Infinity, LIMIT + 1, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => fixture({ state: { allocatedNanoGbp } }), code('STORY_BUDGET_STATE_INVALID'));
  }
  assert.equal(fixture({ state: { allocatedNanoGbp: LIMIT } }).budget.snapshot().allocatedNanoGbp, LIMIT);
  assert.equal(fixture({ env: env({ AI_GBP_PER_USD: '10', AI_STORY_MAX_GBP: '0.001' }) }).budget.snapshot().ceilingGbp, 0.001);
});

test('pricing review expiry and unreviewed regions reject before a reservation or provider call', async () => {
  for (const options of [
    { now: () => Date.parse('2027-01-26T00:00:00Z') },
    { now: () => Date.parse('2027-01-27T00:00:00Z') },
    { env: env({ AI_PRICE_VALID_UNTIL: '2026-12-29' }) },
    { env: env({ GOOGLE_CLOUD_LOCATION: 'europe-west2' }) },
    { env: env({ GOOGLE_CLOUD_LOCATION: 'us-central1' }) },
  ]) {
    const f = fixture(options); let calls = 0;
    const expected = options.env?.GOOGLE_CLOUD_LOCATION !== undefined && options.env.GOOGLE_CLOUD_LOCATION !== 'global'
      ? 'STORY_PRICING_REGION_UNREVIEWED' : 'STORY_PRICING_REVIEW_REQUIRED';
    await assert.rejects(generateContentWithRetry({ models: { generateContent: async () => { calls++; } } }, request(), retryOptions(f.budget, 'critic')), code(expected));
    assert.equal(calls, 0); assert.deepEqual(f.reservations, []);
    assert.throws(() => f.budget.preflightWriter(FLASH), code(expected));
    assert.throws(() => f.budget.preflightPipeline(FLASH), code(expected));
  }
  const f = fixture({ now: () => Date.parse('2027-01-25T23:59:59.999Z') });
  await (await f.budget.beforeAttempt(request(), 'critic')).finish(knownUsage());
  assert.equal(f.budget.snapshot().attempts, 1);
});

for (const model of ['unpriced-model', 'gemini-3.5-flash-unreviewed', '__proto__', 'constructor', 'toString']) {
  test(`unpriced model ${model} cannot enter budget accounting`, async () => {
    const f = fixture(); const value = { ...request(), model };
    await assert.rejects(f.budget.beforeAttempt(value, 'critic'), code('STORY_MODEL_UNPRICED'));
    assert.throws(() => f.budget.preflightWriter(model), code('STORY_MODEL_UNPRICED'));
    assert.throws(() => storyModelConfig(model), code('STORY_MODEL_UNPRICED'));
    assert.deepEqual(f.reservations, []);
    assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
  });
}

test('input bound uses UTF-8 serialized contents, system, schema and framing, including multilingual text', () => {
  const value = request({ contents: '夜空 خريطة 😀', config: { systemInstruction: '日本語 نظام', responseJsonSchema: { type: 'string', description: '多言語' }, responseMimeType: 'application/json' } });
  const serialized = JSON.stringify({ contents: value.contents, systemInstruction: value.config.systemInstruction,
    responseSchema: value.config.responseJsonSchema, responseMimeType: value.config.responseMimeType });
  assert.equal(boundRequestInput(value), Buffer.byteLength(serialized, 'utf8') + 1024);
  assert.ok(Buffer.byteLength(serialized, 'utf8') > serialized.length);
  const base = request({ contents: '' });
  const available = STORY_INPUT_TOKEN_CEILING - boundRequestInput(base);
  assert.equal(boundRequestInput({ ...base, contents: 'a'.repeat(available) }), STORY_INPUT_TOKEN_CEILING);
  assert.throws(() => boundRequestInput({ ...base, contents: 'a'.repeat(available + 1) }), code('STORY_INPUT_TOKEN_LIMIT'));
});

test('media, tools, grounding, caches, multiple candidates and oversized serialized inputs are rejected pre-call', async t => {
  const cases = [
    { label: 'inline image', patch: { contents: [{ role: 'user', parts: [{ inlineData: { mimeType: 'image/png', data: 'AAAA' } }] }] } },
    { label: 'file audio', patch: { contents: [{ parts: [{ fileData: { mimeType: 'audio/wav', fileUri: 'gs://offline-only' } }] }] } },
    { label: 'nontext contents', patch: { contents: { text: 'unsupported' } } },
    { label: 'system object', config: { systemInstruction: { parts: [{ text: 'unsupported' }] } } },
    { label: 'tool', config: { tools: [{ functionDeclarations: [{ name: 'offline' }] }] } },
    { label: 'grounding', config: { tools: [{ googleSearch: {} }] } },
    { label: 'cache', config: { cachedContent: 'offline/cache' } },
    { label: 'two candidates', config: { candidateCount: 2 } },
    { label: 'image modality', config: { responseModalities: ['TEXT', 'IMAGE'] } },
    { label: 'audio modality', config: { responseModalities: ['AUDIO'] } },
    { label: 'oversized contents', patch: { contents: '界'.repeat(STORY_INPUT_TOKEN_CEILING) }, expected: 'STORY_INPUT_TOKEN_LIMIT' },
    { label: 'oversized system', config: { systemInstruction: 'x'.repeat(STORY_INPUT_TOKEN_CEILING) }, expected: 'STORY_INPUT_TOKEN_LIMIT' },
    { label: 'oversized schema', config: { responseSchema: { description: 'x'.repeat(STORY_INPUT_TOKEN_CEILING) } }, expected: 'STORY_INPUT_TOKEN_LIMIT' },
  ];
  for (const item of cases) await t.test(item.label, async () => {
    const f = fixture(); const value = { ...request({ config: item.config }), ...item.patch }; let calls = 0;
    await assert.rejects(generateContentWithRetry({ models: { generateContent: async () => { calls++; } } }, value,
      retryOptions(f.budget, 'critic')), code(item.expected || 'STORY_BUDGET_UNSUPPORTED_REQUEST'));
    assert.equal(calls, 0); assert.deepEqual(f.reservations, []);
    assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
  });
});

test('stage output caps and malformed token counts are enforced without provider calls', async () => {
  const cases = [
    ...Object.entries(STORY_CALL_LIMITS).map(([stage, limits]) => ({ stage, maxOutputTokens: limits.maxOutputTokens + 1 })),
    ...[undefined, null, 0, -1, 1.5, '16', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1].map(maxOutputTokens => ({ stage: 'critic', maxOutputTokens })),
    { stage: 'unreviewed-stage', maxOutputTokens: 1 },
  ];
  for (const item of cases) {
    const f = fixture(); const value = request(); value.config.maxOutputTokens = item.maxOutputTokens; let calls = 0;
    await assert.rejects(generateContentWithRetry({ models: { generateContent: async () => { calls++; } } }, value,
      retryOptions(f.budget, item.stage)), code('STORY_OUTPUT_TOKEN_LIMIT'));
    assert.equal(calls, 0); assert.deepEqual(f.reservations, []);
  }
  for (const [stage, limits] of Object.entries(STORY_CALL_LIMITS)) {
    // At 5.5p each full-input helper call can fit individually; the full-input
    // writer cannot. Neither result proves a successful complete story chain.
    const f = fixture(); const value = request({ model: stage === 'writer' ? FLASH : HELPER,
      contents: '', maxOutputTokens: limits.maxOutputTokens });
    value.contents = 'a'.repeat(STORY_INPUT_TOKEN_CEILING - boundRequestInput(value));
    assert.equal(boundRequestInput(value), STORY_INPUT_TOKEN_CEILING);
    let calls = 0;
    const run = () => generateContentWithRetry({ models: { generateContent: async () => { calls++; return knownUsage(); } } }, value,
      retryOptions(f.budget, stage));
    if (stage === 'writer') {
      assert.equal(requestCost(value), 73_113_600);
      await assert.rejects(run(), code('STORY_COST_LIMIT'));
      assert.equal(calls, 0); assert.deepEqual(f.reservations, []);
      assert.equal(f.budget.snapshot().allocatedNanoGbp, 0);
      assert.equal(f.budget.snapshot().attempts, 0);
    } else {
      assert.equal(requestCost(value), stage === 'critic' ? 10_268_340 : 17_059_840);
      assert.ok(requestCost(value) < LIMIT, `${stage} individual helper envelope now fits`);
      await run(); assert.equal(calls, 1);
      assert.equal(f.budget.snapshot().allocatedNanoGbp, requestCost(value));
      assert.equal(f.budget.snapshot().attempts, 1);
      assert.throws(() => f.budget.preflightPipeline(FLASH), code('STORY_BUDGET_INFEASIBLE'));
    }
  }
});

test('cost telemetry is a redacted scalar allowlist, never child names, prompts, response text or schema', async () => {
  const f = fixture();
  const secrets = ['PRIVATE_CHILD_CANARY', 'PRIVATE_PROMPT_CANARY', 'PRIVATE_SYSTEM_CANARY', 'PRIVATE_SCHEMA_CANARY', 'PRIVATE_RESPONSE_CANARY'];
  const value = request({ contents: `${secrets[0]} ${secrets[1]}`, config: { systemInstruction: secrets[2], responseSchema: { description: secrets[3] } } });
  await (await f.budget.beforeAttempt(value, 'critic')).finish({ ...knownUsage(), text: secrets[4] });
  await (await f.budget.beforeAttempt(value, 'critic')).finish();
  const keys = ['event', 'stage', 'model', 'version', 'allocatedNanoGbp', 'estimatedGbpCost', 'ceilingGbp', 'gbpPerUsdAssumption',
    'blocked', 'usageOverrunNanoGbp', 'estimatedLiabilityGbp', 'actualEstimatedGbpCost',
    'inputTokens', 'thinkingTokens', 'outputTokens', 'unknownUsageAttempts', 'attempts', 'usageKnown', 'inputTokenUpperBound', 'combinedOutputTokenCap', 'usageExceededEnvelope'].sort();
  for (const record of f.logs) {
    assert.deepEqual(Object.keys(record).sort(), keys);
    assert.ok(Object.values(record).every(value => ['string', 'number', 'boolean'].includes(typeof value)));
    assert.equal(record.event, 'story_token_cost');
  }
  const serialized = JSON.stringify({ logs: f.logs, reservations: f.reservations, snapshot: f.budget.snapshot() });
  for (const secret of secrets) assert.equal(serialized.includes(secret), false, secret);
});

// Small atomic transaction mock: real production callback, nested references,
// read-before-write enforcement, rollback on rejection, no Firebase SDK/import.
function databaseFixture(jobs = {}, monthly = {}) {
  const documents = new Map(Object.entries({ ...jobs, ...monthly }).map(([path, data]) => [path, clone(data)]));
  const reads = []; const writes = []; const transactionOptions = [];
  const ref = path => ({ path, collection: name => collection(`${path}/${name}`) });
  const collection = path => ({ doc: id => ref(`${path}/${id}`) });
  const db = { collection, async runTransaction(callback, options) {
    transactionOptions.push(clone(options)); const pending = [];
    const result = await callback({
      async get(reference) {
        assert.equal(pending.length, 0, 'Firestore requires all reads before writes');
        reads.push(reference.path); const data = documents.get(reference.path);
        return { exists: data !== undefined, data: () => clone(data) };
      },
      set(reference, data, setOptions) { pending.push({ kind: 'set', path: reference.path, data: clone(data), options: clone(setOptions) }); },
      update(reference, data) {
        assert.ok(documents.has(reference.path), 'cannot update a missing document');
        pending.push({ kind: 'update', path: reference.path, data: clone(data) });
      },
    });
    for (const write of pending) {
      const merge = write.kind === 'update' || write.options?.merge;
      documents.set(write.path, merge ? { ...documents.get(write.path), ...write.data } : write.data);
      writes.push(write);
    }
    return result;
  } };
  return { db, documents, reads, writes, transactionOptions };
}
function liveJob(overrides = {}) {
  return { uid: 'synthetic-owner', environment: 'production', status: 'running', workerId: 'local-worker', leaseUntil: NOW + 60000, ...overrides };
}
const monthlyPath = (environment = 'production', month = '2026-12', uid = 'synthetic-owner') => `users/${uid}/aiCostBudgets/${environment}-${month}`;
function durable(f, jobId = 'job', environment = 'production', now = () => NOW) {
  return createJobCostReservation({ db: f.db, jobId, workerId: 'local-worker', environment, now });
}
function allocation(previousNanoGbp = 0, allocatedNanoGbp = 1000) {
  return { previousNanoGbp, allocatedNanoGbp, ceilingNanoGbp: LIMIT, stage: 'critic' };
}

test('job reservation atomically checks lease/environment/CAS and persists job plus separate monthly allocation', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob() }, { [monthlyPath()]: { allocatedNanoGbp: 5000, retained: true } });
  const receipt = await durable(f)(allocation(0, 3000));
  assert.deepEqual(receipt, { uid: 'synthetic-owner', monthKey: '2026-12', attempt: '3000', reservedNanoGbp: 3000, allocatedNanoGbp: 3000 });
  assert.deepEqual(f.reads, ['jobs/job', 'accountDeletions/synthetic-owner', monthlyPath()]);
  assert.deepEqual(f.transactionOptions, [{ maxAttempts: 3 }]);
  assert.equal(f.writes.length, 2);
  assert.equal(f.writes[0].path, monthlyPath());
  assert.deepEqual(f.writes[0].options, { merge: true });
  assert.deepEqual(f.documents.get('jobs/job').storyCostBudget, { version: 1, monthKey: '2026-12', monthAllocationsNanoGbp: { '2026-12': 3000 }, allocatedNanoGbp: 3000, ceilingNanoGbp: LIMIT });
  assert.deepEqual(f.documents.get(monthlyPath()), { version: 1, monthKey: '2026-12', environment: 'production', allocatedNanoGbp: 8000, ceilingNanoGbp: MONTHLY_LIMIT, updatedAt: NOW, retained: true });
  await durable(f)(allocation(3000, 7000));
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, 12000, 'only the delta is added to the monthly ledger');
  const before = clone([...f.documents]);
  await assert.rejects(durable(f)(allocation(3000, 8000)), code('STORY_BUDGET_STATE_CONFLICT'));
  assert.deepEqual([...f.documents], before, 'stale CAS does not overwrite either allocation');
});

for (const item of [
  { label: 'missing job', missing: true },
  { label: 'wrong environment', job: { environment: 'staging' } },
  { label: 'wrong worker', job: { workerId: 'other-worker' } },
  { label: 'nonrunning status', job: { status: 'refundPending' } },
  { label: 'expired lease', job: { leaseUntil: NOW - 1 } },
  { label: 'exact lease boundary', job: { leaseUntil: NOW } },
  { label: 'missing lease', job: { leaseUntil: undefined } },
]) test(`job cost reservation fences ${item.label} without monthly writes`, async () => {
  const f = databaseFixture(item.missing ? {} : { 'jobs/job': liveJob(item.job) }); const before = clone([...f.documents]);
  await assert.rejects(durable(f)(allocation()), code('JOB_LEASE_LOST'));
  assert.deepEqual([...f.documents], before); assert.deepEqual(f.writes, []);
  assert.deepEqual(f.reads, ['jobs/job']);
});

test('job CAS, per-job ceiling, malformed user IDs and month keys fail before monthly mutations', async () => {
  const cases = [
    { job: { storyCostBudget: { allocatedNanoGbp: 1 } }, row: allocation(), expected: 'STORY_BUDGET_STATE_CONFLICT' },
    { row: allocation(0, LIMIT + 1), expected: 'STORY_BUDGET_STATE_CONFLICT' },
    ...['', 'bad/uid', 'x'.repeat(129), null, 42].map(uid => ({ job: { uid }, expected: 'INVALID_UID' })),
    { job: { storyCostBudget: { monthKey: 'not-a-month' } }, expected: 'STORY_BUDGET_STATE_INVALID' },
  ];
  for (const item of cases) {
    const f = databaseFixture({ 'jobs/job': liveJob(item.job) }); const before = clone([...f.documents]);
    await assert.rejects(durable(f)(item.row || allocation()), code(item.expected));
    assert.deepEqual([...f.documents], before); assert.deepEqual(f.writes, []);
  }
});

test('monthly ledgers are separated by environment, user and month; legacy environment defaults to production', async () => {
  const jobs = {
    'jobs/prod': liveJob({ environment: undefined }),
    'jobs/stage': liveJob({ environment: 'staging' }),
    'jobs/other-user': liveJob({ uid: 'other-owner' }),
    'jobs/january': liveJob({ leaseUntil: Date.parse('2027-01-01T01:00:00Z'), storyCostBudget: { allocatedNanoGbp: 0, monthKey: '2027-01' } }),
  };
  const f = databaseFixture(jobs);
  for (const [id, environment, amount] of [['prod', 'production', 1000], ['stage', 'staging', 2000], ['other-user', 'production', 3000], ['january', 'production', 4000]]) {
    await durable(f, id, environment, () => id === 'january' ? Date.parse('2027-01-01T00:00:00Z') : NOW)(allocation(0, amount));
  }
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, 1000);
  assert.equal(f.documents.get(monthlyPath('staging')).allocatedNanoGbp, 2000);
  assert.equal(f.documents.get(monthlyPath('production', '2026-12', 'other-owner')).allocatedNanoGbp, 3000);
  assert.equal(f.documents.get(monthlyPath('production', '2027-01')).allocatedNanoGbp, 4000);
});

test('job redelivery debits only the new UTC month and retains full historical and cumulative allocations', async () => {
  const prior = 3000;
  const f = databaseFixture({ 'jobs/job': liveJob({ leaseUntil: Date.parse('2027-01-01T01:00:00Z'), storyCostBudget: { allocatedNanoGbp: prior, monthKey: '2026-12' } }) },
    { [monthlyPath()]: { allocatedNanoGbp: prior } });
  const reserve = durable(f, 'job', 'production', () => Date.parse('2027-01-01T00:00:00Z'));
  const receipt = await reserve(allocation(prior, 5000));
  assert.equal(receipt.monthKey, '2027-01');
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, prior);
  assert.equal(f.documents.get(monthlyPath('production', '2027-01')).allocatedNanoGbp, 2000);
  assert.equal(f.documents.get('jobs/job').storyCostBudget.monthKey, '2026-12');
  assert.deepEqual(f.documents.get('jobs/job').storyCostBudget.monthAllocationsNanoGbp, { '2026-12': prior, '2027-01': 2000 });
  await reserve(allocation(5000, LIMIT));
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, prior);
  assert.equal(f.documents.get(monthlyPath('production', '2027-01')).allocatedNanoGbp, LIMIT - prior);
  const before = clone([...f.documents]);
  await assert.rejects(reserve(allocation(LIMIT, LIMIT + 1)), code('STORY_BUDGET_STATE_CONFLICT'));
  assert.deepEqual([...f.documents], before, 'rollover does not reset the job cap');
});

test('rollover checks the current monthly cap, never capacity in the original month', async () => {
  const january = Date.parse('2027-01-01T00:00:00Z');
  for (const currentFull of [false, true]) {
    const f = databaseFixture({ 'jobs/job': liveJob({ leaseUntil: january + 60000,
      storyCostBudget: { allocatedNanoGbp: 3000, monthKey: '2026-12' } }) }, {
      [monthlyPath()]: { allocatedNanoGbp: currentFull ? 3000 : MONTHLY_LIMIT },
      [monthlyPath('production', '2027-01')]: { allocatedNanoGbp: currentFull ? MONTHLY_LIMIT : MONTHLY_LIMIT - 2000 },
    });
    const reserve = durable(f, 'job', 'production', () => january); const before = clone([...f.documents]);
    if (currentFull) {
      await assert.rejects(reserve(allocation(3000, 5000)), code('STORY_MONTHLY_COST_LIMIT'));
      assert.deepEqual([...f.documents], before);
    } else {
      await reserve(allocation(3000, 5000));
      assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, MONTHLY_LIMIT);
      assert.equal(f.documents.get(monthlyPath('production', '2027-01')).allocatedNanoGbp, MONTHLY_LIMIT);
      await assert.rejects(reserve(allocation(5000, 5001)), code('STORY_MONTHLY_COST_LIMIT'));
    }
  }
});

test('per-job month accounting is bounded and rejects malformed or inconsistent historical state', async () => {
  const cases = [
    { monthAllocationsNanoGbp: { '2026-12': 999 } },
    { monthAllocationsNanoGbp: { '2026-13': 1000 } },
    { monthAllocationsNanoGbp: { '2026-12': -1 } },
    { monthAllocationsNanoGbp: { '2026-10': 500, '2026-11': 500 } },
    { monthAllocationsNanoGbp: { '2026-10': 300, '2026-11': 300, '2026-12': 400 } },
  ];
  for (const state of cases) {
    const f = databaseFixture({ 'jobs/job': liveJob({ storyCostBudget: { allocatedNanoGbp: 1000, monthKey: '2026-12', ...state } }) });
    await assert.rejects(durable(f)(allocation(1000, 2000)), code('STORY_BUDGET_STATE_INVALID'));
    assert.deepEqual(f.writes, []);
  }
});

test('monthly 1,650,000,000 nanoGBP remains reserved across 30 failed/refunded jobs, then blocks job 31', async () => {
  const jobs = Object.fromEntries(Array.from({ length: 31 }, (_, index) => [`jobs/job-${index + 1}`, liveJob()]));
  const f = databaseFixture(jobs);
  for (let index = 1; index <= 30; index++) {
    await durable(f, `job-${index}`)(allocation(0, LIMIT));
    // Mock external credit refund/state transition, not provider allocation.
    const job = f.documents.get(`jobs/job-${index}`);
    f.documents.set(`jobs/job-${index}`, { ...job, status: 'failed', refundedAt: NOW, consumed: 'starter' });
    assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, index * LIMIT);
    assert.equal(f.documents.get(`jobs/job-${index}`).storyCostBudget.allocatedNanoGbp, LIMIT);
  }
  const before = clone([...f.documents]);
  await assert.rejects(durable(f, 'job-31')(allocation(0, 1)), code('STORY_MONTHLY_COST_LIMIT'));
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, MONTHLY_LIMIT);
  assert.deepEqual([...f.documents], before);
  assert.equal(f.writes.length, 60);
  // These are 30 reservation records, NOT thirty generated stories.
});

test('real budget plus job reservation retains known, missing and failed provider usage in the monthly ledger', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob() });
  const b = fixture({ reserve: durable(f) }).budget;
  const value = request({ model: FLASH, maxOutputTokens: 100 }); const cost = requestCost(value); let calls = 0;
  const client = { models: { generateContent: async () => {
    calls++;
    if (calls === 1) return knownUsage();
    if (calls === 2) return { text: 'no usage' };
    throw new TypeError('ambiguous mocked failure');
  } } };
  await generateContentWithRetry(client, value, retryOptions(b));
  await generateContentWithRetry(client, value, retryOptions(b));
  await assert.rejects(generateContentWithRetry(client, value, retryOptions(b)), TypeError);
  assert.equal(b.snapshot().allocatedNanoGbp, cost * 3);
  assert.equal(b.snapshot().unknownUsageAttempts, 2);
  assert.equal(f.documents.get('jobs/job').storyCostBudget.allocatedNanoGbp, cost * 3);
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, cost * 3);
  f.documents.set('jobs/job', { ...f.documents.get('jobs/job'), status: 'failed', refundedAt: NOW });
  const other = liveJob(); f.documents.set('jobs/next-job', other);
  await durable(f, 'next-job')(allocation(0, 1000));
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, cost * 3 + 1000);
});

test('malformed monthly allocation and decreasing job reservations roll back both writes', async () => {
  for (const previousMonthly of [undefined, null, -1, 0.5, '0', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, MONTHLY_LIMIT]) {
    const f = databaseFixture({ 'jobs/job': liveJob() }, { [monthlyPath()]: { allocatedNanoGbp: previousMonthly } });
    const before = clone([...f.documents]);
    await assert.rejects(durable(f)(allocation()), code('STORY_MONTHLY_COST_LIMIT'));
    assert.deepEqual([...f.documents], before); assert.deepEqual(f.writes, []);
  }
  const f = databaseFixture({ 'jobs/job': liveJob({ storyCostBudget: { allocatedNanoGbp: 1000, monthKey: '2026-12' } }) }, { [monthlyPath()]: { allocatedNanoGbp: 1000 } });
  await assert.rejects(durable(f)(allocation(1000, 500)), code('STORY_MONTHLY_COST_LIMIT'));
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, 1000);
  assert.deepEqual(f.writes, []);
});

test('production writer and critic require the shared budget before any SDK or ADC work', async t => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  t.after(() => previous === undefined ? delete process.env.NODE_ENV : process.env.NODE_ENV = previous);
  const { criticStory } = await import('../../services/story-quality-passes.js');
  await assert.rejects(generateStory(), code('STORY_COST_BUDGET_REQUIRED'));
  await assert.rejects(criticStory(), code('STORY_COST_BUDGET_REQUIRED'));
});

test('inherited price and stage keys fail before allocation', async () => {
  for (const value of ['__proto__', 'constructor', 'toString']) {
    assert.throws(() => storyModelConfig(value), code('STORY_MODEL_UNPRICED'));
    const { budget, reservations } = fixture();
    await assert.rejects(budget.beforeAttempt(request(), value), code('STORY_OUTPUT_TOKEN_LIMIT'));
    assert.equal(reservations.length, 0);
    assert.equal(budget.snapshot().allocatedNanoGbp, 0);
  }
});

const breachedUsage = () => knownUsage({ promptTokenCount: 100_000_000, thoughtsTokenCount: 100_000_000, candidatesTokenCount: 100_000_000 });
function actualUsageCost(response, model = HELPER) {
  const usage = response.usageMetadata; const price = STORY_MODEL_PRICES[model];
  return Math.ceil(usage.promptTokenCount * price.input * 0.85 * 1000)
    + Math.ceil((usage.thoughtsTokenCount + usage.candidatesTokenCount) * price.output * 0.85 * 1000);
}

test('durable breach preserves allocation and uncapped liability; redelivery and another job in that month are blocked', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob(), 'jobs/other': liveJob() });
  const reserve = durable(f); const b = fixture({ reserve }).budget;
  const value = request(); const cost = requestCost(value); const usage = breachedUsage(); const actual = actualUsageCost(usage);
  const attempt = await b.beforeAttempt(value, 'critic');
  await assert.rejects(attempt.finish(usage), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  const jobBudget = f.documents.get('jobs/job').storyCostBudget; const monthly = f.documents.get(monthlyPath());
  assert.equal(jobBudget.blocked, true); assert.equal(monthly.blocked, true);
  assert.equal(jobBudget.allocatedNanoGbp, cost); assert.equal(monthly.allocatedNanoGbp, cost);
  assert.equal(jobBudget.usageOverrunNanoGbp, actual - cost);
  assert.equal(monthly.usageOverrunNanoGbp, actual - cost);
  assert.equal(jobBudget.estimatedLiabilityNanoGbp, actual);
  assert.equal(monthly.estimatedLiabilityNanoGbp, actual);
  assert.ok(actual > LIMIT, 'estimated liability is not capped at the software allocation');
  assert.equal(b.snapshot().actualEstimatedGbpCost, actual / 1e9);
  assert.equal(b.snapshot().estimatedLiabilityGbp, actual / 1e9);
  assert.equal(b.snapshot().estimatedGbpCost, cost / 1e9);
  assert.deepEqual(jobBudget.usageBreaches[String(cost)], { monthKey: '2026-12', reservedNanoGbp: cost, actualEstimatedNanoGbp: actual });
  const before = clone([...f.documents]); const count = f.writes.length;
  await assert.rejects(attempt.finish(), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  assert.deepEqual([...f.documents], before); assert.equal(f.writes.length, count);
  const resumed = fixture({ state: jobBudget, reserve: durable(f) }).budget;
  assert.equal(resumed.snapshot().estimatedLiabilityGbp, actual / 1e9);
  assert.throws(() => resumed.preflightWriter(FLASH), code('STORY_COST_BLOCKED'));
  await assert.rejects(resumed.beforeAttempt(value, 'critic'), code('STORY_COST_BLOCKED'));
  // Even a stale/missing in-memory blocked flag cannot bypass persisted fences.
  await assert.rejects(durable(f)(allocation(cost, cost + 1)), code('STORY_COST_BLOCKED'));
  await assert.rejects(durable(f, 'other')(allocation()), code('STORY_COST_BLOCKED'));
  assert.deepEqual([...f.documents], before);
});

test('reserved breaches reconcile after every terminal job status without a current worker lease', async () => {
  for (const status of ['canceled', 'cancelled', 'failed', 'completed', 'refundPending']) {
    const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f);
    const b = fixture({ reserve }).budget; const value = request(); const attempt = await b.beforeAttempt(value, 'critic');
    const job = f.documents.get('jobs/job');
    f.documents.set('jobs/job', { ...job, status, workerId: 'replacement-worker', leaseUntil: NOW - 1, refundedAt: NOW });
    await assert.rejects(attempt.finish(breachedUsage()), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
    assert.equal(f.documents.get('jobs/job').status, status);
    assert.equal(f.documents.get('jobs/job').storyCostBudget.blocked, true);
    assert.equal(f.documents.get(monthlyPath()).blocked, true);
    assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, requestCost(value));
  }
});

test('late provider completion after cancellation durably poisons the terminal job and original month', async () => {
  const started = deferred(); const provider = deferred(); const reconciled = deferred();
  const f = databaseFixture({ 'jobs/job': liveJob(), 'jobs/other': liveJob() });
  const reserve = durable(f); const reconcile = reserve.reconcileBreach;
  reserve.reconcileBreach = async (...args) => { try { return await reconcile(...args); } finally { reconciled.resolve(); } };
  const b = fixture({ reserve }).budget; const controller = new AbortController(); const reason = new Error('synthetic cancellation');
  const limiter = createProviderLimiter({ maxConcurrent: 1 });
  const client = { models: { generateContent: async () => { started.resolve(); return provider.promise; } } };
  const run = generateContentWithRetry(client, request(), retryOptions(b, 'critic', { signal: controller.signal, limiter }));
  await started.promise; controller.abort(reason); await assert.rejects(run, caught => caught === reason);
  f.documents.set('jobs/job', { ...f.documents.get('jobs/job'), status: 'canceled', workerId: null, leaseUntil: 0 });
  assert.equal(limiter.snapshot().active, 1, 'the canceled underlying dispatch still owns its slot');
  provider.resolve(breachedUsage()); await reconciled.promise;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(limiter.snapshot().active, 0);
  assert.equal(f.documents.get('jobs/job').storyCostBudget.blocked, true);
  assert.equal(f.documents.get(monthlyPath()).blocked, true);
  await assert.rejects(durable(f, 'other')(allocation()), code('STORY_COST_BLOCKED'));
  f.documents.set('jobs/job', { ...f.documents.get('jobs/job'), status: 'running', workerId: 'local-worker', leaseUntil: NOW + 60000 });
  const spent = requestCost(request());
  await assert.rejects(durable(f)(allocation(spent, spent + 1)), code('STORY_COST_BLOCKED'));
});

test('breach settlement awaits durable poison; a persistence failure never accepts a provider response', async () => {
  const gate = deferred(); const started = deferred(); const problem = new Error('synthetic persistence failure');
  const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f);
  reserve.reconcileBreach = async () => { started.resolve(); await gate.promise; throw problem; };
  const b = fixture({ reserve }).budget; let accepted = false; let settled = false; let calls = 0;
  const run = generateContentWithRetry({ models: { generateContent: async () => { calls++; return { text: 'must not be accepted', ...breachedUsage() }; } } },
    request(), retryOptions(b, 'critic'));
  const observed = run.then(() => { accepted = true; settled = true; }, error => { settled = true; assert.equal(error, problem); });
  await started.promise;
  assert.equal(accepted, false); assert.equal(settled, false); assert.equal(b.snapshot().blocked, true);
  await assert.rejects(b.beforeAttempt(request(), 'critic'), code('STORY_COST_BLOCKED'));
  gate.resolve(); await observed;
  assert.equal(accepted, false); assert.equal(calls, 1);
  assert.equal(f.documents.get(monthlyPath()).allocatedNanoGbp, requestCost(request()));
});

test('duplicate concurrent finishes share poison work and a failed poison retries with original receipt and usage', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f); const reconcile = reserve.reconcileBreach;
  const problem = new Error('synthetic transaction failure'); const gate = deferred(); const started = deferred(); let poisons = 0;
  reserve.reconcileBreach = async (...args) => {
    poisons++;
    if (poisons === 1) { started.resolve(); await gate.promise; throw problem; }
    return reconcile(...args);
  };
  const { budget, logs } = fixture({ reserve }); const attempt = await budget.beforeAttempt(request(), 'critic');
  const first = assert.rejects(attempt.finish(breachedUsage()), caught => caught === problem);
  await started.promise;
  const second = assert.rejects(attempt.finish(), caught => caught === problem);
  assert.equal(poisons, 1); gate.resolve(); await Promise.all([first, second]);
  assert.equal(f.documents.get('jobs/job').storyCostBudget.blocked, undefined);
  await assert.rejects(attempt.finish(knownUsage()), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  assert.equal(poisons, 2); assert.equal(logs.length, 1);
  assert.equal(f.documents.get('jobs/job').storyCostBudget.estimatedLiabilityNanoGbp, actualUsageCost(breachedUsage()));
  const before = clone([...f.documents]); const writes = f.writes.length;
  await assert.rejects(attempt.finish(), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  assert.equal(poisons, 2); assert.equal(f.writes.length, writes); assert.deepEqual([...f.documents], before);
});

test('ambiguous successful poison commit is safely retried without double-counting liability', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f);
  const attempt = await fixture({ reserve }).budget.beforeAttempt(request(), 'critic');
  const run = f.db.runTransaction; const problem = new Error('synthetic lost commit acknowledgement'); let loseAck = true;
  f.db.runTransaction = async (...args) => { const result = await run(...args); if (loseAck) { loseAck = false; throw problem; } return result; };
  await assert.rejects(attempt.finish(breachedUsage()), caught => caught === problem);
  const before = clone([...f.documents]); const writes = f.writes.length;
  await assert.rejects(attempt.finish(), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  assert.deepEqual([...f.documents], before); assert.equal(f.writes.length, writes);
});

test('breach reconciliation accepts only the exact trusted reservation receipt', async () => {
  const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f);
  const receipt = await reserve(allocation()); const before = clone([...f.documents]);
  for (const untrusted of [undefined, { ...receipt }, { ...receipt, monthKey: '2027-01' }]) {
    await assert.rejects(reserve.reconcileBreach(untrusted, { actualEstimatedNanoGbp: 2000 }), code('STORY_BUDGET_STATE_INVALID'));
  }
  for (const amount of [NaN, Infinity, -1, '2000']) {
    await assert.rejects(reserve.reconcileBreach(receipt, { actualEstimatedNanoGbp: amount }), code('STORY_BUDGET_STATE_INVALID'));
  }
  assert.deepEqual([...f.documents], before);
});

test('account deletion and missing jobs never resurrect personal budget data on a late breach', async () => {
  for (const outcome of ['tombstone', 'missing job', 'deleted ledger']) {
    const f = databaseFixture({ 'jobs/job': liveJob() }); const reserve = durable(f);
    const b = fixture({ reserve }).budget; const attempt = await b.beforeAttempt(request(), 'critic');
    f.documents.delete(monthlyPath());
    if (outcome === 'tombstone') f.documents.set('accountDeletions/synthetic-owner', { status: 'completed' });
    if (outcome === 'missing job') f.documents.delete('jobs/job');
    const before = clone([...f.documents]); const writes = f.writes.length;
    await assert.rejects(attempt.finish(breachedUsage()), code(outcome === 'deleted ledger' ? 'STORY_BUDGET_STATE_CONFLICT' : 'STORY_USAGE_ENVELOPE_EXCEEDED'));
    assert.deepEqual([...f.documents], before); assert.equal(f.writes.length, writes);
    assert.equal(f.documents.has(monthlyPath()), false);
  }
  const f = databaseFixture({ 'jobs/job': liveJob(), 'accountDeletions/synthetic-owner': { status: 'in_progress' } });
  await assert.rejects(durable(f)(allocation()), code('ACCOUNT_DELETING'));
  assert.equal(f.documents.has(monthlyPath()), false); assert.deepEqual(f.writes, []);
});

test('rollover late breach blocks its receipt month and keeps both month allocations and unrelated unknown attempts', async () => {
  const january = Date.parse('2027-01-01T00:00:00Z'); let time = NOW;
  const f = databaseFixture({ 'jobs/job': liveJob({ leaseUntil: january + 60000 }), 'jobs/other': liveJob({ leaseUntil: january + 60000 }) });
  const reserve = durable(f, 'job', 'production', () => time);
  const b = fixture({ reserve, now: () => time }).budget; const value = request(); const cost = requestCost(value);
  const december = await b.beforeAttempt(value, 'critic');
  time = january;
  await b.beforeAttempt(value, 'critic'); // Outstanding/unknown stays fully allocated.
  await assert.rejects(december.finish(breachedUsage()), code('STORY_USAGE_ENVELOPE_EXCEEDED'));
  const budget = f.documents.get('jobs/job').storyCostBudget;
  assert.deepEqual(budget.monthAllocationsNanoGbp, { '2026-12': cost, '2027-01': cost });
  assert.equal(budget.allocatedNanoGbp, cost * 2);
  assert.equal(budget.estimatedLiabilityNanoGbp, actualUsageCost(breachedUsage()) + cost);
  assert.equal(f.documents.get(monthlyPath()).blocked, true);
  assert.equal(f.documents.get(monthlyPath()).estimatedLiabilityNanoGbp, actualUsageCost(breachedUsage()));
  assert.equal(f.documents.get(monthlyPath('production', '2027-01')).blocked, undefined);
  assert.equal(b.snapshot().unknownUsageAttempts, 1);
  await assert.rejects(durable(f, 'other')(allocation()), code('STORY_COST_BLOCKED'));
  await durable(f, 'other', 'production', () => january)(allocation());
  await assert.rejects(durable(f, 'job', 'production', () => january)(allocation(cost * 2, cost * 2 + 1)), code('STORY_COST_BLOCKED'));
});
