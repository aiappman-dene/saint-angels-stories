import { createStoryTaskEnqueuer } from '../../services/story-queue.js';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { RUNTIME_LIMITS } from '../../config/runtime-limits.js';
import { queueGuard, acquireGenerationSlot, getActiveRequests, getActiveGenerations } from '../../middleware/queue-guard.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import crypto from 'node:crypto';
import express from 'express';
import { body, validationResult } from 'express-validator';
import { protos } from '@google-cloud/tasks';
import * as everlasting from '../../services/everlasting-request.js';
import * as memory from '../../services/story-memory.js';
import { recoveryShardFor } from '../../services/job-shards.js';
import { assertUid, assertDocumentId, assertOwnedChild } from '../../services/security-contracts.js';
import { STORY_LANGUAGES, countContentWords, isContentLanguage, normalizeContentLanguage } from '../../public/modules/story-locale.js';
import { scoreLocalizedStoryQuality } from '../../services/localized-story-quality.js';
import { normalizeCritic } from '../../services/story-quality-passes.js';
import { normalizeStoryResult } from '../../services/ai-service.js';
import { createStoryTaskPayload, taskNameFor } from '../../services/story-task-contract.js';
import { createPipelineContext, serverFunction } from '../test-helpers/active-story-pipeline.mjs';
import { googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked } from '../../services/google-play-entitlements.js';
import { createJobCostReservation } from '../../services/story-cost-budget.js';

// Production functions are evaluated in a VM. No server import/startup, ADC,
// cloud clients, real queue enqueue, Firebase writes, or provider requests.
const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const queueSource = fs.readFileSync(new URL('../../services/story-queue.js', import.meta.url), 'utf8');
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const observations = [];
const record = (check, status, detail, data = {}) => observations.push({ check, status, execution: 'EXECUTED_LOCAL_WITH_MOCKS', detail, ...data });
test.after(() => {
  if (process.env.STORY_PIPELINE_EVIDENCE_PATH) fs.writeFileSync(process.env.STORY_PIPELINE_EVIDENCE_PATH, JSON.stringify({ scope: 'Offline deterministic desired-behavior regression contracts. No live quality or cloud readiness proof. No paid calls and no live services.', observations }, null, 2) + '\n');
});

function firestore(initial = {}, { retry = false } = {}) {
  const records = new Map(Object.entries(clone(initial)));
  let tail = Promise.resolve();
  const apply = (path, value, merge = false) => {
    const out = merge ? { ...(records.get(path) || {}) } : {};
    for (const [key, item] of Object.entries(value)) out[key] = item && typeof item === 'object' && '__increment' in item ? Number(out[key] || 0) + item.__increment : clone(item);
    records.set(path, out);
  };
  const snapshot = path => ({ exists: records.has(path), data: () => clone(records.get(path)) });
  const ref = path => ({ path, collection: name => ref(`${path}/${name}`), doc: id => ref(`${path}/${id}`), get: async () => snapshot(path), set: async (value, options) => apply(path, value, options?.merge), update: async value => { if (!records.has(path)) throw Error('MISSING_DOCUMENT'); apply(path, value, true); } });
  const db = { records, collection: name => ref(name), runTransaction(callback) {
    const execute = async commit => {
      let wrote = false; const writes = [];
      const tx = {
        get: async target => { assert.equal(wrote, false, 'Firestore reads must precede writes'); return snapshot(target.path); },
        set: (target, value, options) => { wrote = true; writes.push(() => apply(target.path, value, options?.merge)); },
        update: (target, value) => { wrote = true; writes.push(() => { assert.ok(records.has(target.path)); apply(target.path, value, true); }); },
        create: (target, value) => { wrote = true; writes.push(() => { assert.equal(records.has(target.path), false); apply(target.path, value); }); },
        delete: target => { wrote = true; writes.push(() => records.delete(target.path)); },
      };
      const value = await callback(tx); if (commit) writes.forEach(write => write()); return value;
    };
    const result = tail.then(async () => { if (retry) await execute(false); return execute(true); });
    tail = result.catch(() => {}); return result;
  } };
  return db;
}
function runtime(overrides = {}) {
  const logs = [];
  const context = vm.createContext({
    console, crypto, googlePlayOrderRef, googlePlayStarterAllocations, googlePlayRefundUnitRevoked, recoveryShardFor, assertUid, assertDocumentId, assertOwnedChild, normalizeContentLanguage, countContentWords, RUNTIME_LIMITS, acquireGenerationSlot, createJobCostReservation, ...everlasting, ...memory,
    FieldValue: { increment: value => ({ __increment: value }) },
    STAGING_TEST_CREDITS_ENABLED: false, JOBS_COLLECTION: 'jobs', USER_LOCKS_COLLECTION: 'generationLocks',
    RUNTIME_ENVIRONMENT: 'production', INSTANCE_ID: 'offline-worker', JOB_LEASE_MS: 45000, JOB_HEARTBEAT_MS: 15000,
    processingJobs: new Set(), jobStore: new Map(),
    setTimeout, clearTimeout, AbortController,
    setInterval: () => 1, clearInterval: () => {},
    logEvent: value => logs.push(value),
    recordSharedThemeKeywords: async () => {}, heartbeatFirestoreJob: async () => {}, refreshGenerationLock: async () => {},
    runStoryPipeline: async () => { throw Error('FORBIDDEN_NO_AI'); },
    ...overrides,
  });
  for (const name of ['billingLedgerRef', 'billingProfileRef', 'readBillingBuckets', 'idempotencyDocId', 'stableRequestFingerprint', 'consumeStory', 'refundStory', 'createJob', 'claimFirestoreJob', 'getChildStoryMemory', 'persistStoryMemory', 'resolveJob', 'failJob', 'loadJob', 'releaseGenerationLock', 'generateWithTimeout', 'validateSleepyStoryContract', 'processFirestoreJob', 'normalizeGenerateMode']) vm.runInContext(`${name} = (${serverFunction(name)});`, context);
  Object.assign(context, overrides);
  return { context, logs };
}
const MODES = [
  { name: 'Quick Story', mode: 'random', length: 'medium', storyType: 'quick' },
  { name: 'Sleepy Story', mode: 'sleepy', length: 'medium', storyType: 'sleepy' },
  { name: 'Magic Adventure', mode: 'long-surprise', length: 'long', storyType: 'magic' },
  { name: 'Family Magic', mode: 'family-magic', length: 'medium', storyType: 'family-magic', familyMagic: { enabled: true, familyMembers: [{ name: 'Mum', relationship: 'mother' }] } },
  { name: 'Everlasting', mode: 'long-surprise', length: 'long', storyType: 'everlasting', everlastingStory: true, chapterNumber: 1, coreDream: 'being a magician', coreCanon: { coreDream: 'being a magician', heroIdentity: 'Dimitrie the magician', keyPowers: [], coreItems: [], coreCompanions: [] } },
];
const phrases = {
  fr: 'Dimitrie choisit le chemin doux et calme dans la nuit. «Je comprends», dit Dimitrie. Le sommeil revient.',
  es: 'Dimitrie eligió un camino suave en la noche tranquila. «Yo comprendo», dijo Dimitrie. El sueño llegó con calma.',
  pt: 'Dimitrie escolheu um caminho suave na noite tranquila. «Eu compreendo», disse Dimitrie. O sono trouxe paz e calma.',
  de: 'Dimitrie wählt einen sanften Weg in der ruhigen Nacht. «Ich verstehe», sagt Dimitrie. Der Schlaf kommt warm und still.',
  it: 'Dimitrie scelse una strada dolce nella notte tranquilla. «Io capisco», disse Dimitrie. Il sonno porta pace e calma.',
  ja: 'Dimitrieは地図を見つけた。静かな夜に「道を選ぼう」と話した。やさしい夢を見ながら眠った。',
  'zh-CN': 'Dimitrie发现地图，选择道路。「我明白了。」温暖安静的夜里，孩子安心睡觉。',
  ar: 'Dimitrie اختار الطريق في الليل الهادئ. «أنا أفهم»، قال Dimitrie. كان الحلم لطيفاً والنوم دافئاً مع سلام.',
  hi: 'Dimitrie ने रास्ता चुन लिया। «मैं समझ गया», Dimitrie ने कहा। शांत रात में कोमल सपना और नींद सुरक्षित थी।',
  ur: 'Dimitrie نے راستہ چن لیا۔ «میں سمجھ گیا»، Dimitrie نے کہا۔ نرم رات میں پرسکون خواب اور نیند محفوظ تھی۔',
};
function fixture(language = 'en-GB', { nativeCjk = false } = {}) {
  let sections;
  if (nativeCjk) {
    let section = ''; while (countContentWords(section, language) < 165) section += phrases[language];
    sections = Array.from({ length: 5 }, () => section);
  } else {
    const prefix = phrases[language] || "Dimitrie tested the blocked wheel and chose the route because the key fitted. 'I can mend it,' Dimitrie said. He repaired the latch and returned home to a warm quiet sleep.";
    sections = Array.from({ length: 5 }, (_, scene) => {
      let words = prefix.split(/\s+/u); while (words.length < 170) words.push(`detail${scene}-${words.length}`);
      return words.join(' ') + '.';
    });
  }
  return { title: language === 'ja' ? '地図の夜' : language === 'zh-CN' ? '地图之夜' : language === 'hi' ? 'शांत रात' : ['ar', 'ur'].includes(language) ? 'ليلة هادئة' : 'Dimitrie', sections,
    storyBible: { protagonistWant: 'Mend the compass', protagonistNeed: 'Test carefully', actTwoFlaw: 'Rushing', worldRule: 'Measurements open the latch', immutableTraits: ['kind child', 'compass'] },
    beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'curiosity', obstacleOrReversal: 'stuck latch', sensoryDetail: 'brass clicks' })),
    usedSeed: { seedId: 'local-fixed-seed', category: 'magic', setting: 'Local Quay' }, continuitySummary: 'A synthetic contract summary.', doorwayDiscovery: 'A warm new door.', heroState: { powers: ['magic'], inventory: ['compass'], chapterNumber: 1 } };
}
const goodCritic = normalizeCritic({ stakes: 7, pacing: 7, emotionalPayoff: 7, dialogue: 7, originality: 7, weakestScenes: [], specificCritique: 'Synthetic independent critic fixture; not a real judgement.' });
function pipeline(overrides = {}) {
  return createPipelineContext({ countContentWords, generateGeminiStory: async ({ runtimeContext }) => fixture(runtimeContext.storyInputs.language, { nativeCjk: ['ja', 'zh-CN'].includes(runtimeContext.storyInputs.language) }), applyPostProcessing: async ({ story }) => ({ story }), scoreFinalStoryQuality: () => ({ score: 8, passed: true, reasons: [] }), scoreLocalizedStoryQuality: () => ({ score: 8, passed: true, reasons: [] }), criticStory: async () => goodCritic, ...overrides });
}
async function validator(t) {
  const route = source.slice(source.indexOf('  app.post(\n    "/generate",'));
  const chains = route.match(/\n    (\[\n[\s\S]*?\n    \]),\n    async \(req, res\)/)?.[1];
  assert.ok(chains);
  const actual = vm.runInNewContext(chains, { body, isSupportedStoryLocale: isContentLanguage, isContentLanguage, createEverlastingValidators: everlasting.createEverlastingValidators });
  const app = express(); app.post('/generate', express.json({ limit: '10kb' }), actual, (req, res) => {
    const errors = validationResult(req); const nested = everlasting.validateEverlastingApiInput(req.body);
    res.status(errors.isEmpty() && nested.ok ? 200 : 400).json({ errors: errors.array(), nested });
  });
  const listener = app.listen(0, '127.0.0.1'); await new Promise(resolve => listener.once('listening', resolve));
  t.after(() => new Promise(resolve => listener.close(resolve)));
  return async payload => { const res = await fetch(`http://127.0.0.1:${listener.address().port}/generate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }); return { status: res.status, data: await res.json() }; };
}

test('all five modes × twelve locales: actual HTTP shape chains -> durable request -> private-worker function -> persistence -> done metadata', async t => {
  const send = await validator(t); const rows = [];
  for (const language of STORY_LANGUAGES) for (const mode of MODES) {
    const jobId = crypto.randomUUID(); const payload = { ...mode, name: 'Dimitrie', age: '7', interests: 'magic', language, dialect: language, childId: 'local-child', idempotencyKey: jobId }; delete payload.name;
    payload.name = 'Dimitrie';
    const http = await send(payload); assert.equal(http.status, 200, JSON.stringify(http));
    const h = pipeline(); const r = runtime({ runStoryPipeline: h.run }); const db = firestore();
    const normalizedMode = r.context.normalizeGenerateMode(mode.mode);
    const ctx = { mode: normalizedMode, rawMode: mode.mode, length: mode.length, cleanName: payload.name, payload: { storyInputs: payload, pipeline: { mode: normalizedMode, rawMode: mode.mode, length: mode.length } } };
    await r.context.createJob({ uid: 'local-user', db, consumed: 'starterCredits', jobId, idempotencyKey: jobId, ctx });
    assert.equal(await r.context.processFirestoreJob(jobId, db), true, JSON.stringify({ language, mode, logs: r.logs }));
    const done = db.records.get(`jobs/${jobId}`);
    assert.equal(done.status, 'done'); assert.equal(done.language, language); assert.equal(done.qualityScore, 8); assert.equal(done.criticScores.weakestScore, 7);
    assert.equal(done.payload.storyInputs.mode, mode.mode); assert.equal(done.payload.pipeline.rawMode, mode.mode);
    assert.ok(db.records.get('users/local-user/children/local-child').recentThemes.length);
    if (mode.everlastingStory) assert.equal(done.everlastingThread.chapterCount, 1);
    const task = createStoryTaskPayload({ jobId, uid: 'local-user', idempotencyKey: jobId });
    assert.equal(task.jobId, jobId); assert.equal(taskNameFor({ projectId: 'offline', idempotencyKey: jobId }), taskNameFor({ projectId: 'offline', idempotencyKey: jobId }));
    rows.push({ mode: mode.name, language, httpStatus: http.status, normalizedMode, durableStatus: done.status, qualityScore: done.qualityScore, criticMinimum: done.criticScores.weakestScore, mocks: ['model prose', 'quality scores', 'independent critic', 'post-processing', 'Firestore', 'timer', 'shared keywords'] });
  }
  assert.equal(rows.length, 60);
  record('five-mode twelve-locale local contract matrix', 'PASS', '60 valid payloads preserve raw mode and language through actual createJob/processFirestoreJob/persistStoryMemory/resolveJob functions. Shape-only HTTP route; auth, credit handler, actual enqueue and semantic quality are not included.', { rows });
});

test('quality score eight and independent critic seven are inclusive, subthreshold scores and safety fail closed for every mode', async () => {
  for (const mode of MODES) {
    const inputs = { ...mode, name: 'Dimitrie', age: 7, language: 'en-GB' }; const options = { length: mode.length, rawMode: mode.mode };
    assert.equal((await pipeline().run(inputs, options)).criticScores.weakestScore, 7);
    let judged = 0;
    await assert.rejects(pipeline({ scoreFinalStoryQuality: () => ({ score: 7, passed: false, reasons: ['synthetic fail'] }), criticStory: async () => { judged++; return goodCritic; } }).run(inputs, options), { code: 'QUALITY_GATE_FAILED' }); assert.equal(judged, 0);
    await assert.rejects(pipeline({ criticStory: async () => normalizeCritic({ ...goodCritic, dialogue: 6 }) }).run(inputs, options), { code: 'QUALITY_GATE_FAILED' });
    await assert.rejects(pipeline({ applyPostProcessing: async () => ({ story: 'fuck '.repeat(850) }) }).run(inputs, options), { code: 'QUALITY_GATE_FAILED' });
  }
  record('five-mode quality and critic boundary enforcement', 'PASS', 'Actual orchestration accepts 8/7 and rejects 7 or a critic dimension 6, and final unsafe transformation. Scores and critic are synthetic; no assessment of real generated story quality.');
});

test('CJK native segmentation passes normalizer and actual worker total and scene length gates', async () => {
  const rows = [];
  for (const language of ['ja', 'zh-CN']) {
    const candidate = fixture(language, { nativeCjk: true });
    candidate.sections = candidate.sections.map(section => section.replace('「', '«').replace('」', '»'));
    const story = candidate.sections.join('\n\n'); const units = countContentWords(story, language);
    assert.ok(units >= 750 && units <= 1050);
    const localized = scoreLocalizedStoryQuality(story, { language, name: 'Dimitrie' }); assert.equal(localized.passed, true, JSON.stringify(localized));
    assert.equal(normalizeStoryResult(candidate, { language, name: 'Dimitrie' }).sections.length, 5);
    const h = pipeline({ generateGeminiStory: async () => candidate });
    assert.equal((await h.run({ name: 'Dimitrie', language }, { length: 'long' })).language, language);
    rows.push({ language, calibratedUnits: units, whitespaceWords: h.context.countWords(story), localizedScore: localized.score, localLocalizedPassed: localized.passed, actualNormalizerOutcome: 'accepted', actualWorkerOutcome: 'accepted' });
  }
  record('native Japanese and Mandarin length calibration', 'PASS', 'Language-aware total and scene gates accept native calibrated fixtures; synthetic prose/scoring does not establish semantic quality.', { rows });
});

test('localized score is normalized to ten and native paired Japanese quotes pass dialogue', () => {
  const rows = [];
  for (const language of STORY_LANGUAGES.filter(l => !l.startsWith('en'))) {
    const candidate = fixture(language, { nativeCjk: ['ja', 'zh-CN'].includes(language) });
    const original = candidate.sections.join('\n\n');
    const text = original.replaceAll('「', '«').replaceAll('」', '»');
    const quality = scoreLocalizedStoryQuality(text, { language, name: 'Dimitrie' });
    assert.equal(quality.passed, true, `${language}: ${JSON.stringify(quality)}`);
    assert.ok(quality.score >= 8 && quality.score <= 10);
    if (language === 'ja') assert.equal(scoreLocalizedStoryQuality(original, { language, name: 'Dimitrie' }).reasons.includes('include natural spoken character dialogue'), false);
    rows.push({ language, units: countContentWords(text, language), score: quality.score, passed: quality.passed });
  }
  record('localized ten-point score range', 'PASS', 'Localized score is bounded and normalized to ten; native fluency is not evaluated.', { rows });
  record('native Japanese paired-quote dialogue', 'PASS', 'Native paired Japanese dialogue is accepted.');
});

test('localized child and participating family identity are mandatory', () => {
  const candidate = fixture('es');
  const story = candidate.sections.join('\n\n').replaceAll('Dimitrie', 'Sofia');
  const score = scoreLocalizedStoryQuality(story, { language: 'es', name: 'Dimitrie', familyMagic: { enabled: true, familyMembers: [{ name: 'Mum' }] } });
  assert.equal(score.passed, false);
  assert.ok(score.reasons.includes("preserve the selected child's name")); assert.ok(score.reasons.some(reason => reason.includes('preserve the participating family members')));
  record('localized child and Family Magic identity retention', 'PASS', 'Missing authorized identity fails eligibility independent of score.', { score });
});

test('actual output summary normalization enforces sixty locale-aware words', () => {
  const result = normalizeStoryResult({ ...fixture(), continuitySummary: 'go '.repeat(100) + '.' }, { language: 'en-GB', name: 'Dimitrie' });
  const words = result.continuitySummary.trim().split(/\s+/u).length;
  assert.ok(words <= 60);
  record('continuity summary sixty-word cap', 'PASS', 'Normalized summary stays within sixty-word output contract.', { words, characters: result.continuitySummary.length });
});

test('task deadline survives installed Cloud Tasks protobuf roundtrip', async () => {
  let task;
  const enqueuer = createStoryTaskEnqueuer({ enabled: () => true,
    queueConfig: { environment: 'production', queueId: 'story-generation-production', location: 'europe-west2', deadLetterQueueId: 'story-generation-production-dlq' },
    client: { queuePath: () => 'projects/offline-project/locations/europe-west2/queues/story-generation-production',
      createTask: async request => { task = request.task; return [{ name: task.name }]; } } });
  await enqueuer.enqueue({ projectId: 'offline-project', workerUrl: 'https://worker.example.test',
    serviceAccountEmail: 'offline@offline-project.iam.gserviceaccount.com', jobId: crypto.randomUUID(), uid: 'synthetic-owner', idempotencyKey: 'synthetic-request-00001' });
  const Type = protos.google.cloud.tasks.v2.Task;
  const encoded = Type.toObject(Type.decode(Type.encode(Type.fromObject(task)).finish()));
  assert.equal(task.dispatchDeadline.seconds, 180); assert.equal(Number(encoded.dispatchDeadline.seconds), 180); assert.equal(encoded.httpRequest.dispatchDeadline, undefined);
  record('Cloud Tasks 180-second dispatch deadline wire contract', 'PASS', 'Actual injected enqueue request survives SDK encode/decode; zero real task requests.', { task, encoded });
});

test('actual consumption and refund transactions are idempotent across concurrent local duplicate calls', async () => {
  const r = runtime(); const db = firestore({ 'users/u': { starterCredits: 2 }, 'billingLedger/u': { starterCredits: 2 } }, { retry: true });
  const key = 'offline-request-0001'; const opts = { idempotencyKey: key, jobId: crypto.randomUUID(), requestFingerprint: 'fixed' };
  const results = await Promise.all(Array.from({ length: 20 }, () => r.context.consumeStory('u', {}, db, opts)));
  assert.equal(results.filter(v => !v.reused).length, 1); assert.equal(db.records.get('users/u').starterCredits, 1);
  await assert.rejects(r.context.consumeStory('u', {}, db, { ...opts, requestFingerprint: 'different' }), /IDEMPOTENCY_KEY_REQUEST_MISMATCH/);
  await assert.rejects(r.context.consumeStory('other-user', {}, db, opts), /IDEMPOTENCY_KEY_OWNER_MISMATCH/);
  await Promise.all(Array.from({ length: 20 }, () => r.context.refundStory('u', 'starterCredits', db, opts.jobId)));
  assert.equal(db.records.get('users/u').starterCredits, 2); assert.ok(db.records.get(`creditRefunds/${opts.jobId}`));
  record('local credit duplicate safety', 'PASS', 'Actual consumeStory/refundStory executed with 20 concurrent requests, serialized in-memory transactions with forced callback replay. One debit and one refund; owner/fingerprint mismatch rejects. Not a live/emulator concurrency proof.');
});

test('quality, safety and timeout failures refund once without resolving a story', async () => {
  for (const code of ['QUALITY_GATE_FAILED', 'CHILD_SAFETY_FAILED', 'SERVER_TIMEOUT']) {
    const jobId = crypto.randomUUID(); const db = firestore({ 'users/u': { starterCredits: 1 }, [`jobs/${jobId}`]: { uid: 'u', consumed: 'starterCredits', status: 'pending', payload: { storyInputs: { name: 'Dimitrie' }, pipeline: {} } } });
    const r = runtime({ runStoryPipeline: async () => { throw Object.assign(Error(code), { code }); } });
    assert.equal(await r.context.processFirestoreJob(jobId, db), false); assert.equal(db.records.get(`jobs/${jobId}`).status, 'failed'); assert.equal(db.records.get('users/u').starterCredits, 2);
    await r.context.processFirestoreJob(jobId, db); assert.equal(db.records.get('users/u').starterCredits, 2); assert.equal(db.records.get(`jobs/${jobId}`).story, undefined);
  }
  record('local worker failure refund', 'PASS', 'Actual worker/refund/failJob functions handle synthetic quality, safety and timeout errors; duplicate retry of failed terminal jobs does not regenerate/refund twice.');
});

test('budget rejection refunds once, preserves a fixed private failure code and emits correlated safe fields', async () => {
  for (const code of ['STORY_BUDGET_INFEASIBLE', 'STORY_MONTHLY_COST_LIMIT', 'STORY_USAGE_ENVELOPE_EXCEEDED', 'STORY_COST_BLOCKED', 'PRIVATE_CHILD_TEXT']) {
    const jobId = crypto.randomUUID(); const logs = [];
    const db = firestore({ 'users/u': { starterCredits: 1 }, [`jobs/${jobId}`]: { uid: 'u', consumed: 'starterCredits', status: 'pending', payload: { storyInputs: { name: 'PRIVATE_CHILD_TEXT' }, pipeline: {} } } });
    const r = runtime({ hasFirebaseAdminConfigured: () => true, getFirestoreDb: () => db,
      logEvent: (message, fields) => logs.push({ message, fields }), runStoryPipeline: async () => { throw Object.assign(Error('PRIVATE_PROVIDER_MESSAGE'), { code }); } });
    assert.equal(await r.context.processFirestoreJob(jobId, db), false);
    const job = db.records.get(`jobs/${jobId}`);
    assert.equal(job.status, 'failed'); assert.equal(job.error, 'story_failed');
    assert.equal(job.failureCode, code === 'PRIVATE_CHILD_TEXT' ? undefined : code);
    assert.equal(db.records.get('users/u').starterCredits, 2);
    const failure = logs.find(row => row.message === '[JOBS] generation failed');
    assert.equal(failure.fields.jobId, jobId);
    assert.equal(failure.fields.errorCode, code);
    assert.doesNotMatch(failure.message, /PRIVATE_/);
    await r.context.processFirestoreJob(jobId, db);
    assert.equal(db.records.get('users/u').starterCredits, 2);
    const client = await r.context.loadJob(jobId, 'u');
    assert.equal(client.error, 'story_failed');
    // Only fixed server-selected diagnostics are exposed; provider/private
    // text remains absent from the authenticated polling response.
    assert.equal(client.failureCode, code === 'PRIVATE_CHILD_TEXT' ? null : code);
  }
});

test('refundPending never generates and transient/leased claims request redelivery', async () => {
  const jobId = crypto.randomUUID(); const db = firestore({ 'users/u': { starterCredits: 0 }, [`jobs/${jobId}`]: { status: 'refundPending', uid: 'u', consumed: 'starterCredits', payload: { storyInputs: {}, pipeline: {} } } });
  let generated = 0; const r = runtime({ runStoryPipeline: async () => { generated++; return { ...fixture(), story: 'SYNTHETIC' }; } });
  assert.equal(await r.context.processFirestoreJob(jobId, db), true); assert.equal(generated, 0); assert.equal(db.records.get(`jobs/${jobId}`).status, 'failed');
  const broken = { collection: () => ({ doc: () => ({}) }), runTransaction: async () => { throw Error('SYNTHETIC_TRANSIENT_CLAIM_FAILURE'); } };
  assert.equal(await r.context.processFirestoreJob(crypto.randomUUID(), broken), false);
  db.records.set(`jobs/${jobId}`, { status: 'running', uid: 'u', leaseUntil: Date.now() + 10000, workerId: 'another' });
  assert.equal(await r.context.processFirestoreJob(jobId, db), false);
  record('refundPending and transient claim', 'PASS', 'Refund-only recovery never calls provider; transient and active-lease claims return retryable false.');
});

test('durable finalization failure returns retryable false and replays accepted draft without regeneration', async () => {
  const jobId = crypto.randomUUID(); const db = firestore({ 'users/u': { starterCredits: 0 }, [`jobs/${jobId}`]: { uid: 'u', status: 'pending', consumed: 'starterCredits', payload: { storyInputs: {}, pipeline: {} } } });
  let generated = 0;
  const r = runtime({ runStoryPipeline: async () => { generated++; return { ...fixture(), story: 'SYNTHETIC' }; } });
  const resolve = r.context.resolveJob;
  r.context.resolveJob = async () => { throw Error('SYNTHETIC_FINAL_SAVE_FAILURE'); };
  assert.equal(await r.context.processFirestoreJob(jobId, db), false);
  assert.equal(db.records.get(`jobs/${jobId}`).status, 'running'); assert.ok(db.records.get(`jobs/${jobId}`).acceptedResult);
  assert.equal(db.records.get(`creditRefunds/${jobId}`), undefined); assert.equal(r.logs.some(log => log.includes('[JOBS] done')), false);
  db.records.get(`jobs/${jobId}`).leaseUntil = 0; r.context.resolveJob = resolve;
  assert.equal(await r.context.processFirestoreJob(jobId, db), true); assert.equal(generated, 1);
  assert.equal(db.records.get(`jobs/${jobId}`).status, 'done');
  record('durable story-save replay', 'PASS', 'Failed finalization is not acknowledged; accepted draft is durable and replayed without generation/refund.');
});

test('authoritative memory failure closes and arbitrary forward night gaps reject', async () => {
  const r = runtime();
  const brokenRef = () => ({ collection: brokenRef, doc: brokenRef, get: async () => { throw Error('SYNTHETIC_MEMORY_READ_FAILURE'); } });
  await assert.rejects(r.context.getChildStoryMemory('u', { collection: brokenRef }, 'child'), /STORY_MEMORY_UNAVAILABLE/);
  const path = 'users/u/children/child/everlastingThread/current';
  const db = firestore({ [path]: { childId: 'child', chapterCount: 1, coreCanon: { coreDream: 'original dream' }, heroState: { chapterNumber: 1 } } });
  await assert.rejects(r.context.persistStoryMemory(db, 'u', { childId: 'child', name: 'Dimitrie', age: '7', everlastingStory: true, chapterNumber: 35, coreDream: 'replacement dream' }, { ...fixture(), jobId: crypto.randomUUID(), qualityScore: 8, criticScores: goodCritic }), /EVERLASTING_CHAPTER_CONFLICT/);
  assert.equal(db.records.get(path).chapterCount, 1);
  record('authoritative continuity and exact next night', 'PASS', 'Read failure rejects; gap does not mutate thread.');
});

test('admission finish/close releases once and held generation owns slot until work completion', () => {
  const make = () => { const res = new EventEmitter(); res.status = n => { res.code = n; return res; }; res.json = () => res; const req = {}; let next = false; queueGuard(req, res, () => { next = true; }); return { req, res, next }; };
  const a = make(), b = make(), c = make(); assert.equal(getActiveRequests(), 3); assert.equal(make().next, false);
  a.res.emit('finish'); a.res.emit('close'); assert.equal(getActiveRequests(), 2);
  const release = b.req.holdQueueSlot(); b.res.emit('finish'); b.res.emit('close'); assert.equal(getActiveRequests(), 2);
  release(); release(); c.res.emit('close'); assert.equal(getActiveRequests(), 0);
  const releases = Array.from({ length: 3 }, () => acquireGenerationSlot()); assert.equal(acquireGenerationSlot(), null);
  releases.forEach(r => { r(); r(); }); assert.equal(getActiveGenerations(), 0);
});

test('worker generation deadline reserves twenty seconds and a depleted budget makes no provider call', async () => {
  let calls = 0; const h = pipeline({ generateGeminiStory: async () => { calls++; return fixture(); } });
  await assert.rejects(h.run({ name: 'Dimitrie', language: 'en-GB' }, { length: 'long', deadlineAt: Date.now() + 1000 }), /SERVER_TIMEOUT/);
  assert.equal(calls, 0); assert.equal(RUNTIME_LIMITS.maxGenerationSeconds, 180); assert.equal(RUNTIME_LIMITS.finalizationReserveSeconds, 20);
  assert.ok(source.indexOf('await processFirestoreJob(jobId, db, { deadlineAt: requestDeadline })') < source.indexOf('if (!res.headersSent) return res.json({ jobId });'));
});

test('worker auth and model defaults remain source-only contracts, never live proof', () => {
  assert.match(source, /await verifyInternalOidcRequest\(req/);
  assert.match(source, /internalOidcVerifier\.verifyIdToken/);
  assert.match(source, /assertVerifiedInternalClaims\(ticket\.getPayload\(\), requirements\)/);
  assert.match(source, /error\.status === 503 \? 503 : 401/);
  const ai = fs.readFileSync(new URL('../../services/ai-service.js', import.meta.url), 'utf8');
  const critic = fs.readFileSync(new URL('../../services/story-quality-passes.js', import.meta.url), 'utf8');
  assert.doesNotMatch(ai, /gemini-2\.5-flash/); assert.doesNotMatch(critic, /gemini-2\.5-flash/);
  record('model fallback invariant', 'PASS', 'Source rejects downgrade to 2.5; live model availability remains unexecuted.');
  record('private-worker OIDC and unauthenticated HTTP contract', 'BLOCKED', 'Source verifies audience, issuer, verified service-account email; missing credentials return application 401 (required outer unauthenticated IAM expectation is 403). Live Cloud Run IAM/OIDC behavior not called.');
  record('full live CloudTasks -> private OIDC worker -> Vertex -> Firestore -> UI story proof', 'BLOCKED', 'Explicit £0 lock until after 25 January 2027 prohibits paid AI, enqueue, cloud writes/load/mutations. Local contract tests do not establish live full-chain operation or generated semantic quality.');
});

test('actual workers retain three generation slots after response close until asynchronous work ends', async () => {
  let unblock; const gate = new Promise(resolve => { unblock = resolve; }); let started = 0;
  const r = runtime({ runStoryPipeline: async () => { started++; await gate; return { ...fixture(), story: 'SYNTHETIC' }; } });
  const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
  const initial = Object.fromEntries(ids.map(id => [`jobs/${id}`, { uid: 'u', status: 'pending', consumed: null, payload: { storyInputs: {}, pipeline: {} } }]));
  const db = firestore(initial); const workers = ids.slice(0, 3).map(id => r.context.processFirestoreJob(id, db));
  while (started < 3) await new Promise(resolve => setImmediate(resolve));
  assert.equal(getActiveGenerations(), 3); assert.equal(await r.context.processFirestoreJob(ids[3], db), false);
  unblock(); assert.deepEqual(await Promise.all(workers), [true, true, true]); assert.equal(getActiveGenerations(), 0);
  assert.equal(await r.context.processFirestoreJob(ids[3], db), true);
});

test('finalization refuses lost lease, changed environment and account tombstone without overwriting status', async () => {
  const r = runtime(); const jobId = crypto.randomUUID(); const path = `jobs/${jobId}`;
  for (const job of [
    { status: 'refundPending', workerId: 'offline-worker', leaseUntil: Date.now() + 60000 },
    { status: 'running', workerId: 'new-worker', leaseUntil: Date.now() + 60000 },
    { status: 'running', workerId: 'offline-worker', leaseUntil: 1 },
    { status: 'running', workerId: 'offline-worker', leaseUntil: Date.now() + 60000, environment: 'staging' },
  ]) {
    const db = firestore({ [path]: { uid: 'u', ...job } });
    await assert.rejects(r.context.resolveJob(jobId, 'must not save', 'title', db, { expectedWorkerId: 'offline-worker' }), /JOB_LEASE_LOST|ENVIRONMENT_MISMATCH/);
    assert.equal(db.records.get(path).story, undefined);
  }
  const db = firestore({ [path]: { uid: 'u', status: 'running', workerId: 'offline-worker', leaseUntil: Date.now() + 60000 }, 'accountDeletions/u': { status: 'completed' } });
  await assert.rejects(r.context.resolveJob(jobId, 'private', 'title', db, { expectedWorkerId: 'offline-worker' }), /ACCOUNT_DELETING/);
  await assert.rejects(r.context.persistStoryMemory(db, 'u', { childId: 'child' }, {}), /ACCOUNT_DELETING/);
  assert.equal(db.records.get('users/u/children/child'), undefined);
});
