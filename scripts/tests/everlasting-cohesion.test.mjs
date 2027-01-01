import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import { body, validationResult } from 'express-validator';
import * as engine from '../../public/modules/everlasting-engine.js';
import { createEverlastingValidators, validateEverlastingApiInput } from '../../services/everlasting-request.js';

const clone = value => JSON.parse(JSON.stringify(value));
const child = { id: 'cohesion-fixture', name: 'Dimitrie', age: 7, interests: ['magic'] };
const primaryWorld = 'The Lantern Kingdom';
const cast = [{ role: 'speaking companion', character: 'Pip the clockwork guide', motive: 'Recover the missing note for the kingdom clock.' }];
const originalCanon = { coreDream: 'being a magician', heroIdentity: 'Dimitrie, a magician', keyPowers: ['starlight magic'], coreItems: ['golden wand'], coreCompanions: ['Pip the clockwork guide'] };
const app = fs.readFileSync(new URL('../../public/app.js', import.meta.url), 'utf8');
const server = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
const route = server.slice(server.indexOf('  app.post(\n    "/generate",'));
const chain = route.match(/\n    (\[\n[\s\S]*?\n    \]),\n    async \(req, res\)/)?.[1];
assert.ok(chain, 'exercise the actual production generate validation chains');
const chains = vm.runInNewContext(chain, { body, createEverlastingValidators, isContentLanguage: () => true, isSupportedStoryLocale: () => true });
async function validateActual(payload) {
  const req = { body: clone(payload) };
  for (const middleware of chains) await middleware.run(req);
  assert.deepEqual(validationResult(req).array(), [], 'production field validators accept projection');
  assert.deepEqual(validateEverlastingApiInput(payload), { ok: true, errors: [] });
}
function fixture(night, from) {
  const to = `${primaryWorld} / gallery ${night}`;
  return {
    title: `Attempted retitle ${night}`,
    continuitySummary: `Because the repaired clock released note ${night}, Dimitrie opened the connected gallery and retained the golden wand.`,
    doorwayDiscovery: `The note in gallery ${night} points to the next clock door; who left its little drawing?`,
    usedSeed: { setting: `UNRELATED RANDOM REALM ${night}`, seedId: `cohesion-seed-${night}` },
    heroState: { chapterNumber: 99999, coreCanon: { coreDream: 'be a pirate instead', coreItems: ['silver wand'] }, powers: [`spell-${night}`], inventory: [`keepsake-${night}`], visitedRealms: [to] },
    dreamAdventure: { cohesion: { primaryWorld, route: [{ from, via: `clock door ${night}`, to }], supportingCast: cast, causalRule: `The repaired clock releases note ${night}, opening the next connected gallery.` } },
  };
}

test('Nights 1–36 use actual requests, validators, updates and JSON reload with causal world/cast/hooks and immutable canon', async () => {
  let thread = { coreCanon: originalCanon, title: 'Dimitrie and the Lantern Clock' };
  for (let night = 1; night <= 36; night++) {
    thread = engine.normalizeEverlastingThread(clone(thread), child);
    const nightlyWish = night === 1 ? originalCanon.coreDream : `Tonight I want to discover a singing bell number ${night}`;
    const request = engine.buildEndlessEverlastingRequest({ child, rawThread: thread, worldLabel: primaryWorld, dreamInput: nightlyWish });
    // The real app projects twice before sending; wish and directive must survive.
    const payload = engine.buildEverlastingApiPayload({ request: engine.buildEverlastingApiPayload({ request, child }), child });
    await validateActual(payload);
    assert.equal(payload.chapterNumber, night);
    assert.equal(payload.coreDream, originalCanon.coreDream);
    assert.deepEqual(payload.coreCanon, originalCanon);
    assert.equal(payload.customIdea, nightlyWish);
    assert.match(payload.seriesContext, /physically connected routes/);
    assert.match(payload.seriesContext, /hook BEFORE final ~200-word calm landing/);
    assert.match(payload.seriesContext, /Cast speak\/support/);
    assert.match(payload.seriesContext, /no unrequested real people\/siblings/);
    assert.ok(payload.seriesContext.includes(primaryWorld));
    assert.ok(payload.seriesContext.includes(cast[0].character));
    if (night > 1) {
      assert.match(payload.seriesContext, /expands, never replaces/);
      assert.equal(payload.heroState.activeCliffhanger, thread.lastCliffhanger);
      assert.ok(payload.seriesContext.includes(thread.lastCliffhanger));
      assert.equal(payload.currentWorld, `${primaryWorld} / gallery ${night - 1}`);
    }
    const result = fixture(night, payload.currentWorld);
    thread = clone(engine.updateEverlastingThreadFromResult({ previous: thread, request: payload, result, child }));
    assert.equal(thread.chapterCount, night);
    assert.equal(thread.heroState.chapterNumber, night);
    assert.deepEqual(thread.coreCanon, originalCanon);
    assert.equal(thread.title, 'Dimitrie and the Lantern Clock');
    assert.equal(thread.currentWorld, `${primaryWorld} / gallery ${night}`);
    assert.equal(thread.cohesion.primaryWorld, primaryWorld);
    assert.deepEqual(thread.cohesion.supportingCast, cast);
    assert.ok(thread.cohesion.route.length <= 8);
    assert.ok(thread.cohesion.causalRule.includes(`note ${night}`));
    assert.equal(thread.lastCliffhanger, result.doorwayDiscovery);
    assert.equal(thread.heroState.activeCliffhanger, result.doorwayDiscovery);
    assert.equal(thread.recentChapters.at(-1).doorwayDiscovery, result.doorwayDiscovery);
    assert.deepEqual(thread.recentChapters.map(chapter => chapter.chapterNumber), Array.from({ length: Math.min(5, night) }, (_, i) => Math.max(1, night - 4) + i));
    for (let history = 1; history <= night; history++) {
      assert.ok(thread.heroState.powers.includes(`spell-${history}`));
      assert.ok(thread.heroState.inventory.includes(`keepsake-${history}`));
      assert.ok(thread.heroState.visitedRealms.includes(`${primaryWorld} / gallery ${history}`));
      assert.ok(thread.usedSeedIds.includes(`cohesion-seed-${history}`));
    }
    assert.ok(thread.heroState.powers.includes('starlight magic'));
    assert.ok(thread.heroState.inventory.includes('golden wand'));
    assert.ok(thread.rollingSummary.includes(originalCanon.coreDream));
    assert.ok(thread.rollingSummary.includes('golden wand'));
    assert.ok(thread.currentWorld.length <= 120 && payload.seriesContext.length <= 700 && thread.rollingSummary.length <= 1200);
    assert.ok(Buffer.byteLength(JSON.stringify(payload)) <= engine.EVERLASTING_LIMITS.requestBytes);
    assert.ok(payload.heroState.powers.length <= 8 && payload.heroState.inventory.length <= 8 && payload.usedSeedIds.length <= 32);
    assert.deepEqual(engine.updateEverlastingThreadFromResult({ previous: thread, request: payload, result, child }), thread, 'duplicate cannot mutate state');
  }
});

test('exact magician, horse, astronaut and unknown wish identity survives later wishes and model canon drift', () => {
  for (const dream of ['being a magician', 'being a horse', 'being an astronaut', 'I want to be a luminous zibble who folds moon ribbons']) {
    let thread;
    const first = engine.buildEndlessEverlastingRequest({ child, rawThread: thread, dreamInput: dream, worldLabel: primaryWorld });
    assert.equal(first.coreDream, dream);
    assert.equal(first.customIdea, dream);
    thread = engine.updateEverlastingThreadFromResult({ previous: thread, request: first, result: { ...fixture(1, primaryWorld), heroState: { powers: ['dream power'], inventory: ['dream tool'] } }, child });
    const next = engine.buildEndlessEverlastingRequest({ child, rawThread: clone(thread), worldLabel: 'An unrelated world', dreamInput: 'Tonight I want a new silver bridge' });
    assert.equal(next.coreDream, dream);
    assert.equal(next.customIdea, 'Tonight I want a new silver bridge');
    assert.equal(next.currentWorld, `${primaryWorld} / gallery 1`);
    assert.match(next._seriesContext, /expands, never replaces/);
    const continued = engine.buildEndlessEverlastingRequest({ child, rawThread: clone(thread), dreamInput: thread.coreDream });
    assert.equal(continued.customIdea, dream);
    assert.doesNotMatch(continued._seriesContext, /expands, never replaces/);
  }
});

test('random usedSeed setting cannot move the world, but connected expedition metadata can', () => {
  const previous = engine.normalizeEverlastingThread({ chapterCount: 1, coreCanon: originalCanon, currentWorld: primaryWorld, cohesion: { primaryWorld, supportingCast: cast }, lastCliffhanger: 'The clock points towards a sheltered bridge.' }, child);
  const request = engine.buildEndlessEverlastingRequest({ child, rawThread: previous });
  const noMetadata = engine.updateEverlastingThreadFromResult({ previous, request, result: { title: 'new', usedSeed: { setting: 'Mars' }, doorwayDiscovery: 'An actual new clue.' }, child });
  assert.equal(noMetadata.currentWorld, primaryWorld);
  assert.equal(noMetadata.lastCliffhanger, 'An actual new clue.');
  const unrelated = fixture(2, 'Unrelated Mars');
  unrelated.dreamAdventure.cohesion.primaryWorld = 'Mars';
  const rejected = engine.updateEverlastingThreadFromResult({ previous, request, result: unrelated, child });
  assert.equal(rejected.currentWorld, primaryWorld);
  assert.equal(rejected.cohesion.primaryWorld, primaryWorld);
  const connected = engine.updateEverlastingThreadFromResult({ previous, request, result: fixture(2, primaryWorld), child });
  assert.equal(connected.currentWorld, `${primaryWorld} / gallery 2`);
});

test('selected speaking companion/motive remains durable across sparse results and reload', () => {
  const firstRequest = engine.buildEndlessEverlastingRequest({ child, dreamInput: 'being an astronaut', worldLabel: primaryWorld });
  let thread = engine.updateEverlastingThreadFromResult({ request: firstRequest, result: fixture(1, primaryWorld), child });
  assert.deepEqual(thread.coreCanon.coreCompanions, [cast[0].character]);
  assert.deepEqual(thread.cohesion.supportingCast, cast);
  for (let night = 2; night <= 8; night++) {
    const request = engine.buildEndlessEverlastingRequest({ child, rawThread: clone(thread) });
    assert.ok(request._recurringCharacters.includes(cast[0].character));
    const payload = engine.buildEverlastingApiPayload({ request, child });
    assert.ok(payload.coreCanon.coreCompanions.includes(cast[0].character));
    assert.ok(payload.seriesContext.includes(cast[0].character));
    thread = clone(engine.updateEverlastingThreadFromResult({ previous: thread, request: payload, result: { doorwayDiscovery: `New clue ${night}`, usedSeed: { setting: `Random ${night}` } }, child }));
    assert.deepEqual(thread.cohesion.supportingCast, cast);
  }
});

test('authoritative reconciliation preserves old canon, title, full ledger, primary world and chosen cast', () => {
  const previous = engine.normalizeEverlastingThread({ chapterCount: 1, childId: child.id, coreCanon: originalCanon, currentWorld: primaryWorld, title: 'Original title', cohesion: { primaryWorld, supportingCast: cast }, heroState: { powers: ['original power'], inventory: ['original item'], usedSeedIds: ['old seed'] } }, child);
  const request = engine.buildEndlessEverlastingRequest({ child, rawThread: previous });
  const result = fixture(2, primaryWorld);
  result.everlastingThread = { childId: child.id, chapterCount: 2, coreCanon: { coreDream: 'totally new canon', heroIdentity: 'Another person', keyPowers: ['replacement power'], coreItems: ['silver wand'], coreCompanions: ['New unselected companion'] }, heroState: { powers: ['server power'], inventory: ['server item'] }, title: 'Retitled', currentWorld: 'Random server planet', cohesion: { primaryWorld: 'Random server planet', supportingCast: [{ role: 'companion', character: cast[0].character, motive: 'Replacement motive' }] } };
  const next = clone(engine.updateEverlastingThreadFromResult({ previous, request, result, child }));
  assert.deepEqual(next.coreCanon, originalCanon);
  assert.equal(next.title, 'Original title');
  assert.equal(next.currentWorld, `${primaryWorld} / gallery 2`);
  assert.equal(next.cohesion.primaryWorld, primaryWorld);
  assert.deepEqual(next.cohesion.supportingCast, cast);
  assert.ok(next.heroState.powers.includes('original power') && next.heroState.powers.includes('server power'));
  assert.ok(next.heroState.inventory.includes('original item') && next.heroState.inventory.includes('server item'));
  assert.ok(next.usedSeedIds.includes('old seed'));
  assert.deepEqual(engine.updateEverlastingThreadFromResult({ previous: next, result: { everlastingThread: { ...result.everlastingThread, childId: 'other-child' } }, child }), next);
});

test('job status authoritative thread alone carries string-route geography, selected cast and the actual hook', () => {
  const firstRequest = engine.buildEndlessEverlastingRequest({ child, dreamInput: 'being a magician', worldLabel: primaryWorld });
  const previous = engine.updateEverlastingThreadFromResult({ request: firstRequest, result: fixture(1, primaryWorld), child });
  const route = [previous.currentWorld, `${primaryWorld} / bridge`, `${primaryWorld} / village`];
  const authoritative = { ...clone(previous), chapterCount: 2, heroState: { ...previous.heroState, chapterNumber: 2, activeCliffhanger: 'Which village window drew the star?' }, currentWorld: route.at(-1), lastCliffhanger: 'Which village window drew the star?', cohesion: { ...previous.cohesion, route, causalRule: 'The gallery note maps the sheltered bridge to the village.' } };
  const request = engine.buildEndlessEverlastingRequest({ child, rawThread: clone(previous) });
  const next = clone(engine.updateEverlastingThreadFromResult({ previous, request, result: { everlastingThread: authoritative }, child }));
  assert.equal(next.currentWorld, route.at(-1));
  assert.equal(next.cohesion.primaryWorld, primaryWorld);
  assert.deepEqual(next.cohesion.supportingCast, cast);
  assert.equal(next.lastCliffhanger, authoritative.lastCliffhanger);
  assert.equal(next.heroState.activeCliffhanger, authoritative.lastCliffhanger);
  const continued = engine.buildEndlessEverlastingRequest({ child, rawThread: next });
  assert.ok(continued._seriesContext.includes(primaryWorld));
  assert.ok(continued._seriesContext.includes(cast[0].character));
});

test('worst-case Unicode payload retains exact canon/nightly wish and fits all existing bounds after app double projection', async () => {
  const glyph = '魔';
  const canon = { coreDream: glyph.repeat(240), heroIdentity: glyph.repeat(80), keyPowers: Array.from({ length: 4 }, (_, i) => `${i}${glyph.repeat(47)}`), coreItems: Array.from({ length: 4 }, (_, i) => `I${i}${glyph.repeat(46)}`), coreCompanions: Array.from({ length: 4 }, (_, i) => `C${i}${glyph.repeat(46)}`) };
  const raw = { chapterCount: 35, coreCanon: canon, currentWorld: glyph.repeat(180), cohesion: { primaryWorld: glyph.repeat(120), supportingCast: Array.from({ length: 4 }, (_, i) => ({ character: canon.coreCompanions[i], role: glyph.repeat(32), motive: glyph.repeat(96) })), route: Array.from({ length: 8 }, (_, i) => `${i}${glyph.repeat(120)}`), causalRule: glyph.repeat(180) }, heroState: { powers: Array.from({ length: 1000 }, (_, i) => `${i}${glyph.repeat(180)}`), inventory: Array.from({ length: 1000 }, (_, i) => `${i}${glyph.repeat(180)}`), visitedRealms: Array.from({ length: 100 }, (_, i) => `${i}${glyph.repeat(180)}`) }, recentChapters: Array.from({ length: 5 }, (_, i) => ({ chapterNumber: 31 + i, summary: glyph.repeat(120), doorwayDiscovery: glyph.repeat(120), setting: glyph.repeat(80) })), usedSeedIds: Array.from({ length: 1000 }, (_, i) => `${i}${glyph.repeat(120)}`), lastCliffhanger: glyph.repeat(240) };
  const request = engine.buildEndlessEverlastingRequest({ child, rawThread: clone(raw), dreamInput: `New wish ${glyph.repeat(180)}` });
  const payload = { ...engine.buildEverlastingApiPayload({ request: engine.buildEverlastingApiPayload({ request, child, language: 'ja' }), child, language: 'ja' }), idempotencyKey: '00000000-0000-4000-8000-000000000036', bedtimeHour: 20, safetyPreferences: { gentleOnly: true, avoidTopics: Array.from({ length: 12 }, (_, i) => `${i}${glyph.repeat(38)}`) } };
  await validateActual(payload);
  assert.deepEqual(payload.coreCanon, canon);
  assert.equal(payload.customIdea, request.customIdea);
  assert.ok(payload.currentWorld.length <= 120 && payload.seriesContext.length <= 700 && payload.rollingSummary.length <= 1200);
  assert.ok(Buffer.byteLength(JSON.stringify(payload)) < 10 * 1024);
  assert.match(payload.seriesContext, /physically connected|Physically connected/);
  assert.match(payload.seriesContext, /hook BEFORE final ~200-word calm landing/);
  assert.equal(raw.heroState.powers.length, 1000);
});

test('read-only app flow preserves setup, selected-child continuation, long-surprise forwarding, exclusions and persistence', () => {
  const start = app.slice(app.indexOf('window.startEverlastingStory ='), app.indexOf('window.confirmEverlastingSetup ='));
  assert.match(start, /buildEndlessEverlastingRequest/);
  assert.match(start, /dreamInput: interest/);
  assert.match(start, /handleGenerate\(request\)/);
  const continuation = app.slice(app.indexOf('function continueLastStory()'), app.indexOf('function childIdForName'));
  assert.match(continuation, /saved\?\.childId === selectedChild\.id/);
  assert.match(continuation, /rawThread: thread/);
  assert.match(continuation, /dreamInput: thread\.coreDream/);
  assert.match(continuation, /handleGenerate\(buildEndlessEverlastingRequest/);
  assert.match(app, /hotStory && mode !== "sleepy" && !hasSensitivityPreferences && input\?\.everlastingStory !== true/);
  assert.match(app, /const globalIdeas = input\?\.everlastingStory === true \? \[\]/);
  assert.match(app, /mode === "long-surprise" && input\?\.everlastingStory === true/);
  assert.match(app, /payload = buildEverlastingApiPayload\(\{ request: input/);
  assert.match(app, /buildEverlastingApiPayload\(\{ request: payload/);
  assert.match(app, /updateEverlastingThreadFromResult\(\{[\s\S]*?request: payload,[\s\S]*?result: data/);
  assert.match(app, /saveEverlastingThread\(payload\.childId, nextThread, \{ authoritative: Boolean\(data\.everlastingThread\) \}\)/);
  assert.match(app, /pending\.request\?\.everlastingStory/);
  assert.doesNotMatch(app, /payload\.heroState = input\.heroState \|\| null/);
});
