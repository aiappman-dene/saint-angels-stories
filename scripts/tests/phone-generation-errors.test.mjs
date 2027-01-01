import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import test from 'node:test';
import vm from 'node:vm';
import { withStoryTokenTimeout, storyRequestErrorFromResponse } from '../../public/modules/story-request-errors.js';

// Evaluate production functions, not a rewritten simulation of handleGenerate.
// No remote SDK imports, server startup, live cloud/Auth/Play calls or paid AI.
const source = readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
const errorSource = readFileSync(new URL('../../public/modules/story-request-errors.js', import.meta.url), 'utf8');
function productionFunction(name) {
  const syncStart = source.indexOf(`function ${name}(`);
  const asyncStart = source.indexOf(`async function ${name}(`);
  const start = asyncStart >= 0 ? asyncStart : syncStart;
  assert.ok(start >= 0, `${name}: actual production function exists`);
  const end = source.indexOf('\n}', start);
  assert.ok(end > start, `${name}: function closing brace exists`);
  return source.slice(start, end + 2);
}
const functions = ['$', 'buildAuthenticatedJsonHeaders', 'fetchWithTimeout', 'pollJob',
  'showLoading', 'hideLoading', 'setGeneratingState', 'isClientInputSafe', 'applyModeUI',
  'dismissStoryRequestNotice', 'showStoryRequestNotice', 'recordStoryUsed', 'handleGenerate'];
const executable = errorSource.replace(/export /g, '') + '\n' + functions.map(productionFunction).join('\n') + `
  globalThis.api = { handleGenerate, buildAuthenticatedJsonHeaders, pollJob, dismissStoryRequestNotice,
    get busy() { return isGenerating || generationInProgress; },
    get credits() { return teddyCount; }, get pending() { return pendingStoryRequest; } };
`;

class Element {
  constructor(tag, events) {
    this.tagName = tag; this.children = []; this.style = {}; this.attributes = {};
    this.listeners = {}; this.dataset = {}; this.value = ''; this.textContent = '';
    this.className = ''; this.events = events;
    this.classList = { add: (...names) => { this.className += ' ' + names.join(' '); },
      remove: (...names) => { this.className = this.className.split(' ').filter(n => !names.includes(n)).join(' '); },
      contains: name => this.className.split(' ').includes(name) };
  }
  appendChild(child) { child.parent = this; this.children.push(child); if (child.id === 'storyRequestNotice') this.events.push('notice'); return child; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(c => c !== this); this.parent = null; }
  setAttribute(key, value) { this.attributes[key] = value; }
  addEventListener(name, fn) { this.listeners[name] = fn; }
  click() { return this.listeners.click?.(); }
}
const response = (status, body = {}) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const success = () => response(200, { jobId: 'synthetic-job' });
const custom = { mode: 'custom', idea: 'A dragon learns to share', _clearContinuationOnSuccess: true };

function fixture(options = {}) {
  const events = [], posts = [], gets = [], authCalls = [], appCheckCalls = [], timers = new Map();
  let timerId = 0, loading = false, inspirationCalls = 0, readerCalls = 0, debitRefreshes = 0, continuationClears = 0;
  const child = { id: 'synthetic-child', name: 'Dimitrie', age: 7, interests: ['magic'] };
  const user = { uid: 'synthetic-user', getIdToken: async force => {
    authCalls.push(force);
    if (options.idToken) return options.idToken(force, authCalls.length);
    return force ? 'refreshed-id-token' : 'initial-id-token';
  } };
  const storage = new Map([['dt-lastTheme', 'keep this theme']]);
  const body = new Element('body', events);
  const find = (node, id) => node.id === id ? node : node.children.map(c => find(c, id)).find(Boolean);
  const elements = {};
  for (const [id, value] of [['readingText', ''], ['createIdea', 'Original parent idea'], ['createLength', 'medium'], ['generateCreateBtn', 'Generate']]) {
    const el = new Element('div', events); el.id = id; el.value = value; el.textContent = value;
    elements[id] = el; body.appendChild(el);
  }
  const document = { body, getElementById: id => find(body, id) || null,
    createElement: tag => new Element(tag, events), querySelectorAll: () => Object.values(elements) };
  const context = vm.createContext({
    console: { warn() {}, error() {} }, document, navigator: { onLine: !options.offline },
    crypto: webcrypto, AbortController, Date,
    setTimeout: (fn, delay) => {
      const id = ++timerId; timers.set(id, fn);
      // Virtualize only UI/backoff/poll waits. Token/fetch deadlines remain pending.
      if (delay < 5000) queueMicrotask(() => { if (timers.has(id)) { timers.delete(id); fn(); } });
      return id;
    }, clearTimeout: id => timers.delete(id), clearInterval() {},
    localStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    auth: { currentUser: options.missingAuth ? null : user, authStateReady: async () => { events.push('auth-state-ready'); } },
    authReady: options.authReady || Promise.resolve(),
    getAppCheckToken: async opts => { appCheckCalls.push(opts); return options.appCheck ? options.appCheck(opts) : 'synthetic-app-check'; },
    state: { currentUser: options.missingAuth ? null : user, cachedChildren: [child], cachedIsPremium: false,
      cachedSeries: ['retained continuation'], cachedEverlastingThreads: {}, storySensitivity: { gentleOnly: true } },
    isGenerating: false, generationInProgress: false, pendingStoryRequest: null,
    lastGenerationTime: 0, COOLDOWN_MS: 5000, loadingInterval: null, _generationStartedAt: 0,
    storyDisplayRevision: 0, teddyCount: options.credits ?? 3, API_BASE: 'https://local.invalid',
    storyLocaleGuard: { capture: () => ({ epoch: 0, language: 'en-GB', uid: context.state.currentUser?.uid || null }),
      isCurrent: token => token.epoch === 0 && token.language === 'en-GB' && token.uid === (context.state.currentUser?.uid || null) },
    t: (key, params) => key + (params ? ':' + JSON.stringify(params) : ''),
    isDyslexiaModeEnabled: () => false, isNeuroModeEnabled: () => false,
    getSelectedChild: () => child, getCurrentLanguage: () => 'en-GB',
    formatName: value => value, pick: values => values[0], getAgeGroup: () => '6-8',
    interestsByAge: { '6-8': ['magic'] }, enrichInterestsWithContext: value => value,
    appearancePrompt: () => '', buildPersonalWorld: () => ({ interests: ['magic'] }),
    buildSeriesContinuationContext: () => 'retained continuation', isInputSafe: () => true,
    showSafetyMessage: () => events.push('safety'),
    getHotCachedStory: () => null, clearHotCachedStory() {}, preloadHotStory: () => { inspirationCalls++; },
    getGlobalIdeaInspiration: async () => { inspirationCalls++; return ['synthetic inspiration']; },
    dtLoadingStart: () => { loading = true; events.push('show-loading'); },
    dtLoadingStop: () => { loading = false; events.push('hide-loading'); },
    showToast: key => events.push('toast:' + key), navigateTo: page => events.push('navigate:' + page),
    showUpsell: () => events.push('upsell'), updateTeddyCounterUI: () => events.push('credits-ui'),
    refreshTeddyState: async () => { debitRefreshes++; }, fetchTeddyCount: async () => { debitRefreshes++; },
    pollResult: { story: 'Synthetic safe story', title: 'Synthetic title' },
    prepareGeneratedStory: async data => ({ text: data.story, title: data.title, language: 'en-GB' }),
    applyDialectToText: text => text, displayStory: () => events.push('display-story'),
    enterReadingMode: () => { readerCalls++; events.push('reader'); },
    clearContinuationFromFirestore: () => { continuationClears++; }, trackEvent() {},
    fetch: async (url, opts = {}) => {
      assert.ok(url.startsWith('https://local.invalid/'), 'only synthetic transport is allowed');
      if (opts.method === 'POST') {
        posts.push({ url, ...opts });
        return options.post ? options.post(posts.length, opts, context) : success();
      }
      gets.push({ url, ...opts }); return response(200, { status: 'done', ...context.pollResult });
    },
  });
  context.window = context;
  vm.runInContext(executable, context, { filename: 'actual-phone-generation-functions.js' });
  const notice = () => document.getElementById('storyRequestNotice');
  return { context, api: context.api, events, posts, gets, authCalls, appCheckCalls, storage, elements, notice,
    get loading() { return loading; }, get inspirationCalls() { return inspirationCalls; },
    get readerCalls() { return readerCalls; }, get debitRefreshes() { return debitRefreshes; },
    get continuationClears() { return continuationClears; } };
}
function assertVisibleFailure(f, key) {
  const notice = f.notice();
  assert.ok(notice, 'persistent actionable notice exists');
  assert.equal(notice.attributes.role, 'alert');
  assert.equal(notice.attributes['aria-live'], 'assertive');
  assert.equal(notice.children[0].textContent.split(':')[0], key);
  assert.equal(notice.style.pointerEvents, 'auto');
  assert.match(notice.className, /toast-visible/);
  assert.deepEqual(notice.children.slice(1).map(el => el.textContent), ['story_retry_action', 'story_dismiss_action']);
  assert.equal(f.loading, false, 'notice visible after loader is hidden');
  assert.equal(f.api.busy, false, 'both generation guards unlock');
  assert.ok(!f.events.includes('navigate:home'), 'failures do not navigate home');
  assert.ok(!f.events.includes('upsell'), 'security or service errors never imply paid access eligibility');
  assert.equal(f.continuationClears, 0, 'continuation retained on failure');
  assert.equal(f.elements.createIdea.value, 'Original parent idea', 'parent input retained on failure');
  assert.equal(f.storage.get('dt-lastTheme'), 'keep this theme', 'theme continuity not committed on failure');
  if (f.events.includes('show-loading')) assert.ok(f.events.indexOf('hide-loading') < f.events.indexOf('notice'));
}

test('offline guard performs zero FETCH/token/inspiration/preload calls before loading', async () => {
  const f = fixture({ offline: true }); await f.api.handleGenerate('long-surprise');
  assert.equal(f.posts.length + f.gets.length, 0); assert.equal(f.authCalls.length, 0);
  assert.equal(f.appCheckCalls.length, 0); assert.equal(f.inspirationCalls, 0);
  assert.ok(!f.events.includes('show-loading'));
  assertVisibleFailure(f, 'story_offline_generate');
  await Promise.resolve(); assert.ok(f.notice(), 'no transient toast timer removes notice');
});
test('offline explicit Retry recovers with the same intended input and normal reader', async () => {
  const f = fixture({ offline: true }); await f.api.handleGenerate(custom);
  f.context.navigator.onLine = true; await f.notice().children[1].click();
  assert.equal(f.posts.length, 1); assert.equal(JSON.parse(f.posts[0].body).customIdea, custom.idea);
  assert.equal(f.readerCalls, 1); assert.equal(f.api.credits, 2);
});
test('missing Firebase Auth makes zero POST and preserves input without home navigation', async () => {
  const f = fixture({ missingAuth: true }); await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 0); assert.equal(f.inspirationCalls, 0);
  assertVisibleFailure(f, 'story_sign_in_retry');
});
for (const token of [null, '', '   ', {}, 123]) {
  test(`invalid actual Auth token ${JSON.stringify(token)} makes zero POST`, async () => {
    const f = fixture({ idToken: () => token }); await f.api.handleGenerate(custom);
    assert.equal(f.posts.length, 0); assertVisibleFailure(f, 'story_sign_in_retry');
  });
  test(`missing/nonstring App Check ${JSON.stringify(token)} makes zero POST`, async () => {
    const f = fixture({ appCheck: () => token }); await f.api.handleGenerate(custom);
    assert.equal(f.posts.length, 0); assert.equal(f.appCheckCalls[0].required, true);
    assertVisibleFailure(f, 'story_integrity_retry');
  });
}
test('required App Check typed failure makes zero POST and displays integrity advice', async () => {
  const f = fixture({ appCheck: () => { throw Object.assign(Error('private detail'), { code: 'STORY_APP_CHECK_FAILED' }); } });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 0); assertVisibleFailure(f, 'story_integrity_retry');
});
test('generation waits for authReady before calling actual currentUser.getIdToken', async () => {
  let ready; const f = fixture({ authReady: new Promise(resolve => { ready = resolve; }) });
  const run = f.api.handleGenerate(custom); await Promise.resolve(); await Promise.resolve();
  assert.equal(f.posts.length, 0); assert.equal(f.authCalls.length, 0);
  ready(); await run; assert.equal(f.posts.length, 1); assert.equal(f.authCalls[0], false);
});
test('nullable default shared headers stay backward compatible for other read routes', async () => {
  const f = fixture({ missingAuth: true, appCheck: () => null });
  assert.deepEqual(JSON.parse(JSON.stringify(await f.api.buildAuthenticatedJsonHeaders())), { 'Content-Type': 'application/json' });
});
test('initial Auth token failure refreshes once; failed refresh makes zero POST', async () => {
  const f = fixture({ idToken: () => { throw Error('synthetic token failure'); } });
  await f.api.handleGenerate(custom); assert.deepEqual(f.authCalls, [false, true]);
  assert.equal(f.posts.length, 0); assertVisibleFailure(f, 'story_sign_in_retry');
});
test('expired token HTTP401 forces one refresh and retries identical payload/idempotency key once', async () => {
  const f = fixture({ post: n => n === 1 ? response(401, { error: 'Please log in to generate stories.' }) : success() });
  await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 2); assert.equal(f.posts[0].body, f.posts[1].body);
  assert.ok(JSON.parse(f.posts[0].body).idempotencyKey);
  assert.deepEqual(f.authCalls, [false, true, false], 'one forced refresh, then normal job-poll token read');
  assert.deepEqual(f.appCheckCalls.map(o => o.forceRefresh), [false, true, false]);
  assert.equal(f.posts[1].headers.Authorization, 'Bearer refreshed-id-token');
  assert.equal(f.readerCalls, 1); assert.equal(f.api.credits, 2, 'single optimistic local debit');
  assert.equal(f.storage.has('dt-active-story-idempotency'), false); assert.equal(f.api.busy, false);
});
for (const [body, key] of [[{ error: 'Please log in to generate stories.' }, 'story_sign_in_retry'],
  [{ error: 'App integrity check failed. Please refresh and try again.' }, 'story_integrity_retry'],
  [{ error: 'unknown security rejection' }, 'story_sign_in_retry']]) {
  test(`second HTTP401 stops with visible ${key} and no home or upsell`, async () => {
    const f = fixture({ post: () => response(401, body) }); await f.api.handleGenerate(custom);
    assert.equal(f.posts.length, 2); assert.deepEqual(f.authCalls, [false, true]);
    assert.equal(f.posts[0].body, f.posts[1].body); assertVisibleFailure(f, key);
    assert.equal(f.storage.has('dt-active-story-idempotency'), false, 'confirmed rejection clears active key');
  });
}
test('failed Auth refresh after HTTP401 never sends a second generation POST', async () => {
  const f = fixture({ idToken: force => { if (force) throw Error('synthetic expired session'); return 'initial-token'; },
    post: () => response(401, { error: 'Please log in to generate stories.' }) });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 1);
  assertVisibleFailure(f, 'story_sign_in_retry'); assert.equal(f.storage.has('dt-active-story-idempotency'), false);
});
test('failed App Check refresh after HTTP401 never sends a second generation POST', async () => {
  const f = fixture({ appCheck: opts => { if (opts.forceRefresh) throw Error('synthetic integrity failure'); return 'initial-check'; },
    post: () => response(401, { error: 'App integrity check failed. Please refresh and try again.' }) });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 1); assertVisibleFailure(f, 'story_integrity_retry');
});
test('network failure is visible after hideLoading, retries are bounded to three and guards unlock', async () => {
  const f = fixture({ post: () => { throw Error('synthetic network loss'); } });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 3);
  assertVisibleFailure(f, 'story_request_retry'); assert.equal(f.api.credits, 3);
  assert.equal(new Set(f.posts.map(p => p.body)).size, 1);
  assert.equal(f.storage.get('dt-active-story-idempotency'), JSON.parse(f.posts[0].body).idempotencyKey);
});
test('offline detected during a POST stops all automatic retries immediately', async () => {
  const f = fixture({ post: (_, __, context) => { context.navigator.onLine = false; throw Error('synthetic disconnected'); } });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 1); assertVisibleFailure(f, 'story_offline_generate');
});
test('503 server failures stop after three POSTs with a persistent actionable notice', async () => {
  const f = fixture({ post: () => response(503, { error: 'synthetic cold start' }) });
  await f.api.handleGenerate(custom); assert.equal(f.posts.length, 3); assertVisibleFailure(f, 'story_request_retry');
  assert.ok(f.storage.has('dt-active-story-idempotency'), 'unknown server outcome retains key');
});
test('explicit Retry after unknown outcome reuses body/key despite edited form and no duplicate debit', async () => {
  let fail = true;
  const f = fixture({ post: () => { if (fail) throw Error('synthetic response lost'); return success(); } });
  await f.api.handleGenerate('create'); const originalBody = f.posts[0].body;
  f.elements.createIdea.value = 'Edited input must not replace the failed intended story';
  fail = false; await f.notice().children[1].click();
  assert.equal(f.posts.length, 4); assert.equal(f.posts[3].body, originalBody);
  assert.equal(f.api.credits, 2); assert.equal(f.readerCalls, 1); assert.equal(f.api.busy, false);
  assert.equal(f.notice(), null); assert.equal(f.storage.has('dt-active-story-idempotency'), false);
});
test('same ordinary Generate tap after unknown outcome also reuses intended body/key', async () => {
  const f = fixture({ post: () => { throw Error('synthetic response lost'); } });
  await f.api.handleGenerate(custom); await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 6); assert.equal(new Set(f.posts.map(p => p.body)).size, 1);
});
test('changed story input does not reuse an unrelated failed request key', async () => {
  const f = fixture({ post: () => { throw Error('synthetic response lost'); } });
  await f.api.handleGenerate(custom); await f.api.handleGenerate({ mode: 'custom', idea: 'A different intended story' });
  assert.equal(f.posts.length, 6);
  assert.notEqual(JSON.parse(f.posts[0].body).idempotencyKey, JSON.parse(f.posts[3].body).idempotencyKey);
  assert.equal(JSON.parse(f.posts[3].body).customIdea, 'A different intended story');
});
for (const [status, body, key] of [[402, { teddies: 0 }, 'stories_complete'],
  [403, { error: "Tonight's stories are complete. Continue the magic with 10 more stories, or rest until tomorrow." }, 'stories_complete'],
  [403, { error: 'App integrity check failed.' }, 'story_integrity_retry'],
  [403, { error: 'Forbidden owner mismatch' }, 'story_request_retry'],
  [429, { retryAfter: 120 }, 'story_rate_limit']]) {
  test(`HTTP${status} ${key} remains clear and persistent without home navigation`, async () => {
    const f = fixture({ post: () => response(status, body) }); await f.api.handleGenerate(custom);
    assert.equal(f.posts.length, 1); assertVisibleFailure(f, key);
    assert.equal(f.storage.has('dt-active-story-idempotency'), false);
  });
}
test('known zero-credit trial gate gives persistent clear credit notice, not home navigation', async () => {
  const f = fixture({ credits: 0 }); await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 0); assertVisibleFailure(f, 'stories_complete');
});
test('Dismiss removes only the notice and preserves parent input/continuation', async () => {
  const f = fixture({ offline: true }); await f.api.handleGenerate(custom); f.notice().children[2].click();
  assert.equal(f.notice(), null); assert.equal(f.elements.createIdea.value, 'Original parent idea');
  assert.equal(f.continuationClears, 0);
  assert.match(productionFunction('navigateTo'), /dismissStoryRequestNotice\(\)/, 'navigation dismisses notice without a navigation redesign');
});
test('successful generation enters normal reader with one local debit and clears input/continuation only on success', async () => {
  const f = fixture(); await f.api.handleGenerate('create');
  assert.equal(f.posts.length, 1); assert.equal(f.gets.length, 1); assert.equal(f.readerCalls, 1);
  assert.equal(f.api.credits, 2); assert.equal(f.api.busy, false); assert.equal(f.elements.createIdea.value, '');
  assert.equal(f.notice(), null); assert.equal(f.storage.has('dt-active-story-idempotency'), false);
  const c = fixture(); await c.api.handleGenerate(custom); assert.equal(c.continuationClears, 1);
});
test('ordinary hero requests are not misclassified as Everlasting chapters', async () => {
  const f = fixture(); await f.api.handleGenerate({ mode: 'hero' });
  const payload = JSON.parse(f.posts[0].body);
  assert.equal(payload.mode, 'hero');
  assert.equal(payload.everlastingStory, false);
});
test('busy double tap cannot submit or replace a pending request key', async () => {
  let resolve; const f = fixture({ post: () => new Promise(r => { resolve = r; }) });
  const run = f.api.handleGenerate(custom);
  for (let i = 0; i < 100 && !resolve; i++) await Promise.resolve();
  assert.equal(f.posts.length, 1); const key = f.storage.get('dt-active-story-idempotency');
  await f.api.handleGenerate({ mode: 'custom', idea: 'ignored double tap' });
  assert.equal(f.posts.length, 1); assert.equal(f.storage.get('dt-active-story-idempotency'), key);
  resolve(success()); await run; assert.equal(f.api.credits, 2); assert.equal(f.api.busy, false);
});
test('bounded token wait rejects without promising Auth or attestation passed', async () => {
  await assert.rejects(withStoryTokenTimeout(() => new Promise(() => {}), 'STORY_AUTH_REQUIRED', 1), { code: 'STORY_AUTH_REQUIRED' });
});
test('response classification never mistakes an unknown security403 for paid upsell', () => {
  assert.equal(storyRequestErrorFromResponse(403, { error: 'Forbidden' }).code, 'STORY_REQUEST_FAILED');
  assert.equal(storyRequestErrorFromResponse(401, {}).code, 'STORY_AUTH_REQUIRED');
});

test('explicit Retry can recover after missing Auth becomes a real signed-in session', async () => {
  const f = fixture({ missingAuth: true }); await f.api.handleGenerate(custom);
  const user = { uid: 'synthetic-user', getIdToken: async () => 'new-session-token' };
  f.context.state.currentUser = user; f.context.auth.currentUser = user;
  await f.notice().children[1].click();
  assert.equal(f.posts.length, 1); assert.equal(JSON.parse(f.posts[0].body).customIdea, custom.idea);
  assert.equal(f.readerCalls, 1); assert.equal(f.api.busy, false);
});
test('unknown-outcome Retry can replay its same key even if refreshed local credit count is zero', async () => {
  let fail = true;
  const f = fixture({ post: () => { if (fail) throw Error('synthetic response lost'); return success(); } });
  await f.api.handleGenerate(custom); const originalBody = f.posts[0].body;
  f.context.teddyCount = 0; fail = false; await f.notice().children[1].click();
  assert.equal(f.posts.length, 4); assert.equal(f.posts[3].body, originalBody);
  assert.equal(f.readerCalls, 1); assert.equal(f.api.credits, 0, 'replay never decrements below zero');
});
test('transport abort gives persistent retry notice and keeps unknown-outcome idempotency key', async () => {
  const f = fixture({ post: () => { throw Object.assign(Error('synthetic aborted fetch'), { name: 'AbortError' }); } });
  await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 3, 'actual timeout wrapper converts abort to bounded retry failure');
  assertVisibleFailure(f, 'story_request_retry');
  assert.equal(f.storage.get('dt-active-story-idempotency'), JSON.parse(f.posts[0].body).idempotencyKey);
});

test('Retry cannot carry a previously submitted story across Firebase accounts', async () => {
  const f = fixture({ post: () => { throw Error('synthetic response lost'); } });
  await f.api.handleGenerate(custom);
  const user = { uid: 'other-synthetic-user', getIdToken: async () => 'other-token' };
  f.context.state.currentUser = user; f.context.auth.currentUser = user;
  await f.notice().children[1].click();
  assert.equal(f.posts.length, 3, 'no second-account POST'); assertVisibleFailure(f, 'story_sign_in_retry');
});

test('persistent notice visibly appends a fixed language-independent reason code without shifting actions', async () => {
  const f = fixture({ missingAuth: true });
  await f.api.handleGenerate(custom);
  const notice = f.notice();
  assert.equal(notice.children[0].children[0].textContent, ' [AUTH_MISSING]');
  assert.deepEqual(notice.children.slice(1).map(el => el.textContent), ['story_retry_action', 'story_dismiss_action']);
});

test('typed server reason codes are allowlisted and arbitrary error/token/account text is never rendered', async () => {
  const secret = 'JWT.secret.accountUID.raw-sdk-message';
  const f = fixture({ post: () => response(403, {
    reasonCode: 'APP_CHECK_REJECTED',
    error: secret,
    token: secret,
    accountUid: secret,
  }) });
  await f.api.handleGenerate(custom);
  const notice = f.notice();
  assert.equal(notice.children[0].children[0].textContent, ' [APP_CHECK_REJECTED]');
  assert.ok(!notice.children[0].textContent.includes(secret));
  assert.ok(!notice.children[0].children.some(child => child.textContent.includes(secret)));
});

test('unknown backend reason code falls back to a fixed safe code', async () => {
  const f = fixture({ post: () => response(403, { reasonCode: 'SDK_PRIVATE_DETAIL', message: 'do not render me' }) });
  await f.api.handleGenerate(custom);
  const notice = f.notice();
  assert.equal(notice.children[0].children[0].textContent, ' [REQUEST_FAILED]');
  assert.ok(!notice.children[0].textContent.includes('SDK_PRIVATE_DETAIL'));
  assert.ok(!notice.children[0].textContent.includes('do not render me'));
});

test('server Auth rejection is distinct from missing local Auth', async () => {
  const f = fixture({ post: () => response(401, { error: 'Authentication token rejected' }) });
  await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 2, 'one bounded forced-refresh retry');
  assert.equal(f.notice().children[0].children[0].textContent, ' [AUTH_REJECTED]');
  assert.equal(storyRequestErrorFromResponse(401, { reasonCode: 'AUTH_TOKEN_FAILED' }).reasonCode, 'AUTH_TOKEN_FAILED');
  assert.equal(storyRequestErrorFromResponse(403, { reasonCode: 'APP_CHECK_MISSING' }).reasonCode, 'APP_CHECK_MISSING');
});

test('failed signed-in Auth token acquisition does not falsely report a missing account', async () => {
  const f = fixture({ idToken: async () => { throw Error('raw SDK detail must not be displayed'); } });
  await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 0);
  assert.equal(f.notice().children[0].children[0].textContent, ' [AUTH_TOKEN_FAILED]');
});

test('expired signed-in Auth token acquisition has its own safe reason', async () => {
  const f = fixture({ idToken: async () => { throw Object.assign(Error('private SDK text'), { code: 'auth/user-token-expired' }); } });
  await f.api.handleGenerate(custom);
  assert.equal(f.posts.length, 0);
  assert.equal(f.notice().children[0].children[0].textContent, ' [AUTH_TOKEN_EXPIRED]');
});

test('notice itself sanitizes untrusted reason codes before rendering', () => {
  const f = fixture();
  f.context.showStoryRequestNotice({ code: 'STORY_REQUEST_FAILED', reasonCode: 'JWT.secret.private-account' });
  assert.equal(f.notice().children[0].children[0].textContent, ' [REQUEST_FAILED]');
  assert.ok(!f.notice().children[0].children.some(child => child.textContent.includes('JWT.secret')));
});
