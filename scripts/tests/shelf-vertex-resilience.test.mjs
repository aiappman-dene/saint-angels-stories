import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createRequire } from 'node:module';
import { GoogleGenAI, ApiError } from '@google/genai';
import {
  parseRetryAfter, isRetryableProviderError, createRetryAwareFetch,
  createProviderLimiter, withProviderRetry, generateContentWithRetry, providerDeadline,
} from '../../services/provider-retry.js';
import { createVertexClient } from '../../services/genai-client.js';
import { generateStory, GEMINI_MODEL } from '../../services/ai-service.js';
import { criticStory, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
import { translateStoryContent } from '../../services/story-translation.js';

// GenAI has its own nested google-auth-library version, not the root copy.
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
function denyAuth(t) {
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw new Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw new Error('ADC_DISCOVERY_FORBIDDEN'); });
}
test.beforeEach(denyAuth);
// Every SDK call is intercepted before auth/fetch except the explicit SDK wire
// test, where BOTH auth and fetch are mocked. No live credentials or services.
const timeout = { code: 'SERVER_TIMEOUT' };
const transient = status => new ApiError({ status, message: JSON.stringify({ error: { code: status, status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE' } }) });
const fixture = () => ({
  title: 'Dimitrie and the Brass Compass',
  storyBible: { protagonistWant: 'Restore the compass', protagonistNeed: 'Test patiently', actTwoFlaw: 'Rushing misaligns the needle', worldRule: 'Only careful measurements restore directions', immutableTraits: ['kind magician', 'brass wand'] },
  beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'uncertainty to curiosity', obstacleOrReversal: 'the needle sticks', sensoryDetail: 'brass clicks' })),
  sections: Array.from({ length: 5 }, (_, scene) => `Dimitrie tested the compass and chose a better route because the needle was stuck. ${Array.from({ length: 156 }, (_, i) => `detail-${scene}-${i}`).join(' ')}. The ship settled as he returned home to sleep.`),
  continuitySummary: 'Dimitrie restored the compass through patient magic.', doorwayDiscovery: 'A paper doorway opens beside the wheel.',
  heroState: { chapterNumber: 1, powers: ['careful magic'], inventory: ['brass wand'] },
  usedSeed: { seedId: 'fixed-seed', category: 'magic', setting: 'Compass Quay', sidekick: 'none', hook: 'restore directions', mechanic: 'careful magic', problem: 'stuck compass', sensoryDetail: 'brass clicks', resolution: 'patient testing', plotFingerprint: 'fixed-fingerprint' },
});
const inputs = { name: 'Dimitrie', age: 7, language: 'en-GB', everlastingStory: true, coreDream: 'being a magician', chapterNumber: 1 };
const proto = Object.getPrototypeOf(new GoogleGenAI({ apiKey: 'offline-only-never-sent' }).models);
function assertStoryStage(request, stage) {
  const isWriter = stage === 'writer';
  assert.equal(request.model, isWriter ? GEMINI_MODEL : STORY_HELPER_MODEL);
  assert.equal(request.model, isWriter ? 'gemini-3.5-flash' : 'gemini-3.5-flash-lite');
  assert.deepEqual(request.config.thinkingConfig, { thinkingLevel: isWriter ? 'LOW' : 'MINIMAL' });
  assert.equal(request.config.temperature, undefined);
  assert.equal(request.config.maxOutputTokens, stage === 'critic' ? 900 : 4096);
}
function mockModel(t, implementation) {
  t.mock.method(proto, 'generateContentInternal', implementation);
  t.mock.method(proto, 'generateContentWithContinuation', () => { throw new Error('Unbounded SDK continuation must be disabled'); });
}
function project(t, name = 'demo-shelf-vertex-offline') {
  const old = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = name;
  t.after(() => old === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = old);
}
function fakeClock(start = 100000) {
  let time = start; const sleeps = [];
  return { now: () => time, advance: ms => { time += ms; }, sleeps,
    sleep: async (ms, signal) => { assert.equal(signal.aborted, false); sleeps.push(ms); time += ms; } };
}
const noNetwork = t => t.mock.method(globalThis, 'fetch', () => { throw new Error('NETWORK_FORBIDDEN'); });

test('Retry-After supports seconds, fractions, HTTP dates, zero, past dates, and rejects malformed values', () => {
  const now = Date.parse('2026-12-29T03:00:00Z');
  assert.equal(parseRetryAfter('7', now), 7000);
  assert.equal(parseRetryAfter(3, now), 3000);
  assert.equal(parseRetryAfter('0.125', now), 125);
  assert.equal(parseRetryAfter('Tue, 29 Dec 2026 03:00:09 GMT', now), 9000);
  assert.equal(parseRetryAfter('Tue, 29 Dec 2026 02:59:59 GMT', now), 0);
  assert.equal(parseRetryAfter(['2'], now), 2000);
  assert.equal(parseRetryAfter('0', now), 0);
  for (const value of ['', '-1', '+3', 'Infinity', 'NaN', {}, null, undefined, 'not a date', '1e3']) assert.equal(parseRetryAfter(value, now), undefined);
});

test('HTTP, numeric/string gRPC, nested SDK JSON, google-gax and cause status shapes classify transient errors', () => {
  const errors = [
    ...[429, 500, 502, 503, 504, '429', '503'].map(status => ({ status })),
    ...[4, 8, 13, 14, '4', '8', '13', '14', 'RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'INTERNAL', 'DEADLINE_EXCEEDED'].map(code => ({ code })),
    ...['RESOURCE_EXHAUSTED', 'UNAVAILABLE', 'INTERNAL', 'DEADLINE_EXCEEDED'].map(status => ({ status })),
    transient(429), { response: { status: 503 } }, { cause: { error: { code: '8' } } },
    { response: { data: { error: { status: 'RESOURCE_EXHAUSTED' } } } },
    new Error('8 RESOURCE_EXHAUSTED: quota exceeded'), new Error('UNAVAILABLE: service temporarily down'),
    new ApiError({ status: 503, message: '{"error":{"code":503,"status":"UNAVAILABLE"}}' }),
  ];
  for (const error of errors) assert.equal(isRetryableProviderError(error), true, JSON.stringify(error));
});

test('auth, safety, invalid payload, cancellation, unimplemented and unknown transport errors never retry', async () => {
  const errors = [
    ...[400, 401, 403, 404, 408, 409, 422, 501, 505, '400', '401'].map(status => ({ status })),
    ...[1, 2, 3, 5, 6, 7, 9, 10, 11, 12, 15, 16, '3', '7', '16'].map(code => ({ code })),
    ...['INVALID_ARGUMENT', 'PERMISSION_DENIED', 'UNAUTHENTICATED', 'SAFETY', 'PROHIBITED_CONTENT', 'MODEL_JSON_INVALID', 'STORY_PLAN_INVALID', 'STORY_OUTPUT_INVALID', 'CRITIC_JSON_INVALID'].map(code => ({ code })),
    Object.assign(new Error('cancelled'), { name: 'AbortError' }), new TypeError('fetch failed'),
    new Error('plain error mentioning 429 must not trigger retry'),
    { status: 503, error: { status: 'PERMISSION_DENIED' } },
    { status: 429, promptFeedback: { blockReason: 'SAFETY' } },
    { status: 500, error: { code: 400, status: 'INVALID_ARGUMENT' } },
  ];
  for (const error of errors) {
    assert.equal(isRetryableProviderError(error), false, JSON.stringify(error));
    let calls = 0; const clock = fakeClock();
    await assert.rejects(withProviderRetry(async () => { calls++; throw error; }, { ...clock, deadlineAt: clock.now() + 60000 }), caught => caught === error);
    assert.equal(calls, 1); assert.deepEqual(clock.sleeps, []);
  }
});

test('bounded jittered exponential retry honors HTTP Retry-After seconds and date as a minimum', async () => {
  for (const header of ['3', new Date(103000).toUTCString()]) {
    const clock = fakeClock(); const errors = [Object.assign(transient(429), { response: { headers: { 'Retry-After': header } } }), transient(503)];
    let attempts = 0;
    const value = await withProviderRetry(async () => { if (attempts++ < 2) throw errors[attempts - 1]; return 'recovered'; }, {
      ...clock, deadlineAt: 160000, random: () => 0, initialDelayMs: 400,
    });
    assert.equal(value, 'recovered'); assert.equal(attempts, 3);
    assert.deepEqual(clock.sleeps, [3000, 400]);
  }
  const clock = fakeClock(); let calls = 0;
  await assert.rejects(withProviderRetry(async () => { calls++; throw transient(503); }, { ...clock, deadlineAt: 160000, random: () => 1, maxAttempts: 100 }), { status: 503 });
  assert.equal(calls, 3); assert.deepEqual(clock.sleeps, [250, 500]);
});

test('gRPC RetryInfo duration and metadata Retry-After survive supported SDK error shapes', async () => {
  for (const shape of [
    { code: 8, metadata: { get: key => key === 'retry-after' ? ['2'] : [] } },
    { code: 'RESOURCE_EXHAUSTED', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2s' }] },
    new ApiError({ status: 429, message: JSON.stringify({ error: { details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: { seconds: '1', nanos: 500000000 } }] } }) }),
  ]) {
    const clock = fakeClock(); let calls = 0;
    await withProviderRetry(async () => { if (++calls === 1) throw shape; return true; }, { ...clock, deadlineAt: 160000, random: () => 0 });
    assert.equal(calls, 2); assert.equal(clock.sleeps[0], shape instanceof ApiError ? 1500 : 2000);
  }
});

test('full generation deadline reserves 20 seconds and earlier provider cutoff is never extended', async () => {
  assert.equal(providerDeadline({ deadlineAt: 190000 }, 100000), 170000);
  assert.equal(providerDeadline({ deadlineAt: 190000, providerDeadlineAt: 150000 }, 100000), 150000);
  assert.equal(providerDeadline({}, 100000), 260000);
  assert.throws(() => providerDeadline({ deadlineAt: NaN }), TypeError);
  assert.throws(() => providerDeadline({ providerDeadlineAt: '190000' }), TypeError);
  let calls = 0; const clock = fakeClock();
  await assert.rejects(withProviderRetry(async () => { calls++; }, { ...clock, deadlineAt: clock.now() + 20000 }), timeout);
  assert.equal(calls, 0); assert.deepEqual(clock.sleeps, []);
});

test('Retry-After beyond remaining budget or delay at deadline fails immediately without any sleep or new model call', async () => {
  for (const header of ['10', 'Tue, 29 Dec 2026 03:00:10 GMT']) {
    const clock = fakeClock(Date.parse('2026-12-29T03:00:00Z')); let calls = 0;
    const error = Object.assign(transient(429), { headers: new Headers({ 'Retry-After': header }) });
    await assert.rejects(withProviderRetry(async () => { calls++; throw error; }, { ...clock, deadlineAt: clock.now() + 21000 }), timeout);
    assert.equal(calls, 1); assert.deepEqual(clock.sleeps, []);
  }
  const clock = fakeClock(); let calls = 0;
  await assert.rejects(withProviderRetry(async () => { calls++; clock.advance(1000); throw transient(503); }, { ...clock, deadlineAt: clock.now() + 21000 }), timeout);
  assert.equal(calls, 1); assert.deepEqual(clock.sleeps, []);
});

test('clock advancing during backoff cannot dispatch an attempt after cutoff', async () => {
  const clock = fakeClock(); let calls = 0;
  await assert.rejects(withProviderRetry(async () => { calls++; throw transient(503); }, {
    ...clock, deadlineAt: 121000, sleep: async () => clock.advance(1500),
  }), timeout);
  assert.equal(calls, 1);
});

test('unsafe retry knobs fail closed before dispatch and preserve tighter per-request SDK timeout', async () => {
  let calls = 0;
  for (const options of [{ maxAttempts: NaN }, { maxAttempts: Infinity }, { initialDelayMs: -1 }, { maxDelayMs: 0 }]) {
    await assert.rejects(withProviderRetry(async () => { calls++; }, options), TypeError);
  }
  assert.equal(calls, 0);
  await generateContentWithRetry({ models: { generateContent: async request => {
    calls++; assert.equal(request.config.httpOptions.timeout, 1000); return { text: '{}' };
  } } }, { model: GEMINI_MODEL, config: { httpOptions: { timeout: 1000 } } });
  assert.equal(calls, 1);
});

test('pre-cancelled requests make no provider call and no backoff', async () => {
  const controller = new AbortController(); const reason = new Error('user cancelled'); controller.abort(reason);
  let calls = 0;
  await assert.rejects(withProviderRetry(() => { calls++; }, { signal: controller.signal }), error => error === reason);
  assert.equal(calls, 0);
});

test('cancellation during real backoff cancels timer promptly with no replacement call', async () => {
  const controller = new AbortController(); let calls = 0;
  const operation = withProviderRetry(async () => { calls++; throw transient(503); }, { signal: controller.signal, initialDelayMs: 4000 });
  await delay(10); controller.abort();
  await assert.rejects(operation, { name: 'AbortError' });
  await delay(10); assert.equal(calls, 1);
});

test('cancellation of uncooperative call retains slot until settlement, preventing duplicate unconstrained calls', async () => {
  const limiter = createProviderLimiter({ maxConcurrent: 1, maxPending: 2 });
  const controller = new AbortController(); let settle; let calls = 0; let capturedSignal;
  const first = withProviderRetry(signal => { calls++; capturedSignal = signal; return new Promise(resolve => { settle = resolve; }); }, { signal: controller.signal, limiter });
  await delay(0); controller.abort(); await assert.rejects(first, { name: 'AbortError' });
  assert.equal(capturedSignal.aborted, true);
  assert.equal(limiter.snapshot().active, 1);
  const next = withProviderRetry(async () => { calls++; return 'second'; }, { limiter });
  await delay(0); assert.equal(calls, 1); assert.equal(limiter.snapshot().pending, 1);
  settle('too late'); assert.equal(await next, 'second');
  assert.equal(calls, 2); assert.deepEqual(limiter.snapshot(), { active: 0, pending: 0, maxConcurrent: 1, maxPending: 2 });
});

test('absolute provider deadline aborts a running transport and rejects even if SDK ignores cancellation', async () => {
  let signal; let settle;
  const limiter = createProviderLimiter({ maxConcurrent: 1 });
  const operation = withProviderRetry(current => { signal = current; return new Promise(resolve => { settle = resolve; }); }, {
    deadlineAt: Date.now() + 20040, limiter,
  });
  await assert.rejects(operation, timeout); assert.equal(signal.aborted, true);
  assert.equal(limiter.snapshot().active, 1);
  settle('late response'); await delay(0); assert.equal(limiter.snapshot().active, 0);
});

test('queue is bounded; cancelled and expired waiters never invoke provider and release capacity', async () => {
  const limiter = createProviderLimiter({ maxConcurrent: 1, maxPending: 1 });
  const release = await limiter.acquire(); const controller = new AbortController(); let calls = 0;
  const queued = withProviderRetry(async () => { calls++; }, { limiter, signal: controller.signal });
  await delay(0);
  await assert.rejects(withProviderRetry(async () => { calls++; }, { limiter }), { code: 'PROVIDER_CAPACITY_EXCEEDED' });
  controller.abort(); await assert.rejects(queued, { name: 'AbortError' }); assert.equal(limiter.snapshot().pending, 0);
  const expired = withProviderRetry(async () => { calls++; }, { limiter, deadlineAt: Date.now() + 20030 });
  await assert.rejects(expired, timeout); assert.equal(calls, 0); assert.equal(limiter.snapshot().pending, 0);
  release(); release(); assert.equal(limiter.snapshot().active, 0);
});

test('600 simultaneous mocked requests recover transient errors without lost responses or exceeding 3 in flight', async () => {
  const limiter = createProviderLimiter({ maxConcurrent: 3, maxPending: 1024 });
  const attempts = Array(600).fill(0); let active = 0; let peak = 0; const backoffs = [];
  const results = await Promise.all(attempts.map((_, id) => withProviderRetry(async (signal, remainingMs) => {
    assert.equal(signal.aborted, false); assert.ok(remainingMs > 0);
    attempts[id]++; active++; peak = Math.max(peak, active);
    try {
      await delay(id % 3);
      if (attempts[id] <= id % 3) throw transient(attempts[id] === 1 ? 429 : 503);
      return { id, response: `story-${id}`, attempts: attempts[id] };
    } finally { active--; }
  }, {
    limiter, deadlineAt: Date.now() + 60000, initialDelayMs: 1, maxDelayMs: 2,
    sleep: async ms => { backoffs.push(ms); await delay(ms); },
  })));
  assert.equal(results.length, 600); assert.equal(new Set(results.map(result => result.id)).size, 600);
  assert.equal(peak, 3); assert.equal(active, 0); assert.equal(backoffs.length, 600);
  for (const [id, result] of results.entries()) assert.deepEqual(result, { id, response: `story-${id}`, attempts: 1 + id % 3 });
  assert.equal(attempts.reduce((sum, count) => sum + count, 0), 1200);
  assert.deepEqual(limiter.snapshot(), { active: 0, pending: 0, maxConcurrent: 3, maxPending: 1024 });
});

test('SDK transport preserves Retry-After and body on typed errors and never mutates a successful response', async () => {
  const response = new Response('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}', { status: 429, headers: { 'Retry-After': '2', 'Content-Type': 'application/json' } });
  await assert.rejects(createRetryAwareFetch(async () => response)('http://local.invalid'), error => {
    assert.ok(error instanceof ApiError); assert.equal(error.status, 429);
    assert.equal(error.headers.get('retry-after'), '2'); assert.equal(error.response.data.error.status, 'RESOURCE_EXHAUSTED'); return true;
  });
  const success = new Response('{"ok":true}');
  assert.equal(await createRetryAwareFetch(async () => success)('http://local.invalid'), success);
  assert.deepEqual(await success.json(), { ok: true });
});

test('wrapper bounds SDK timeout, disables nested retries and continuation, preserving schema/content/model', async () => {
  const clock = fakeClock(); const requests = []; const schema = { type: 'object', properties: { text: { type: 'string' } } };
  const original = { model: GEMINI_MODEL, contents: 'same prompt', config: { responseSchema: schema, temperature: 0.65, httpOptions: { headers: { 'x-test': 'retained' }, retryOptions: { attempts: 99 } } } };
  const client = { models: { generateContent: async request => { requests.push(request); if (requests.length === 1) throw transient(429); return { text: '{"text":"ok"}' }; } } };
  const result = await generateContentWithRetry(client, original, { ...clock, deadlineAt: 160000, random: () => 0 });
  assert.equal(result.text, '{"text":"ok"}'); assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.model, original.model); assert.equal(request.contents, original.contents);
    assert.equal(request.config.responseSchema, schema); assert.equal(request.config.temperature, 0.65);
    assert.deepEqual(request.config.httpOptions.retryOptions, { attempts: 1 }); assert.equal(request.config.automaticContinuation, false);
    assert.deepEqual(request.config.httpOptions.headers, { 'x-test': 'retained' });
    assert.ok(request.config.abortSignal instanceof AbortSignal);
  }
  assert.equal(requests[0].config.httpOptions.timeout, 40000); assert.equal(requests[1].config.httpOptions.timeout, 39875);
  assert.equal(original.config.httpOptions.retryOptions.attempts, 99); assert.equal(original.config.abortSignal, undefined);
});

test('Vertex cache reuses clients by project/location/options and snapshots caller-owned options', t => {
  noNetwork(t); project(t, 'demo-cache-one');
  const one = createVertexClient(); assert.equal(createVertexClient(), one);
  const opts = { httpOptions: { timeout: 10000, headers: { 'x-cache-test': 'first' } } };
  const configured = createVertexClient(opts);
  assert.equal(createVertexClient({ httpOptions: { headers: { 'x-cache-test': 'first' }, timeout: 10000 } }), configured);
  opts.httpOptions.timeout = 20000; assert.notEqual(createVertexClient(opts), configured);
  const oldLocation = process.env.GOOGLE_CLOUD_LOCATION;
  t.after(() => oldLocation === undefined ? delete process.env.GOOGLE_CLOUD_LOCATION : process.env.GOOGLE_CLOUD_LOCATION = oldLocation);
  process.env.GOOGLE_CLOUD_LOCATION = 'europe-west2'; assert.notEqual(createVertexClient(), one);
  process.env.GOOGLE_CLOUD_LOCATION = oldLocation || 'global'; process.env.GOOGLE_CLOUD_PROJECT = 'demo-cache-two'; assert.notEqual(createVertexClient(), one);
  // At most eight configurations stay strongly held: churn cannot grow forever.
  process.env.GOOGLE_CLOUD_PROJECT = 'demo-cache-evict'; const evicted = createVertexClient();
  for (let i = 0; i < 9; i++) { process.env.GOOGLE_CLOUD_PROJECT = `demo-cache-churn-${i}`; createVertexClient(); }
  process.env.GOOGLE_CLOUD_PROJECT = 'demo-cache-evict'; assert.notEqual(createVertexClient(), evicted);
});

test('actual installed SDK 3.6.1 wire call uses mocked auth/fetch, Retry-After and one HTTP request per wrapper attempt', async t => {
  project(t, 'demo-real-sdk-offline'); noNetwork(t);
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => new Headers({ authorization: 'Bearer MOCK_LOCAL_ONLY' }));
  const clock = fakeClock(); const wire = []; const replies = [429, 503, 200];
  const fetch = async (url, init) => {
    wire.push({ url, init }); const status = replies.shift();
    assert.equal(init.headers.get('authorization'), 'Bearer MOCK_LOCAL_ONLY');
    assert.ok(init.signal instanceof AbortSignal); assert.equal(init.signal.aborted, false);
    return new Response(JSON.stringify(status === 200 ? { candidates: [{ content: { role: 'model', parts: [{ text: '{"accepted":true}' }] }, finishReason: 'STOP' }] } : { error: { code: status, status: status === 429 ? 'RESOURCE_EXHAUSTED' : 'UNAVAILABLE' } }), {
      status, headers: { 'Content-Type': 'application/json', 'Retry-After': status === 429 ? '1' : '0' },
    });
  };
  const client = createVertexClient({ httpOptions: { fetch } });
  const response = await generateContentWithRetry(client, { model: GEMINI_MODEL, contents: 'offline wire contract', config: { responseMimeType: 'application/json' } }, { ...clock, deadlineAt: 160000, random: () => 0 });
  assert.deepEqual(JSON.parse(response.text), { accepted: true }); assert.equal(wire.length, 3);
  assert.deepEqual(clock.sleeps, [1000, 250]);
  for (const call of wire) { assert.match(call.url, /gemini-3\.5-flash:generateContent/u); assert.equal(JSON.parse(call.init.body).contents[0].parts[0].text, 'offline wire contract'); }
});

test('actual story planning and prose retry independently without replanning an accepted plan or changing output', async t => {
  noNetwork(t); project(t); const draft = fixture(); const calls = []; let plans = 0; let prose = 0;
  mockModel(t, async request => {
    calls.push(request);
    if (request.config.maxOutputTokens === 4096 && !request.config.systemInstruction) {
      if (++plans === 1) throw transient(429);
      return { text: JSON.stringify({ storyBible: draft.storyBible, beatSheet: draft.beatSheet }) };
    }
    if (++prose === 1) throw transient(503);
    return { text: JSON.stringify(draft) };
  });
  const result = await generateStory({ runtimeContext: { storyInputs: inputs }, deadlineAt: Date.now() + 60000 });
  assert.equal(plans, 2); assert.equal(prose, 2); assert.equal(calls.length, 4);
  assert.deepEqual(result.sections, draft.sections); assert.deepEqual(result.storyBible, draft.storyBible);
  assert.equal(result.usedSeed.seedId, result.dreamAdventure.seedId); assert.notEqual(result.usedSeed.seedId, draft.usedSeed.seedId);
  assert.equal(calls[0].contents, calls[1].contents); assert.equal(calls[2].contents, calls[3].contents);
  assert.equal(result.heroState.chapterNumber, 1);
  for (const request of calls) {
    const stage = request.config.responseSchema.properties.sections ? 'writer' : 'planning';
    assertStoryStage(request, stage);
    assert.equal(request.config.automaticContinuation, false); assert.ok(request.config.httpOptions.timeout <= 40000);
  }
});

test('600 actual generateStory repairs share pooled SDK client and bounded in-flight attempts with transient recovery', async t => {
  noNetwork(t); project(t, 'demo-parallel-story-repair'); const draft = fixture();
  const seen = new Map(); const clients = new Set(); let active = 0; let peak = 0;
  mockModel(t, async function(request) {
    clients.add(this); const name = request.config.systemInstruction.match(/Write for (Child\d+), age/u)?.[1];
    assertStoryStage(request, 'repair');
    assert.deepEqual(Object.keys(request.config.responseSchema.properties), ['sections']);
    assert.ok(name); const count = (seen.get(name) || 0) + 1; seen.set(name, count);
    active++; peak = Math.max(peak, active);
    try { await delay(1); if (count === 1 && Number(name.slice(5)) % 2 === 0) throw transient(429); return { text: JSON.stringify({ sections: draft.sections.map(section => section.replaceAll('Dimitrie', name)) }) }; }
    finally { active--; }
  });
  const settled = await Promise.allSettled(Array.from({ length: 600 }, (_, i) => generateStory({
    runtimeContext: { storyInputs: { ...inputs, name: `Child${i}`, qualityRepair: { ...draft, rewriteScenes: [1, 2, 3, 4, 5], repairKind: 'critic' } } },
    deadlineAt: Date.now() + 60000,
  })));
  assert.deepEqual(settled.filter(result => result.status !== 'fulfilled'), []);
  const results = settled.map(result => result.value);
  assert.equal(results.length, 600); assert.equal(seen.size, 600); assert.equal(clients.size, 1);
  assert.equal(peak, 3); assert.equal(active, 0);
  for (let i = 0; i < 600; i++) { assert.equal(seen.get(`Child${i}`), i % 2 === 0 ? 2 : 1); assert.deepEqual(results[i].sections, draft.sections.map(section => section.replaceAll('Dimitrie', `Child${i}`))); }
});

test('story invalid JSON, invalid plan, invalid sections, safety/auth errors fail without transport retry', async t => {
  noNetwork(t); project(t); const draft = fixture();
  for (const reply of [{ text: 'not json' }, { text: '{"storyBible":{},"beatSheet":[]}' }]) {
    let calls = 0; mockModel(t, async () => { calls++; return reply; });
    await assert.rejects(generateStory({ runtimeContext: { storyInputs: inputs } }), /MODEL_JSON_INVALID|STORY_PLAN_INVALID/u); assert.equal(calls, 1);
    t.mock.restoreAll(); denyAuth(t); noNetwork(t);
  }
  for (const reply of [new ApiError({ status: 403, message: 'PERMISSION_DENIED' }), { code: 'SAFETY' }, { text: '{"sections":["short"]}' }]) {
    let calls = 0; mockModel(t, async () => { calls++; if (reply instanceof Error || reply.code) throw reply; return reply; });
    await assert.rejects(generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...draft, rewriteScenes: [1] } } } }), error => {
      if (reply instanceof Error || reply.code) assert.equal(error, reply);
      else assert.equal(error.code, 'STORY_OUTPUT_INVALID');
      return true;
    });
    assert.equal(calls, 1); t.mock.restoreAll(); denyAuth(t); noNetwork(t);
  }
});

test('story planning/prose share an absolute cutoff and reserve finalization time without starting prose', async t => {
  noNetwork(t); project(t); let now = 100000; let calls = 0;
  t.mock.method(Date, 'now', () => now);
  mockModel(t, async () => { calls++; now = 140001; return { text: JSON.stringify(fixture()) }; });
  await assert.rejects(generateStory({ runtimeContext: { storyInputs: inputs }, deadlineAt: 160000 }), timeout);
  assert.equal(calls, 1);
});

test('actual critic transient recovery preserves schema and independent minimum-seven rejection', async t => {
  noNetwork(t); project(t); let calls = 0; const requests = [];
  mockModel(t, async request => { requests.push(request); if (++calls === 1) throw transient(503); return { text: JSON.stringify({ stakes: 8, pacing: 8, emotionalPayoff: 8, dialogue: 6, originality: 8, weakestScenes: [2], specificCritique: 'Scene 2 dialogue needs meaningful purpose.' }) }; });
  const result = await criticStory({ story: fixture().sections.join('\n\n'), language: 'en-GB', deadlineAt: Date.now() + 60000 });
  assert.equal(calls, 2); assert.equal(result.passed, false); assert.equal(result.weakestScore, 6); assert.deepEqual(result.weakestScenes, [2]);
  assert.equal(result.overallScore, 7.6);
  assert.equal(requests[0].config.responseSchema.properties.dialogue.minimum, 1);
  for (const request of requests) assertStoryStage(request, 'critic');
});

const originalTranslation = { title: 'The Compass', text: 'Dimitrie tested the compass.\n\nHe chose the safe route.\n\nHe rested at home.', sourceLanguage: 'en-GB', language: 'fr', preserveNames: ['Dimitrie'] };
const translated = { title: 'La boussole de Dimitrie', text: 'Dimitrie a examiné la boussole.\n\nIl a choisi le chemin sûr.\n\nIl se repose à la maison.', language: 'fr' };

test('translation and independent language check both retry with same cutoff and correct config.abortSignal', async t => {
  noNetwork(t); let translation = 0; let verification = 0; const requests = [];
  const response = await translateStoryContent(originalTranslation, { deadlineAt: Date.now() + 60000, generateContent: async request => {
    requests.push(request); assert.ok(request.config.abortSignal instanceof AbortSignal); assert.equal(request.signal, undefined);
    if (request.config.maxOutputTokens === 100) { if (++verification === 1) throw transient(503); return { text: '{"bodyLanguage":"fr","titleLanguage":"fr"}' }; }
    if (++translation === 1) throw transient(429); return { text: JSON.stringify(translated) };
  } });
  assert.deepEqual(response, translated); assert.equal(translation, 2); assert.equal(verification, 2);
  for (const request of requests) { assert.equal(request.model, GEMINI_MODEL); assert.ok(request.config.httpOptions.timeout <= 40000); assert.equal(request.config.automaticContinuation, false); }
});

test('translation cancellation during independent verification aborts underlying SDK config signal, without retry', async t => {
  noNetwork(t); const controller = new AbortController(); let calls = 0; let verificationSignal;
  const operation = translateStoryContent(originalTranslation, { signal: controller.signal, generateContent: async request => {
    calls++;
    if (request.config.maxOutputTokens !== 100) return { text: JSON.stringify(translated) };
    verificationSignal = request.config.abortSignal;
    return new Promise((_, reject) => request.config.abortSignal.addEventListener('abort', () => reject(request.config.abortSignal.reason), { once: true }));
  } });
  while (!verificationSignal) await delay(0);
  controller.abort(); await assert.rejects(operation, { name: 'AbortError' });
  assert.equal(verificationSignal.aborted, true); assert.equal(calls, 2);
});

test('translation never accepts independent language mismatch and does not retry successful invalid output', async t => {
  noNetwork(t); let calls = 0;
  await assert.rejects(translateStoryContent(originalTranslation, { generateContent: async request => {
    calls++; return { text: JSON.stringify(request.config.maxOutputTokens === 100 ? { bodyLanguage: 'es', titleLanguage: 'en' } : translated) };
  } }), /STORY_TRANSLATION_LANGUAGE_MISMATCH/u);
  assert.equal(calls, 2);
  calls = 0;
  await assert.rejects(translateStoryContent(originalTranslation, { generateContent: async () => { calls++; return { text: 'not json' }; } }), /MODEL_JSON_INVALID/u);
  assert.equal(calls, 1);
});

test('translation independent verifier cannot reset the deadline after translation used the shared budget', async t => {
  noNetwork(t); let now = 100000; let calls = 0;
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(translateStoryContent(originalTranslation, { deadlineAt: 160000, generateContent: async request => {
    calls++;
    if (request.config.maxOutputTokens !== 100) { now = 139900; return { text: JSON.stringify(translated) }; }
    assert.equal(request.config.httpOptions.timeout, 100);
    throw Object.assign(transient(429), { headers: { 'Retry-After': '1' } });
  } }), timeout);
  assert.equal(calls, 2);
});
