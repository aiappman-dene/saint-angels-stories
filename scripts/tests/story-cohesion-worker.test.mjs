import test from 'node:test';
import assert from 'node:assert/strict';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
import { normalizeCritic } from '../../services/story-quality-passes.js';

// Synthetic fixtures isolate real worker routing/retry contracts, not literary quality.
const cohesion = {
  primaryWorld: 'a pirate voyage to one living dinosaur island',
  route: ['the galleon deck', 'the island lagoon', 'the fern valley'],
  supportingCast: [{ role: 'navigator', character: 'Captain Rowan', motive: 'bring the stranded crew home' }],
  causalRule: 'Each child decision changes the route to the same rescue goal.',
};
const hook = 'The recovered chart reveals a sheltered cove beyond the fern valley.';
const draft = (bad = false) => ({
  title: 'Lina and the Lost-Island Rescue',
  sections: Array.from({ length: 5 }, (_, scene) => [
    bad
      ? 'Lina stood alone in the empty theatre with a pirate bandana, wooden dinosaur bones and a humming porcelain teacup.'
      : 'Lina steered the galleon to the lagoon, followed Captain Rowan into the fern valley and chose a route to rescue the stranded crew.',
    Array.from({ length: 155 }, (_, i) => `fixture-${scene}-${i}`).join(' '),
    scene === 3 ? hook : scene === 4 ? 'The rescued crew rested at anchor while Lina fell asleep safely.' : 'Her decision changed the next route.',
  ].join(' ')),
  storyBible: { protagonistWant: 'Rescue the island crew', protagonistNeed: 'Trust careful navigation', actTwoFlaw: 'Rushing misses the tide', worldRule: 'The same tide connects the lagoon and valley', immutableTraits: ['child captain', 'observant voice'] },
  beatSheet: Array.from({ length: 6 }, (_, scene) => ({ scene: scene + 1, emotionalChange: 'uncertainty to resolve', obstacleOrReversal: 'the lagoon tide changes the rescue route', sensoryDetail: 'salt wind moves the sail' })),
  usedSeed: { seedId: 'cohesive-pirate-fixture', category: 'pirates-historical-legends', setting: cohesion.primaryWorld },
  dreamAdventure: { cohesion, lore: { kind: 'history', fact: 'Queen Anne’s Revenge grounded near Beaufort in June 1718.' } },
  doorwayDiscovery: hook, continuitySummary: 'Lina rescued the crew by navigating the lagoon.',
  heroState: { chapterNumber: 1, powers: ['navigation'], inventory: ['chart'] },
});
const inputs = { name: 'Lina', age: 8, language: 'en-GB', everlastingStory: true, coreDream: 'sailing with pirates to living dinosaurs', currentWorld: 'untrusted old room', chapterNumber: 1 };
const judged = (score, critique) => normalizeCritic({ stakes: score, pacing: score, emotionalPayoff: score, dialogue: score, originality: score, weakestScenes: score < 7 ? [2, 3] : [], specificCritique: critique });
const passing = judged(9, 'One connected rescue journey with an earned victory and settled landing.');
const base = { applyPostProcessing: async ({ story }) => ({ story }), scoreFinalStoryQuality: () => ({ score: 9, passed: true, reasons: [] }) };

test('actual worker critic receives selected world, causal route, introduced cast and exact persisted hook', async () => {
  let calls = 0;
  const h = createPipelineContext({ ...base, generateGeminiStory: async () => draft(), criticStory: async ({ requestContext }) => {
    calls += 1;
    assert.deepEqual(JSON.parse(JSON.stringify(requestContext.cohesion)), cohesion);
    assert.equal(requestContext.currentWorld, cohesion.primaryWorld);
    assert.equal(requestContext.doorwayDiscovery, hook);
    assert.equal(requestContext.age, 8);
    assert.equal(requestContext.dreamAdventure.cohesion.primaryWorld, cohesion.primaryWorld);
    return passing;
  } });
  const result = await h.run(inputs);
  assert.equal(calls, 1); assert.equal(result.doorwayDiscovery, hook); assert.equal(result.criticScores.passed, true);
});

test('prop-soup cannot bypass independent rejection with a nine local score; targeted repair preserves the world and hook', async () => {
  const requests = []; let judges = 0;
  const h = createPipelineContext({ ...base, generateGeminiStory: async ({ runtimeContext }) => {
    requests.push(JSON.parse(JSON.stringify(runtimeContext.storyInputs)));
    return draft(requests.length === 1);
  }, criticStory: async ({ story }) => {
    judges += 1;
    return story.includes('humming porcelain teacup')
      ? judged(4, 'Scenes 2 and 3 replace the rescue journey with disconnected theatre props; travel to the lagoon and valley instead.')
      : passing;
  } });
  const result = await h.run(inputs);
  assert.equal(requests.length, 2); assert.equal(judges, 2);
  assert.equal(requests[1].qualityRepair.repairKind, 'critic');
  assert.deepEqual(requests[1].qualityRepair.rewriteScenes, [2, 3]);
  assert.deepEqual(requests[1].qualityRepair.dreamAdventure.cohesion, cohesion);
  assert.equal(requests[1].qualityRepair.doorwayDiscovery, hook);
  assert.doesNotMatch(result.story, /humming porcelain teacup/);
});

test('repeated disconnected draft fails closed rather than returning an unapproved high local score', async () => {
  let judges = 0;
  const h = createPipelineContext({ ...base, generateGeminiStory: async () => draft(true), criticStory: async () => {
    judges += 1; return judged(4, 'The child never leaves an unrelated static room and no companion is introduced.');
  } });
  await assert.rejects(h.run(inputs), { code: 'QUALITY_GATE_FAILED' });
  assert.equal(judges, 2);
});
