import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import { generateStory, STORY_SEED_DIMENSIONS } from '../../services/ai-service.js';
import { createNarrativeBlueprint, formatNarrativeBlueprint } from '../../services/narrative-engine.js';
import { measureChildAgency, assessNarrativeQuality } from '../../services/story-narrative-quality.js';
import { criticStory, normalizeCritic, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
import { requestedStoryCompanions } from '../../services/localized-story-quality.js';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');

// These tests verify actual contracts and wiring, not model-written story quality.
// Both transport and credential discovery fail closed even if interception breaks.
test.beforeEach(t => {
  t.mock.method(globalThis, 'fetch', () => { throw new Error('NETWORK_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw new Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw new Error('ADC_DISCOVERY_FORBIDDEN'); });
  const previousProject = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'offline-adventure-regression';
  t.after(() => previousProject === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = previousProject);
});
const fixture = () => ({
  title: 'Dimitrie and the Dragon Tournament',
  storyBible: { protagonistWant: 'Earn the gold through a dragon challenge', protagonistNeed: 'Trust a revised strategy', actTwoFlaw: 'A rushed spell misses its target', worldRule: 'Each flight spell lasts three breaths', immutableTraits: ['child wizard', 'brass wand'] },
  beatSheet: Array.from({ length: 6 }, (_, i) => ({ scene: i + 1, emotionalChange: 'uncertainty to determination', obstacleOrReversal: `tournament challenge ${i + 1}`, sensoryDetail: 'a silver castle' })),
  sections: [
    'Dimitrie cast a flight spell beside the castle. A dragon guarded the treasure. The first challenge required a thoughtful route.',
    'Dimitrie dodged a flying hoop, but the spell ended early. He steered towards the tower, so the landing became possible. The rival watched from below.',
    'Dimitrie summoned a shield instead of another flight. This meant the obstacle could become a stepping stone. The dragon offered a harder contest.',
    'Dimitrie outsmarted the final challenge because the shield reflected the target. That allowed the last hoop to settle. The castle banner rose above the finish.',
    'Dimitrie earned the gold and won the tournament. "I did it my own way," he said. At home the prize rested beside his bed, and he fell asleep.',
  ].map((section, i) => `${section} ${Array.from({ length: 150 }, (_, j) => `fixture-${i}-${j}`).join(' ')}.`),
  continuitySummary: 'Dimitrie used limited magic and a revised strategy to earn the gold.',
  doorwayDiscovery: 'A cloud gate awaits another night.',
  heroState: { chapterNumber: 1, powers: ['flight spell'], inventory: ['brass wand'] },
  usedSeed: { seedId: 'offline-adventure', category: 'magic', setting: 'Silver Castle', mechanic: 'limited flight', problem: 'dragon challenge', resolution: 'earned gold', sidekick: 'none', hook: 'win through skill', sensoryDetail: 'silver towers', plotFingerprint: 'offline-adventure-fingerprint' },
});
function interceptModels(t, handler) {
  const prototype = Object.getPrototypeOf(new GoogleGenAI({ apiKey: 'offline-never-sent' }).models);
  t.mock.method(prototype, 'generateContentInternal', handler);
  t.mock.method(prototype, 'generateContentWithContinuation', () => { throw new Error('CONTINUATION_FORBIDDEN'); });
}
const cases = [
  { label: 'Quick Dream wizard and dragon', mode: 'medium-surprise', customIdea: 'being a wizard, facing a dragon and winning gold' },
  { label: 'Magic Adventure celebrated knight', mode: 'long-surprise', customIdea: 'being a famous knight who earns a golden crown' },
  { label: 'Sleepy Story keeps its magic', mode: 'short-surprise', customIdea: 'flying as a wizard to win a dragon challenge', dyslexiaMode: true, neurodivergentMode: true },
  { label: 'Family adventure preserves authorised Sophia', mode: 'family-magic', customIdea: 'winning gold in a magical tournament', requestedCompanions: ['Sophia'] },
  { label: 'Everlasting retains its original quest', mode: 'long-surprise', everlastingStory: true, coreDream: 'being a wizard and earning a dragon treasure', chapterNumber: 1 },
  { label: 'standalone child wish is primary', mode: 'medium-surprise', childWish: 'being a knight and winning a dragon contest' },
];
for (const scenario of cases) {
  test(`${scenario.label}: requested quest drives planning, writer and bounded repair`, async t => {
    const requests = []; const draft = fixture();
    interceptModels(t, async request => {
      requests.push(request);
      return { text: JSON.stringify(requests.length === 1 ? { storyBible: draft.storyBible, beatSheet: draft.beatSheet } : draft) };
    });
    const inputs = { name: 'Dimitrie', age: 7, language: 'en-GB', interests: ['football'], ...scenario };
    const dream = inputs.coreDream || inputs.customIdea || inputs.childWish;
    const result = await generateStory({ runtimeContext: { storyInputs: inputs } });
    assert.equal(requests.length, 2, 'no extra model pass');
    const [plan, writer] = requests;
    assert.equal(plan.model, STORY_HELPER_MODEL);
    for (const request of requests) assert.equal(request.config.maxOutputTokens, 4096);
    for (const request of [plan, writer]) {
      assert.ok(request.contents.includes(dream));
      assert.match(request.contents, /SECONDARY SEED TEXTURE ONLY/);
    }
    assert.match(plan.contents, /ADVENTURE PROMISE/);
    assert.match(writer.config.systemInstruction, /win near the three-quarter point, then use the final quarter/);
    assert.match(writer.config.systemInstruction, /75% vivid adventure and an approximately 200-word calm wind-down/);
    assert.match(writer.config.systemInstruction, /discovery BEFORE the calm wind-down/);
    assert.match(writer.config.systemInstruction, /end with rest, not another hook/);
    assert.match(writer.config.systemInstruction, /not babyish or sugary/);
    assert.match(writer.config.systemInstruction, /non-injuring victory/);
    assert.match(writer.contents, /Mandatory adventure for Dimitrie/);
    assert.match(writer.contents, /never replace it with an unrelated repair puzzle/);
    for (const request of [plan, writer]) {
      assert.match(request.contents, /Permitted genre-native fictional living cast:/);
      assert.match(request.contents, /Introduce each chosen character by name, role and motive before acting/);
      assert.match(request.contents, /Never invent an unrequested sibling, real person or rescuer/);
      assert.match(request.contents, /Explicit solo=false overrides accompanying helpers; parent exclusions override all cast/);
      assert.match(request.contents, /The child remains the decisive solver/);
      assert.ok(request.contents.includes(`Requested companions: ${JSON.stringify(scenario.requestedCompanions || [])}.`));
    }
    if (scenario.neurodivergentMode) {
      assert.match(writer.config.systemInstruction, /NEURODIVERGENT MODE/);
      assert.match(writer.config.systemInstruction, /DYSLEXIA MODE/);
    }
    if (scenario.requestedCompanions) assert.ok(plan.contents.includes('Sophia'));
    const repaired = await generateStory({ runtimeContext: { storyInputs: { ...inputs, qualityRepair: { ...result, rewriteScenes: [3], repairKind: 'critic' }, qualityGateFeedback: 'Strengthen the magical reversal.' } } });
    assert.equal(requests.length, 3, 'repair does not replan');
    assert.match(requests[2].config.systemInstruction, /ADVENTURE PROMISE/);
    assert.ok(requests[2].config.systemInstruction.includes(dream));
    assert.equal(requests[2].config.maxOutputTokens, 4096);
    assert.deepEqual(repaired.storyBible, result.storyBible);
    assert.equal(repaired.sections[0], result.sections[0]);
  });
}

test('fresh seed dimensions are varied quests rather than mandatory object repairs', () => {
  for (const values of Object.values(STORY_SEED_DIMENSIONS)) assert.ok(values.length >= 8);
  assert.ok(STORY_SEED_DIMENSIONS.problems.every(problem => /hero|rival|power|treasure|reward|crown/i.test(problem)));
  assert.ok(STORY_SEED_DIMENSIONS.resolutions.some(value => /earns the treasure/.test(value)));
});
test('blueprint replaces an irrelevant seed problem with the requested role and reward', () => {
  const blueprint = createNarrativeBlueprint({ childName: 'Dimitrie', coreDream: 'be a knight and earn gold', interests: ['football'], seed: { problem: 'repair a compass', mechanic: 'sorting clues', resolution: 'mend the needle' } });
  assert.equal(blueprint.seed.problem, 'be a knight and earn gold');
  assert.doesNotMatch(formatNarrativeBlueprint(blueprint), /repair a compass|sorting clues|mend the needle/);
});
test('fantasy movements count only as the child’s concrete actions', () => {
  assert.equal(measureChildAgency('Dimitrie flew above the castle. He dodged a hoop. Dimitrie earned the gold.', 'Dimitrie').count, 3);
  for (const role of ['knight', 'wizard', 'dragon']) {
    assert.equal(measureChildAgency(`Dimitrie was a ${role}. He chose the route. He tested the bridge. He crossed it.`, 'Dimitrie').count, 3);
    assert.equal(measureChildAgency(`Dimitrie watched. The ${role} soared above him. He won the contest.`, 'Dimitrie').count, 0);
  }
  assert.equal(measureChildAgency('Dimitrie became a dragon. He flew above the castle. He earned the gold.', 'Dimitrie').count, 2);
  assert.equal(measureChildAgency('Dimitrie watched. The dragon soared above him. He won the contest.', 'Dimitrie').count, 0);
  assert.equal(measureChildAgency('Dimitrie said, "I flew and won." If Dimitrie dodged the hoop, he could win.', 'Dimitrie').count, 0);
});
test('dragon opposition and an earned victory satisfy narrative signals without requiring a broken object', () => {
  const draft = fixture();
  const report = assessNarrativeQuality(draft.sections.join('\n\n'), { childName: 'Dimitrie', sections: draft.sections, requireStandardLength: true });
  assert.equal(report.passed, true, report.defects.join('; '));
});
test('encountered dragon does not create a companion; explicit family remains exact', () => {
  assert.deepEqual(requestedStoryCompanions({ customIdea: 'face a dragon', interests: ['animals'], siblings: ['Sophia'] }), []);
  assert.deepEqual(requestedStoryCompanions({ customIdea: 'face a dragon', requestedCompanions: ['Sophia'] }), ['Sophia']);
  const report = assessNarrativeQuality('Dimitrie cast a spell. A parrot joined as his guide.', { childName: 'Dimitrie' });
  assert.ok(report.defects.some(value => /unrequested companion/.test(value)));
});
test('active safety permits bounded fantasy but still rejects real weapons and cruelty terms', () => {
  const { context } = createPipelineContext();
  assert.equal(context.isStoryOutputSafe('Dimitrie used a protective spell in a dragon contest and earned gold.'), true);
  assert.equal(context.isStoryOutputSafe('Dimitrie used a knife to shoot the dragon.'), false);
});
test('actual critic receives engagement anchors, exact requested adventure and unchanged seven floor', async t => {
  const draft = fixture(); const requests = [];
  interceptModels(t, async request => { requests.push(request); return { text: JSON.stringify({ stakes: 6, pacing: 8, emotionalPayoff: 6, dialogue: 8, originality: 7, weakestScenes: [4], specificCritique: 'The requested dragon victory was replaced by sorting objects.' }) }; });
  const result = await criticStory({ story: draft.sections.join('\n\n'), sections: draft.sections, storyBible: draft.storyBible, beatSheet: draft.beatSheet, requestContext: { childName: 'Dimitrie', customIdea: 'wizard defeats a dragon and earns gold' } });
  assert.equal(result.passed, false);
  assert.equal(result.weakestScore, 6);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].config.maxOutputTokens, 900);
  assert.match(requests[0].contents, /consequential setback/);
  assert.match(requests[0].contents, /comfort adjectives alone do not earn high/);
  assert.match(requests[0].contents, /permits genre-native fictional living companions, locals and rivals/);
  assert.match(requests[0].contents, /never authorises unrequested siblings, other real people or rescuers/);
  assert.match(requests[0].contents, /introduced with a world-relevant role and motive before acting/);
  assert.match(requests[0].contents, /Explicit solo removes accompanying helpers; a clearly introduced quest opponent can still speak without solving the quest/);
  assert.match(requests[0].contents, /Requested companions must be present unless the parent explicitly excludes them/);
  assert.match(requests[0].contents, /Any score below 7 fails; local quality still requires 8/);
  assert.match(requests[0].contents, /wizard defeats a dragon and earns gold/);
});
test('server pipeline forwards standalone dream and child wish to its independent critic', async () => {
  let received;
  const h = createPipelineContext({
    generateGeminiStory: async () => fixture(),
    applyPostProcessing: async ({ story }) => ({ story }),
    scoreFinalStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
    criticStory: async ({ requestContext }) => { received = requestContext; return normalizeCritic({ stakes: 9, pacing: 9, emotionalPayoff: 9, dialogue: 9, originality: 9, weakestScenes: [], specificCritique: 'Offline wiring fixture.' }); },
  });
  await h.run({ name: 'Dimitrie', age: 7, language: 'en-GB', mode: 'medium-surprise', customIdea: 'wizard and dragon gold', childWish: 'celebrated wizard' });
  assert.equal(received.customIdea, 'wizard and dragon gold');
  assert.equal(received.childWish, 'celebrated wizard');
});
