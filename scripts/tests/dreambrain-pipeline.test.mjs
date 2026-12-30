import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
import { buildDreamAdventure, DREAMBRAIN_POLICY_VERSION } from '../../public/modules/dreambrain.js';
import { normalizeStoryResult } from '../../services/ai-service.js';
import { normalizeCritic } from '../../services/story-quality-passes.js';

const inputs = { name: 'Dimitrie', age: 7, language: 'en-GB', everlastingStory: true, coreDream: 'being a wizard', chapterNumber: 1 };
const concept = { category: 'mythic-quests', tags: ['wizard'], conceptId: 'a'.repeat(64) };
function draft(adventure = buildDreamAdventure({ customDream: inputs.coreDream, age: 7, random: () => 0 })) {
  return { title: 'Dimitrie and the Dragon Challenge',
    storyBible: { protagonistWant: 'Win the dragon challenge', protagonistNeed: 'Observe before casting', actTwoFlaw: 'An early spell misses the clue', worldRule: 'A shield works three times', immutableTraits: ['wizard', 'blue cloak'] },
    beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'doubt to determination', obstacleOrReversal: 'the route changes', sensoryDetail: 'stone hums' })),
    sections: Array.from({ length: 5 }, (_, scene) => `Dimitrie tested the shield and chose a better route because the dragon guarded the gate. ${Array.from({ length: 145 }, (_, i) => `detail-${scene}-${i}`).join(' ')}. The quest was won, and he returned home to sleep.`),
    continuitySummary: 'Dimitrie solved the dragon challenge with a clever spell.', doorwayDiscovery: 'A star-map promises another adventure tomorrow.',
    usedSeed: { seedId: adventure.seedId, category: adventure.category, setting: adventure.setting }, dreamAdventure: adventure, storyPolicyVersion: DREAMBRAIN_POLICY_VERSION };
}
function setup({ ownerConsent = false, selected = false, failReuse = false } = {}) {
  const calls = { read: 0, recycle: [], reuse: [], generated: [], critics: [] };
  const adventure = selected ? buildDreamAdventure({ recycledConcepts: [concept], random: () => 0 }) : buildDreamAdventure({ customDream: inputs.coreDream, random: () => 0 });
  const h = createPipelineContext({
    createGlobalDreamVault: () => ({ read: async () => { calls.read++; return [concept]; }, recycle: async value => { calls.recycle.push(value); }, recordReuse: async (...value) => { calls.reuse.push(value); if (failReuse) throw Error('OPTIONAL_STORAGE_FAILED'); } }),
    generateGeminiStory: async ({ runtimeContext }) => { calls.generated.push(runtimeContext.storyInputs); return draft(adventure); },
    applyPostProcessing: async ({ story }) => ({ story }),
    scoreFinalStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
    criticStory: async value => { calls.critics.push(value); return normalizeCritic({ stakes: 9, pacing: 9, emotionalPayoff: 9, dialogue: 9, originality: 9 }); },
  });
  const db = { collection: name => ({ doc: uid => ({ get: async () => { assert.equal(name, 'users'); assert.equal(uid, 'owner'); return { exists: true, data: () => ({ shareAnonymousThemes: ownerConsent }) }; } }) }) };
  return { h, calls, db };
}
for (const [requestConsent, ownerConsent, expected] of [[false, true, 0], [true, false, 0], [true, true, 1]]) {
  test(`vault sharing requires request=${requestConsent} and current owner=${ownerConsent} consent`, async () => {
    const { h, calls, db } = setup({ ownerConsent });
    const result = await h.run({ ...inputs, sharedThemeConsent: requestConsent, verifiedDreamConcepts: [{ poisoned: 'client-data' }], safetyPreferences: { gentleOnly: false, avoidTopics: ['spiders'] } }, { db, uid: 'owner', jobId: 'private-job' });
    assert.equal(calls.recycle.length, expected);
    assert.equal(calls.read, 1);
    assert.deepEqual(calls.generated[0].verifiedDreamConcepts, [concept]);
    assert.equal(calls.generated[0].verifiedDreamConcepts.some(v => v.poisoned), false);
    assert.equal(result.storyPolicyVersion, DREAMBRAIN_POLICY_VERSION);
    assert.equal(calls.critics[0].requestContext.loreAnchor.sourceUrl, result.dreamAdventure.lore.sourceUrl);
    assert.deepEqual(calls.critics[0].requestContext.safetyPreferences.avoidTopics, ['spiders']);
    if (expected) { assert.equal(calls.recycle[0].rawDream, inputs.coreDream); assert.equal(calls.recycle[0].privateJobRef, 'private-job'); assert.ok(calls.recycle[0].identifiers.includes('owner')); }
  });
}
test('only a selected recycled concept gets reuse accounting; optional storage failure cannot discard accepted story', async () => {
  for (const selected of [false, true]) {
    const { h, calls, db } = setup({ selected, failReuse: true });
    const result = await h.run(inputs, { db, uid: 'owner', jobId: 'private-job' });
    assert.equal(result.qualityScore, 8);
    assert.equal(calls.reuse.length, selected ? 1 : 0);
    if (selected) assert.deepEqual(JSON.parse(JSON.stringify(calls.reuse[0])), [[concept], 'private-job']);
  }
});
test('Everlasting normalization rejects a missing real hook and ignores model policy/seed replacement', () => {
  const adventure = buildDreamAdventure({ customDream: inputs.coreDream, random: () => 0 });
  const value = draft(adventure);
  assert.throws(() => normalizeStoryResult({ ...value, doorwayDiscovery: '' }, { ...inputs, dreamAdventure: adventure }), /STORY_OUTPUT_INVALID/);
  const result = normalizeStoryResult({ ...value, storyPolicyVersion: 'old-policy', usedSeed: { ...value.usedSeed, seedId: 'model-replacement', category: 'old' } }, { ...inputs, dreamAdventure: adventure });
  assert.equal(result.storyPolicyVersion, DREAMBRAIN_POLICY_VERSION);
  assert.equal(result.usedSeed.seedId, adventure.seedId);
  assert.equal(result.usedSeed.category, adventure.category);
});
test('active server uses Dreambrain, never the old framework system prompt or blanket Family softness', () => {
  const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /getLockedSystemPrompt|STORY_SYSTEM_PROMPT/);
  assert.doesNotMatch(source, /applyBedtimeSoftness\(/);
  assert.match(source, /systemPrompt: DREAMBRAIN_SYSTEM_PROMPT/);
});
