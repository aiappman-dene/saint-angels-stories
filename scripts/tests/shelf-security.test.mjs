import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  SecurityContractError, assertSafeJson, assertUid, assertDocumentId, assertUidBinding,
  assertOwnedChild, validateGenerationBoundary, validateThreadControlRequest,
  internalOidcRequirements, assertVerifiedInternalClaims, securityAlertRecord,
} from '../../services/security-contracts.js';
import { buildEverlastingApiPayload } from '../../services/everlasting-request.js';
import { startSecurityRulesEmulator } from './helpers/shelf-security-emulator.mjs';

const uid = 'synthetic-owner';
const jobId = '00000000-0000-4000-8000-000000000001';
const childId = 'child-001';
const rejects = (fn, code, status = 400) => assert.throws(fn, error =>
  error instanceof SecurityContractError && error.code === code && error.status === status);
const generation = () => ({ name: 'Mira', age: '7', interests: 'moonlight', length: 'long', mode: 'long-surprise', childId });

test('security JSON boundary rejects non-plain objects, accessors and serialization hooks without executing them', () => {
  let executed = false;
  const accessor = { get unsafe() { executed = true; return 'private'; } };
  rejects(() => assertSafeJson(accessor), 'INVALID_JSON_PROPERTY');
  rejects(() => assertSafeJson({ toJSON() { executed = true; return {}; } }), 'INVALID_JSON_VALUE');
  rejects(() => assertSafeJson(Object.create({ uid })), 'INVALID_REQUEST_OBJECT');
  rejects(() => assertSafeJson({ value: new Date() }), 'INVALID_REQUEST_OBJECT');
  rejects(() => assertSafeJson([]), 'INVALID_REQUEST_OBJECT');
  rejects(() => assertSafeJson(null), 'INVALID_REQUEST_OBJECT');
  assert.equal(executed, false);
});

test('security JSON boundary rejects prototype pollution keys at every nesting position', () => {
  for (const key of ['__proto__', 'prototype', 'constructor']) {
    const value = JSON.parse(`{"familyMagic":{"members":[{"${key}":{"polluted":true}}]}}`);
    rejects(() => assertSafeJson(value), 'UNSAFE_REQUEST_KEY');
  }
  assert.equal(Object.prototype.polluted, undefined);
  const safe = Object.assign(Object.create(null), { name: 'أمل', preferences: { gentleOnly: true } });
  assert.equal(assertSafeJson(safe), safe);
});

test('security JSON boundary bounds UTF-8 bytes, depth, nodes, keys, lists and strings', () => {
  rejects(() => assertSafeJson({ text: '界'.repeat(4000) }), 'REQUEST_BYTES_EXCEEDED');
  rejects(() => assertSafeJson({ text: 'a'.repeat(10001) }), 'REQUEST_STRING_TOO_LONG');
  rejects(() => assertSafeJson({ items: Array(161).fill('a') }), 'REQUEST_ARRAY_TOO_LONG');
  rejects(() => assertSafeJson(Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`k${i}`, 'x']))), 'REQUEST_OBJECT_TOO_LARGE');
  rejects(() => assertSafeJson({ a: { b: {} } }, { maxDepth: 1 }), 'REQUEST_COMPLEXITY_EXCEEDED');
  rejects(() => assertSafeJson({ a: [1, 2] }, { maxNodes: 3 }), 'REQUEST_COMPLEXITY_EXCEEDED');
  rejects(() => assertSafeJson({}, { maxBytes: Infinity }), 'INVALID_VALIDATION_LIMIT');
  assert.deepEqual(assertSafeJson({ a: [null, true, 0, 'é'] }), { a: [null, true, 0, 'é'] });
});

test('security JSON boundary rejects cycles, sparse lists, functions and non-finite numbers', () => {
  const cycle = {}; cycle.loop = cycle;
  rejects(() => assertSafeJson(cycle), 'CYCLIC_REQUEST');
  rejects(() => assertSafeJson({ a: Array(3) }), 'INVALID_JSON_PROPERTY');
  for (const value of [Infinity, -Infinity, NaN]) rejects(() => assertSafeJson({ value }), 'INVALID_JSON_NUMBER');
  for (const value of [undefined, () => {}, 1n, Symbol('x')]) rejects(() => assertSafeJson({ value }), 'INVALID_JSON_VALUE');
  const hidden = {}; Object.defineProperty(hidden, 'key', { value: 'x' });
  rejects(() => assertSafeJson(hidden), 'INVALID_JSON_PROPERTY');
});

test('security document IDs reject traversal, coercion, aliasing, reserved prototype keys and malformed UUIDs', () => {
  for (const value of ['', '../child', 'a/b', 'a\\b', '%2e%2e', ' child', 'child ', 'a'.repeat(81), '__proto__', 'constructor', '__reserved__', 7, null]) {
    rejects(() => assertDocumentId(value), 'INVALID_CHILD_ID');
  }
  for (const value of ['-'.repeat(36), '0'.repeat(36), '00000000-0000-4000-0000-000000000001', { toString: () => jobId }, `${jobId}/extra`]) {
    rejects(() => assertDocumentId(value, 'job'), 'INVALID_JOB_ID');
  }
  assert.equal(assertDocumentId(childId), childId);
  assert.equal(assertDocumentId(jobId, 'job'), jobId);
});

test('security UID binding rejects request owner overrides and non-path-safe authenticated UIDs', () => {
  for (const value of ['', 'a/b', 'a\\b', 'a%2fb', '..', ' owner', 'a\n', 'x'.repeat(129), '__proto__', null]) {
    rejects(() => assertUid(value), 'INVALID_UID', 401);
  }
  for (const key of ['uid', 'userId', 'ownerUid']) {
    rejects(() => assertUidBinding({ [key]: 'another-owner' }, uid), 'UID_BINDING_MISMATCH', 403);
    assert.equal(assertUidBinding({ [key]: uid }, uid), uid);
  }
  assert.equal(assertUidBinding({}, uid), uid);
});

test('security child membership is exact and never authorizes by display name or another child', () => {
  const profile = { children: [{ id: childId, name: 'Mira' }] };
  assert.equal(assertOwnedChild(profile, childId), childId);
  for (const id of ['Mira', 'different-child']) rejects(() => assertOwnedChild(profile, id), 'CHILD_NOT_OWNED', 403);
  rejects(() => assertOwnedChild({ children: [] }, childId), 'CHILD_NOT_OWNED', 403);
  rejects(() => assertOwnedChild({}, childId), 'CHILD_NOT_OWNED', 403);
});

test('security generation supplements existing validators with strict booleans, nested types and bounded list items', () => {
  assert.deepEqual(validateGenerationBoundary(generation(), uid), { uid, childId });
  const cases = [
    { dreamKeywords: ['a'.repeat(81)] }, { dreamKeywords: Array(25).fill('x') },
    { globalInspiration: [{ setting: 'object' }] }, { sharedThemeKeywords: [false] },
    { recentRealms: ['x'.repeat(181)] }, { usedSeedIds: ['x'.repeat(121)] },
    { everlastingStory: 'true' }, { includeClassicTales: 0 },
    { accessibilityPreferences: { dyslexia: 'true' } },
    { accessibilityPreferences: { isPremium: true } },
    { safetyPreferences: { gentleOnly: 'false' } },
    { safetyPreferences: { avoidTopics: [3] } },
    { safetyPreferences: { avoidTopics: Array(13).fill('topic') } },
    { familyMagic: { enabled: 'yes' } }, { familyMagic: { familyMembers: [null] } },
    { familyMagic: { familyMembers: Array(9).fill({ name: 'Parent' }) } },
    { familyMagic: { childParticipants: [{ name: 'Sibling' }] } },
    { familyMagic: { comfortItems: Array(5).fill('toy') } },
  ];
  for (const data of cases) rejects(() => validateGenerationBoundary({ ...generation(), ...data }, uid), 'INVALID_REQUEST_FIELD');
  rejects(() => validateGenerationBoundary({ ...generation(), uid: 'other' }, uid), 'UID_BINDING_MISMATCH', 403);
  rejects(() => validateGenerationBoundary({ everlastingStory: true }, uid), 'CHILD_ID_REQUIRED');
  rejects(() => validateGenerationBoundary({ ...generation(), childId: 'child/001' }, uid), 'INVALID_CHILD_ID');
  rejects(() => validateGenerationBoundary({ ...generation(), idempotencyKey: { toString: () => 'fake' } }, uid), 'INVALID_JSON_VALUE');
});

test('security boundary preserves all twelve real locale payloads including Night-1 null heroState', () => {
  for (const language of ['en-GB', 'en-US', 'es', 'fr', 'pt', 'de', 'it', 'ja', 'zh-CN', 'ar', 'hi', 'ur']) {
    const payload = buildEverlastingApiPayload({ language, child: { id: childId, name: 'Mira', age: '7' },
      request: { chapterNumber: 1, coreDream: 'A moonlit library', currentWorld: 'Clouds' } });
    payload.heroState = null;
    payload.idempotencyKey = jobId;
    payload.safetyPreferences = { gentleOnly: true, avoidTopics: ['storms'] };
    assert.deepEqual(validateGenerationBoundary(payload, uid), { uid, childId });
    assert.equal(payload.language, language);
  }
});

test('security control requests accept only the exact four actions and never canonical patches or owner fields', () => {
  for (const action of ['pause', 'resume', 'reset', 'delete']) {
    assert.deepEqual(validateThreadControlRequest({ action }, uid, childId), { uid, childId, action });
  }
  for (const value of [{ action: 'patch' }, { action: 'reset', chapterCount: 0 }, { action: 'pause', uid }, {}, { action: ['pause'] }]) {
    rejects(() => validateThreadControlRequest(value, uid, childId), 'INVALID_THREAD_CONTROL');
  }
});

const oidcConfig = { audience: 'https://worker.example.run.app/internal/story-worker',
  serviceAccount: 'story-dispatcher@demo-project.iam.gserviceaccount.com' };
const internalRequest = () => ({ method: 'POST', headers: { authorization: 'Bearer synthetic.header.signature' } });

test('security internal OIDC requires explicit HTTPS configuration, POST, a single bounded bearer token', () => {
  const valid = internalOidcRequirements(internalRequest(), oidcConfig);
  assert.equal(valid.idToken, 'synthetic.header.signature');
  assert.equal(valid.audience, oidcConfig.audience);
  for (const config of [{}, { ...oidcConfig, audience: 'http://worker' }, { ...oidcConfig, audience: 'https://user:password@worker' },
    { ...oidcConfig, audience: 'https://worker/?token=x' }, { ...oidcConfig, serviceAccount: 'person@example.com' }]) {
    rejects(() => internalOidcRequirements(internalRequest(), config), 'INTERNAL_OIDC_CONFIG_INVALID', 503);
  }
  rejects(() => internalOidcRequirements({ ...internalRequest(), method: 'GET' }, oidcConfig), 'INTERNAL_OIDC_REQUEST_INVALID', 401);
  for (const authorization of [undefined, 'Bearer token', 'Bearer a.b.c trailing', 'Bearer  a.b.c', ['Bearer a.b.c'], 'Bearer ' + 'a'.repeat(8192) + '.b.c']) {
    rejects(() => internalOidcRequirements({ method: 'POST', headers: { authorization } }, oidcConfig), 'INTERNAL_OIDC_TOKEN_INVALID', 401);
  }
  rejects(() => internalOidcRequirements({ ...internalRequest(), rawHeaders: ['Authorization', 'Bearer a.b.c', 'authorization', 'Bearer d.e.f'] }, oidcConfig), 'INTERNAL_OIDC_REQUEST_INVALID', 401);
  rejects(() => internalOidcRequirements({ method: 'POST', headers: { 'x-cloudtasks-taskname': 'pretend-auth' } }, oidcConfig), 'INTERNAL_OIDC_TOKEN_INVALID', 401);
});

test('security verified OIDC claim contract rejects issuer, audience, caller, email verification and timing mismatches', () => {
  const requirements = internalOidcRequirements(internalRequest(), oidcConfig);
  const valid = { iss: 'https://accounts.google.com', aud: oidcConfig.audience,
    email: oidcConfig.serviceAccount, email_verified: true, sub: '123456789', iat: 990, exp: 1100 };
  assert.equal(assertVerifiedInternalClaims(valid, requirements, 1000), valid);
  for (const change of [{ iss: 'https://attacker' }, { aud: 'https://other-worker' }, { aud: [oidcConfig.audience] },
    { email_verified: 'true' }, { email_verified: false }, { email: 'other@demo-project.iam.gserviceaccount.com' },
    { sub: '' }, { sub: 'not-google-sub' }, { iat: 1061 }, { exp: 1000 }, { exp: '1100' }, { iat: 1100 }, { nbf: 1001 }]) {
    rejects(() => assertVerifiedInternalClaims({ ...valid, ...change }, requirements, 1000), 'INTERNAL_OIDC_CLAIMS_INVALID', 401);
  }
  assert.equal(assertVerifiedInternalClaims({ ...valid, iss: 'accounts.google.com' }, requirements, 1000).sub, valid.sub);
});

test('security structured alerts contain only safe enums and never attacker text, identity, IDs, story or tokens', () => {
  const secret = 'Alice uid=private-owner Bearer secret-token story=private';
  const fields = { code: 'UID_BINDING_MISMATCH', route: 'generate', status: 403, uid: secret, jobId, childId, token: secret, message: secret, payload: { secret } };
  const record = securityAlertRecord('security.owner_mismatch', fields, '2026-12-29T00:00:00.000Z');
  assert.deepEqual(record, { event: 'security.owner_mismatch', severity: 'WARNING', timestamp: '2026-12-29T00:00:00.000Z', code: 'UID_BINDING_MISMATCH', route: 'generate', status: 403 });
  const invalid = securityAlertRecord(secret, { code: secret, route: secret, status: secret }, secret);
  assert.deepEqual(invalid, { event: 'security.request_rejected', severity: 'WARNING' });
  assert.doesNotMatch(JSON.stringify([record, invalid]), /Alice|private|Bearer|secret-token|child-001|00000000/);
  assert.equal(securityAlertRecord('security.oidc_rejected', { code: 'INTERNAL_OIDC_CONFIG_INVALID' }).severity, 'ERROR');
});

test('EMULATED security rules execute owner isolation, canonical immutability, tombstones and valid profile saves', { timeout: 120000 }, async t => {
  // Always execute. Missing Java/JAR/dependencies is a test failure, never a skip
  // or a live fallback. Uses its own random-port demo project and process.
  const emulator = await startSecurityRulesEmulator(fs.readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'));
  const { environment, sdk, testing } = emulator;
  const { doc, getDoc, setDoc, updateDoc, deleteDoc, deleteField } = sdk;
  const { assertFails, assertSucceeds } = testing;
  const owner = environment.authenticatedContext(uid).firestore();
  const other = environment.authenticatedContext('synthetic-other').firestore();
  const anon = environment.unauthenticatedContext().firestore();
  const rootPath = `users/${uid}`;
  const threadPath = `${rootPath}/children/${childId}/everlastingThread/current`;
  const seed = async (target, data) => environment.withSecurityRulesDisabled(async context => setDoc(doc(context.firestore(), target), data));
  const child = { id: childId, name: 'Mira', age: '7', gender: 'girl', interests: ['moon', 'stars'],
    appearance: '', appearanceProfile: { skinTone: '', hairColor: '', hairStyle: '', eyes: '', glasses: 'no' },
    pet: '', bestFriend: '', favToy: '', includeClassicTales: true };
  try {
    await seed(rootPath, { email: 'synthetic@example.test', children: [child], monthlyRemaining: 3, isPremium: false, uid });
    await seed(threadPath, { childId, chapterCount: 7, coreCanon: { coreDream: 'Immutable dream' }, heroState: { powers: ['kindness'] }, paused: false });
    await seed('jobs/private-job', { uid, status: 'done', story: 'private story' });
    await t.test('owner reads profile, canonical thread and job; all other identities denied', async () => {
      for (const target of [rootPath, threadPath, 'jobs/private-job']) {
        assert.equal((await assertSucceeds(getDoc(doc(owner, target)))).exists(), true);
        for (const client of [other, anon]) await assertFails(getDoc(doc(client, target)));
      }
    });
    await t.test('owner cannot update, replace, delete, rewind or create canonical or child memory', async () => {
      for (const patch of [{ chapterCount: 0 }, { 'coreCanon.coreDream': 'forged' }, { heroState: { powers: ['forged'] } },
        { paused: true }, { pendingChapter: { chapterNumber: 99 } }, { recentChapters: [] }, { updatedAt: 999 }]) {
        await assertFails(updateDoc(doc(owner, threadPath), patch));
      }
      await assertFails(setDoc(doc(owner, threadPath), { chapterCount: 0 }));
      await assertFails(deleteDoc(doc(owner, threadPath)));
      await assertFails(setDoc(doc(owner, `${rootPath}/children/new-child/everlastingThread/current`), { chapterCount: 1 }));
      await assertFails(setDoc(doc(owner, `${rootPath}/children/${childId}`), { recentThemes: ['forged'] }));
      const current = (await getDoc(doc(owner, threadPath))).data();
      assert.equal(current.chapterCount, 7);
      assert.equal(current.coreCanon.coreDream, 'Immutable dream');
      assert.deepEqual(current.heroState.powers, ['kindness']);
    });
    await t.test('actual traced preference, child create/edit/delete, family and accessibility writes remain valid', async () => {
      await assertSucceeds(updateDoc(doc(owner, rootPath), { welcomeShown: true, language: 'ur', storyDialect: 'en-US', storyLocale: 'en-US', shareAnonymousThemes: true,
        includeClassicTales: false, storySensitivity: { gentleOnly: true, avoidTopics: ['storms'] } }));
      await assertSucceeds(setDoc(doc(owner, rootPath), { accessibility: { dyslexia: true, neuro: true, dyslexiaMode: true, neurodivergentMode: true } }, { merge: true }));
      const familyMagic = { enabled: true, familyMembers: [{ kind: 'adult', relationship: 'Parent', name: 'Alex' }],
        childParticipants: ['Mira'], comfortItems: ['bear'], favoriteCozyFeeling: 'Warmth', favoriteMagicalPlace: 'Library' };
      await assertSucceeds(setDoc(doc(owner, rootPath), { children: [child, { ...child, id: 'child-002', name: 'Ari' }] }, { merge: true }));
      await assertSucceeds(setDoc(doc(owner, rootPath), {
        children: Array.from({ length: 4 }, (_, index) => ({ ...child, id: `child-${index}`, familyMagic })),
        storySensitivity: { gentleOnly: true, avoidTopics: Array(12).fill('storms') },
        accessibility: { dyslexia: true, neuro: true, neurodivergent: true, dyslexiaMode: true, neurodivergentMode: true },
        welcomeShown: true, storyDialect: 'british', storyLocale: 'en-GB', language: 'ar',
        shareAnonymousThemes: true, includeClassicTales: false, library: [], streaks: {}, series: {},
        continuation: { childId, summary: 'Non-authoritative bookmark' },
      }, { merge: true }));
      await assertSucceeds(updateDoc(doc(owner, rootPath), { children: [{ ...child, name: 'Mira Renamed', familyMagic }],
        'streaks.Mira': null, 'series.Mira': null, library: [] }));
      await assertSucceeds(updateDoc(doc(owner, rootPath), { continuation: { childId, summary: 'Client hint only', chapterNumber: 8 } }));
      await assertSucceeds(updateDoc(doc(owner, rootPath), { continuation: deleteField() }));
      await assertSucceeds(updateDoc(doc(owner, rootPath), { children: [] }));
      const profile = (await getDoc(doc(owner, rootPath))).data();
      assert.equal(profile.monthlyRemaining, 3);
      assert.equal(profile.isPremium, false);
      assert.equal(profile.accessibility.neuro, true);
      assert.deepEqual(profile.children, []);
      assert.equal((await getDoc(doc(owner, threadPath))).data().chapterCount, 7);
    });
    await t.test('legacy invalid descriptive data does not block unrelated settings; literal dotted root keys are rejected', async () => {
      const legacyUid = 'synthetic-legacy';
      await seed(`users/${legacyUid}`, { children: [{ id: 'legacy', name: 'Old', legacyMetadata: true }],
        storySensitivity: 'legacy-value', monthlyRemaining: 2 });
      const client = environment.authenticatedContext(legacyUid).firestore();
      await assertSucceeds(updateDoc(doc(client, `users/${legacyUid}`), { language: 'ja', includeClassicTales: false }));
      await assertFails(setDoc(doc(client, `users/${legacyUid}`), { 'streaks.Old': null }, { merge: true }));
      assert.equal((await getDoc(doc(client, `users/${legacyUid}`))).data().monthlyRemaining, 2);
    });
    await t.test('profile create supports exact existing signup transport but forbids trial/paid grants', async () => {
      const signup = environment.authenticatedContext('synthetic-signup').firestore();
      await assertSucceeds(setDoc(doc(signup, 'users/synthetic-signup'), { email: 'signup@example.test', subscribed: false,
        children: [], language: null, storyDialect: 'british', storyLocale: 'en-GB', createdAt: '2026-12-29T00:00:00.000Z', welcomeShown: false }));
      for (const field of ['monthlyRemaining', 'storiesRemaining', 'starterCredits', 'bonusCredits', 'trial', 'isSubscribed', 'isPremium', 'subscriptionId', 'entitlements', 'deletionStatus', 'jobId', 'recovery', 'terminal']) {
        const id = `create-${field}`;
        const client = environment.authenticatedContext(id).firestore();
        await assertFails(setDoc(doc(client, `users/${id}`), { [field]: 1 }));
      }
      const client = environment.authenticatedContext('paid-signup').firestore();
      await assertFails(setDoc(doc(client, 'users/paid-signup'), { subscribed: true }));
      await assertFails(updateDoc(doc(signup, 'users/synthetic-signup'), { subscribed: true }));
      await assertFails(updateDoc(doc(signup, 'users/synthetic-signup'), { createdAt: 'forged' }));
    });
    await t.test('profile allowlist protects financial/ownership/recovery keys, deletions and unknown nested authority', async () => {
      for (const field of ['uid', 'monthlyRemaining', 'storiesRemaining', 'starterCredits', 'bonusCredits', 'extraStoryCredits', 'stagingTestCredits',
        'oneOffAvailable', 'isPremium', 'isSubscribed', 'subscribed', 'trial', 'subscriptionId', 'purchaseToken', 'entitlements',
        'accountDeletion', 'refundPending', 'acceptedResult', 'leaseUntil', 'terminalArchive', 'recovery', 'jobId']) {
        await assertFails(updateDoc(doc(owner, rootPath), { [field]: field === 'uid' ? 'other' : 999 }));
      }
      await assertFails(updateDoc(doc(owner, rootPath), { monthlyRemaining: deleteField() }));
      await assertFails(setDoc(doc(owner, rootPath), { language: 'fr' }));
      await assertFails(deleteDoc(doc(owner, rootPath)));
      await assertFails(updateDoc(doc(owner, rootPath), { children: [{ ...child, coreCanon: { coreDream: 'forged' } }] }));
      await assertFails(updateDoc(doc(owner, rootPath), { children: Array(5).fill(child) }));
      await assertFails(updateDoc(doc(owner, rootPath), { children: [{ ...child, id: '../escape' }] }));
      await assertFails(updateDoc(doc(owner, rootPath), { accessibility: { dyslexia: true, isPremium: true } }));
      await assertFails(updateDoc(doc(owner, rootPath), { includeClassicTales: 'true' }));
      await assertFails(updateDoc(doc(owner, rootPath), { storySensitivity: { gentleOnly: false, avoidTopics: Array(13).fill('x') } }));
      assert.equal((await getDoc(doc(owner, rootPath))).data().monthlyRemaining, 3);
    });
    await t.test('default deny locks jobs, entitlements, finance, recovery, terminal and all future metadata', async () => {
      const paths = ['jobs/private-job', 'jobs_staging/private-job', 'storyTerminalArchive/record', 'storyTerminalArchives/record', 'storyRecovery/record',
        'googlePlayEntitlements/record', 'googlePlayPurchaseTokens/record', 'googlePlayOrders/record', 'googlePlayReconciliation/record',
        'googlePlayRtdnRetries/record', 'googlePlayProviderActions/record', 'googlePlayVoidedCursors/record', 'financialLedger/record', 'creditRefunds/record', 'storyCreditIntents/record',
        'storyIdempotency/record', 'accountDeletions/other-user', 'generationLocks/record', 'userRateLimits/record', 'stripeEvents/record',
        'guestOneoffClaims/record', `${rootPath}/billing/ledger`, `${rootPath}/billing/subscription`,
        `${rootPath}/stagingBilling/subscription`, `${rootPath}/entitlements/record`, 'futureAuthority/record'];
      for (const target of paths) {
        if (target !== 'jobs/private-job') await seed(target, { uid, status: 'private' });
        for (const client of [owner, other, anon]) {
          await assertFails(setDoc(doc(client, target), { uid, forged: true }, { merge: true }));
          await assertFails(deleteDoc(doc(client, target)));
          if (target !== 'jobs/private-job' || client !== owner) await assertFails(getDoc(doc(client, target)));
        }
      }
      await seed('globalKeywords/moon', { count: 3 });
      await assertSucceeds(getDoc(doc(owner, 'globalKeywords/moon')));
      await assertFails(getDoc(doc(anon, 'globalKeywords/moon')));
      await assertFails(updateDoc(doc(owner, 'globalKeywords/moon'), { count: 99 }));
    });
    await t.test('account-deletion tombstone prevents both existing profile writes and profile resurrection', async () => {
      await seed(`accountDeletions/${uid}`, { status: 'retry_required' });
      await assertFails(updateDoc(doc(owner, rootPath), { language: 'ja' }));
      await environment.withSecurityRulesDisabled(async context => deleteDoc(doc(context.firestore(), rootPath)));
      await assertFails(setDoc(doc(owner, rootPath), { children: [], language: 'ja' }));
      await assertFails(deleteDoc(doc(owner, `accountDeletions/${uid}`)));
      await assertFails(setDoc(doc(owner, threadPath), { chapterCount: 0 }));
    });
  } finally {
    await emulator.cleanup();
  }
});
