import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { GoogleGenAI } from '@google/genai';
import { generateStory, normalizeStoryResult, GEMINI_MODEL } from '../../services/ai-service.js';
import { criticStory, authorizedCohesionContract, normalizeCritic, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
import { assessNarrativeQuality } from '../../services/story-narrative-quality.js';
import { countContentWords } from '../../public/modules/story-locale.js';
import { createPipelineContext } from '../test-helpers/active-story-pipeline.mjs';
import { boundRequestInput } from '../../services/story-cost-budget.js';
const { GoogleAuth } = createRequire(import.meta.resolve('@google/genai'))('google-auth-library');
const clone = value => JSON.parse(JSON.stringify(value));
const exactDream = 'I want to captain a pirate ship to a dinosaur island, find a living dinosaur, and earn its lost golden sail.';
const cohesion = {
  primaryWorld: 'the dinosaur island archipelago',
  route: ['Shell Harbour', 'Fern Strait', 'Dinosaur Cove'],
  supportingCast: [
    { role: 'navigator', character: 'Mira the pirate navigator', motive: 'reopen the safe passage to her island home' },
    { role: 'rival', character: 'Brindle the living dinosaur captain', motive: 'recover his golden sail by winning a fair navigation challenge' },
  ],
  causalRule: 'Each recovered chart mark reveals the next connected passage; comparing the earlier marks unlocks the golden sail.',
};
const adventure = { seedId: 'cohesion-pirate-dinosaur-fixture', category: 'pirates-historical-legends', setting: cohesion.primaryWorld,
  primaryDream: exactDream, coreAdventure: 'Captain a pirate ship through dinosaur islands to earn a golden sail.',
  worldRule: cohesion.causalRule, twist: 'The rival has one chart mark but lacks the route.', victory: 'The child earns the golden sail through fair navigation.',
  loreId: 'blackbeard-wreck', lore: { id: 'blackbeard-wreck', kind: 'history', fact: "Blackbeard's Queen Anne's Revenge ran aground near Beaufort Inlet in June 1718; this voyage is fiction.", sourceUrl: 'https://www.dncr.nc.gov/' },
  cohesion };
const inputs = { name: 'Dimitrie', age: 7, language: 'en-GB', coreDream: exactDream, customIdea: exactDream, everlastingStory: true, chapterNumber: 1, dreamAdventure: adventure };
const doorwayDiscovery = 'Tomorrow the tide chart will reveal the dinosaur island\'s hidden orchard, where Brindle grows sails from giant leaves.';
const bible = { protagonistWant: 'Earn the dinosaur captain\'s golden sail', protagonistNeed: 'Test a route rather than trust its brightest mark', actTwoFlaw: 'Rushing follows the reversed mark', worldRule: cohesion.causalRule,
  immutableTraits: ['Dimitrie is the pirate captain', 'Dimitrie listens before steering'], primaryWorld: cohesion.primaryWorld, primaryGoal: exactDream,
  journeyLocations: cohesion.route, supportingCast: cohesion.supportingCast, causalRule: cohesion.causalRule,
  loreChoice: 'Knowing a real ship ran aground at Beaufort Inlet, Dimitrie chooses to check a fictional shoal mark before steering.' };
const beatSheet = [
  { location: 'Shell Harbour', childAction: 'Dimitrie chooses to captain the expedition', consequence: 'Mira offers the first chart mark' },
  { location: 'Shell Harbour', childAction: 'Dimitrie checks the shoal mark before leaving', consequence: 'The safe channel becomes visible' },
  { location: 'Fern Strait', childAction: 'Dimitrie tests the bright route', consequence: 'Its reversed arrow sends the ship back to the fork' },
  { location: 'Fern Strait', childAction: 'Dimitrie compares the first two marks', consequence: 'The joined marks reveal Dinosaur Cove' },
  { location: 'Dinosaur Cove', childAction: 'Dimitrie bargains fairly with Brindle', consequence: 'Brindle supplies the final mark for their challenge' },
  { location: 'Dinosaur Cove', childAction: 'Dimitrie traces the complete route to the sail chest', consequence: 'Dimitrie earns the golden sail and reveals tomorrow\'s orchard' },
].map((beat, index) => ({ ...beat, scene: index + 1, causedBy: index, emotionalChange: index === 2 ? 'certainty becomes surprise' : 'doubt becomes understanding', obstacleOrReversal: index === 2 ? 'the arrow is reversed' : 'the next mark needs interpretation', sensoryDetail: index === 4 ? 'Brindle\'s scales smell of fern leaves' : 'salt catches on the folded chart' }));
// Readable synthetic fixture, not live AI output or independent quality evidence.
const goodSections = [
  `Dimitrie chose the captain's seat at Shell Harbour and unfolded the chart across his knees. The pirate ship waited beside a forest of ferns, with a folded golden sail painted on its bow. He wanted to find the island's living dinosaur and earn that sail, not just look at wooden bones in a museum. Mira climbed aboard carrying her own sea chart. She was the harbour's pirate navigator, and she wanted to reopen the passage to her island home.\n\n"I can read the shoals, Captain, but you must choose our course," Mira said.\n\nDimitrie asked her to point out the first channel. The brightest line crossed a sandbank. Mira explained that Blackbeard's real ship had run aground near Beaufort Inlet in June 1718. This dinosaur voyage was make-believe, but the difference between a bright line and a clear passage mattered here too. Dimitrie compared the depth marks instead of following the shine. His choice revealed a narrow sheltered opening beside the harbour wall.`,
  `At Fern Strait, Dimitrie steered into the opening that his first choice had revealed. Tall leaves bowed over the water, and the hull passed between their striped reflections. A small ship's clock marked the invented tide's steady changes. Mira had shown him its rule before they left: the painted arrow would reverse when the little blue hand reached the fern mark.\n\n"The clock tells us when to compare the chart, not where to go," she said.\n\nDimitrie tested the brighter fork first. The ship sailed neatly around a bend and returned to the same fern stump. He recognised his own chalk mark on its root. That wrong turn meant the shining arrow was not a promise. He chose to stop in the sheltered inlet and study what had changed. The arrow's reflection pointed backwards, while the depth marks still led onward. Because the first test had exposed the reversal, Dimitrie could now compare the two chart marks without guessing. He drew their matching edges together.`,
  `The joined marks revealed a passage beneath the leaning fern bridge, but a curtain of vines covered its mouth. Dimitrie remembered how the reversed arrow had matched its reflection. He turned the second mark over and found a picture of the vines parted by a sail. The ship already had a sheltered steering button that moved its canvas wings; Mira had explained it at the harbour. It could catch wind, not create a new passage.\n\n"If I turn our sail, the breeze will lift the curtain," Dimitrie decided.\n\nHe pressed the established button once and watched the canvas catch the breeze. The vines lifted enough to show the channel beneath them. His earlier comparison had found the entrance; his new choice made it usable. Mira held the chart while Dimitrie guided the ship through. On the other side, Dinosaur Cove opened around a broad beach. A living dinosaur stood beside a second pirate vessel, polishing a folded golden sail with a fern leaf.`,
  `Dimitrie anchored beside the beach and introduced himself as the expedition's captain. Brindle, the living dinosaur captain, lowered his long neck until they could talk without shouting. He wanted his lost golden sail back, but its chest belonged to the island's fair navigation challenge. He had found the last chart mark without understanding where it fitted.\n\n"I reached the cove first," Brindle said, "but a fast arrival is not the same as a finished voyage."\n\nDimitrie offered to compare their marks and share the useful route with both crews. Brindle agreed because reopening the channel would let him visit his friends beyond the ferns. Dimitrie fitted the last mark beside the earlier two. Their folded corners described the harbour wall, the reversed fork and the vine bridge in order. He traced that journey with his finger, then chose the chest bearing the same three pictures. Its lid opened. Dimitrie had earned the sail by using what his choices had taught him. Brindle bowed and offered the golden canvas to the new captain.`,
  `Just after the victory, Brindle showed Dimitrie another picture hidden beneath the sail's hem: an orchard where enormous leaves grew into sails. Tomorrow the tide chart would reveal the dinosaur island's hidden orchard, where Brindle grew sails from giant leaves. Nobody was missing or waiting in danger. The orchard was a discovery for another night, and tonight's challenge was complete.\n\nDimitrie thanked Brindle and folded the sail rather than rushing towards another adventure. Mira checked the sheltered return channel they had reopened together. The ship drifted home along the same connected passage, its canvas resting against the mast. Dimitrie could recognise each place now: the lifted vines, the fern stump, and the harbour wall where his careful first choice had begun the voyage.\n\nAt home, he laid his imaginary chart beside the bed and stretched his toes beneath the blanket. He remembered Brindle's pleased bow and Mira's relieved smile. The adventure had given him a real reason to feel proud. His breathing slowed as he pictured the folded sail resting like a leaf on the ship's empty captain's chair. Sleep arrived without another puzzle to solve.`,
];
const badSections = goodSections.map((section, index) => [1, 2, 3].includes(index)
  ? `Dimitrie stayed in the empty theatre. A pirate bandana and wooden dinosaur bones lay beside a humming teacup. He pressed a dial, which arbitrarily changed the world. The teacup supplied a new golden sail. ${Array.from({ length: 135 }, (_, word) => `theatre-detail-${index}-${word}`).join(' ')}.` : section);
function fixture(sections = goodSections) { return { title: 'Dimitrie and the Dinosaur Captain', storyBible: clone(bible), beatSheet: clone(beatSheet), sections: [...sections], continuitySummary: 'Dimitrie captained the pirate voyage and earned Brindle\'s golden sail through fair navigation.', doorwayDiscovery, heroState: { chapterNumber: 1, activeCliffhanger: 'model replacement hook' }, usedSeed: { seedId: 'model replacement seed', category: 'replacement', setting: 'an empty theatre' } }; }
const highCritic = { stakes: 9, pacing: 9, emotionalPayoff: 9, dialogue: 9, originality: 9, cohesion: 9, plotMomentum: 9, weakestScenes: [], specificCritique: 'Synthetic passing judge fixture; not an assessment of live generated prose.' };
const lowCritic = { ...highCritic, cohesion: 4, plotMomentum: 5, weakestScenes: [2, 3, 4], specificCritique: 'Scenes 2–4 abandon the island route for prop soup. Replace the empty theatre, bandana, wooden bones and humming teacup with the failed fork, vine passage and living dinosaur challenge; each result must cause the next choice.' };
test.beforeEach(t => {
  t.mock.method(globalThis, 'fetch', () => { throw Error('NETWORK_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getRequestHeaders', async () => { throw Error('LIVE_AUTH_FORBIDDEN'); });
  t.mock.method(GoogleAuth.prototype, 'getApplicationDefaultAsync', async () => { throw Error('ADC_DISCOVERY_FORBIDDEN'); });
  const project = process.env.GOOGLE_CLOUD_PROJECT;
  process.env.GOOGLE_CLOUD_PROJECT = 'test-no-network';
  t.after(() => project === undefined ? delete process.env.GOOGLE_CLOUD_PROJECT : process.env.GOOGLE_CLOUD_PROJECT = project);
});
function sdk(t, handler) {
  const ai = new GoogleGenAI({ apiKey: 'test-no-network' });
  const prototype = Object.getPrototypeOf(ai.models); const calls = [];
  const intercept = async request => {
    assert.ok(boundRequestInput(request) <= 32768, 'actual planning/writing/repair/critic request retains the hard input bound');
    const properties = request.config.responseSchema.properties;
    const stage = properties.stakes ? 'critic' : properties.sections ? (properties.storyBible ? 'writer' : 'repair') : 'planning';
    calls.push({ stage, request });
    const result = handler(stage, calls.filter(call => call.stage === stage).length, request);
    return { text: JSON.stringify(result), usageMetadata: { candidatesTokenCount: 0 } };
  };
  t.mock.method(prototype, 'generateContentInternal', intercept);
  t.mock.method(prototype, 'generateContentWithContinuation', intercept);
  return calls;
}
function pipeline() { return createPipelineContext({
  createStoryBudget: () => ({ preflightWriter() {}, preflightPipeline() {}, beforeAttempt: async () => ({ finish: async () => {} }), snapshot: () => ({ syntheticBudgetFixture: true }) }),
  applyPostProcessing: async ({ story }) => ({ story }), scoreFinalStoryQuality: () => ({ score: 8, passed: true, reasons: [] }),
}); }

test('actual SDK planner/writer preserves exact custom dream, selected world, causal route and introduced living cast', async t => {
  const calls = sdk(t, stage => stage === 'planning' ? { storyBible: bible, beatSheet } : fixture());
  const result = await generateStory({ runtimeContext: { storyInputs: inputs } });
  assert.deepEqual(calls.map(call => call.stage), ['planning', 'writer']);
  assert.equal(result.usedSeed.setting, cohesion.primaryWorld);
  assert.equal(result.usedSeed.seedId, adventure.seedId);
  assert.equal(result.usedSeed.problem, exactDream);
  assert.equal(result.storyBible.primaryGoal, exactDream);
  assert.deepEqual(result.storyBible.journeyLocations, cohesion.route);
  assert.deepEqual(result.storyBible.supportingCast, cohesion.supportingCast);
  assert.ok(countContentWords(result.sections.join('\n\n'), 'en-GB') >= 750);
  assert.ok(countContentWords(result.sections.join('\n\n'), 'en-GB') <= 1050);
  assert.match(result.sections[0], /pirate navigator.*wanted to reopen/s);
  assert.match(result.sections[3], /living dinosaur captain.*wanted his lost golden sail/s);
  assert.doesNotMatch(result.sections.join(' '), /\b(?:sister|brother|Sophia)\b/iu);
  assert.equal(result.doorwayDiscovery, doorwayDiscovery);
  assert.equal(result.heroState.activeCliffhanger, doorwayDiscovery);
  assert.match(result.sections[4], /orchard[\s\S]*breathing slowed[\s\S]*Sleep arrived/);
  for (const { stage, request } of calls) {
    assert.equal(request.config.maxOutputTokens, 4096);
    assert.equal(request.model, stage === 'planning' ? STORY_HELPER_MODEL : GEMINI_MODEL);
    assert.deepEqual(request.config.thinkingConfig, { thinkingLevel: stage === 'planning' ? 'MINIMAL' : 'LOW' });
  }
});

test('actual planner rejects missing causal links, disconnected rooms and repeat-action checklist before writer', async t => {
  const cases = [
    sheet => { delete sheet[2].causedBy; },
    sheet => { sheet[2].location = 'empty theatre'; },
    sheet => { for (const beat of sheet) { beat.childAction = 'press a different dial'; beat.consequence = 'a new object appears'; } },
  ];
  let planned = 0;
  const calls = sdk(t, stage => {
    assert.equal(stage, 'planning'); const sheet = clone(beatSheet); cases[planned++](sheet);
    return { storyBible: bible, beatSheet: sheet };
  });
  for (const unused of cases) await assert.rejects(generateStory({ runtimeContext: { storyInputs: inputs } }), error => error.code === 'STORY_PLAN_INVALID' && error.defects.length > 0);
  assert.deepEqual(calls.map(call => call.stage), ['planning', 'planning', 'planning']);
});

test('actual pipeline sends prop soup to one targeted rewrite and independently accepts a causal pirate-dinosaur voyage', async t => {
  const calls = sdk(t, (stage, count) => stage === 'planning' ? { storyBible: bible, beatSheet }
    : stage === 'writer' ? fixture(badSections) : stage === 'repair' ? { sections: goodSections } : count === 1 ? lowCritic : highCritic);
  const result = await pipeline().run(inputs);
  assert.deepEqual(calls.map(call => call.stage), ['planning', 'writer', 'critic', 'repair', 'critic']);
  assert.equal(result.criticScores.cohesion, 9); assert.equal(result.criticScores.plotMomentum, 9);
  assert.equal(result.qualityScore, 8); assert.equal(result.literaryPolishUsed, false);
  assert.equal(result.usedSeed.setting, cohesion.primaryWorld);
  assert.equal(result.storyBible.primaryGoal, exactDream);
  assert.equal(result.story.includes('empty theatre'), false); assert.equal(result.story.includes('humming teacup'), false);
  assert.match(result.story, /living dinosaur captain/); assert.match(result.story, /ship's clock/); assert.match(result.story, /steering button/);
  const repaired = calls.find(call => call.stage === 'repair').request;
  assert.match(repaired.contents, /\[2,3,4\]/); assert.match(repaired.contents, /prop soup/);
  assert.equal(result.story.includes(goodSections[0]), true); assert.equal(result.story.includes(goodSections[4]), true);
  for (const call of calls.filter(call => call.stage === 'critic')) {
    assert.equal(call.request.config.maxOutputTokens, 900);
    assert.match(call.request.contents, /dinosaur island archipelago/);
    assert.match(call.request.contents, /Fern Strait/);
    assert.match(call.request.contents, /Brindle the living dinosaur captain/);
  }
});

test('actual pipeline never returns prop soup when the independent cohesion critic fails the bounded rewrite again', async t => {
  const calls = sdk(t, stage => stage === 'planning' ? { storyBible: bible, beatSheet } : stage === 'writer' ? fixture(badSections) : stage === 'repair' ? { sections: badSections } : lowCritic);
  await assert.rejects(pipeline().run(inputs), { code: 'QUALITY_GATE_FAILED' });
  assert.equal(calls.filter(call => call.stage === 'planning').length, 1);
  assert.equal(calls.filter(call => call.stage === 'critic').length, 2);
  assert.equal(calls.filter(call => call.stage === 'repair').length, 1);
});

test('new-contract actual SDK critic cannot omit cohesion scores or average them away', async t => {
  sdk(t, () => ({ ...highCritic, cohesion: undefined, plotMomentum: undefined }));
  const result = await criticStory({ story: goodSections.join('\n\n'), sections: goodSections, language: 'en-GB', requestContext: { ...inputs, cohesion } });
  assert.equal(result.passed, false); assert.equal(result.cohesion, 1); assert.equal(result.plotMomentum, 1);
  assert.equal(normalizeCritic(lowCritic).overallScore, 9); assert.equal(normalizeCritic(lowCritic).passed, false);
});

test('selected world and exact meaningful hook survive normalization even beyond the old 180-character seed limit', () => {
  const longHook = `${doorwayDiscovery} Its first leaf has the same three route marks Dimitrie compared tonight, and tomorrow he can discover why the marks form a dinosaur footprint.`;
  const result = normalizeStoryResult({ ...fixture(), doorwayDiscovery: longHook }, inputs);
  assert.equal(result.usedSeed.setting, cohesion.primaryWorld);
  assert.equal(result.doorwayDiscovery, longHook); assert.equal(result.heroState.activeCliffhanger, longHook);
});

test('local gate allows chosen blueprint cast, never requires unused cast, and rejects unrelated parrot or sibling injection', () => {
  const extra = { role: 'lookout parrot', character: 'Pip the parrot', motive: 'find the sheltered cove' };
  const contract = { ...cohesion, supportingCast: [...cohesion.supportingCast, extra] };
  const good = assessNarrativeQuality(goodSections.join('\n\n'), { childName: 'Dimitrie', sections: goodSections, cohesion: contract });
  assert.equal(good.passed, true, good.defects.join('; '));
  const withParrot = `${goodSections.join('\n\n')} Pip the parrot watched from the mast.`;
  assert.equal(assessNarrativeQuality(withParrot, { childName: 'Dimitrie', cohesion: contract }).passed, true);
  assert.equal(assessNarrativeQuality(withParrot, { childName: 'Dimitrie', cohesion }).passed, false);
  assert.equal(assessNarrativeQuality(withParrot, { childName: 'Dimitrie' }).passed, false);
  const withSibling = `${goodSections.join('\n\n')} Dimitrie's sister Sophia came along and steered the ship.`;
  assert.equal(assessNarrativeQuality(withSibling, { childName: 'Dimitrie', cohesion }).passed, false);
  assert.equal(assessNarrativeQuality(withSibling, { childName: 'Dimitrie', cohesion, requestedCompanions: ['Sophia'] }).passed, true);
  assert.deepEqual(authorizedCohesionContract({ dreamAdventure: adventure, explicitSolo: true }).supportingCast, [cohesion.supportingCast[1]]);
  assert.equal(authorizedCohesionContract({ dreamAdventure: adventure, safetyPreferences: { avoidTopics: ['dinosaur'] } }).supportingCast.length, 1);
});

test('translated local prose is not failed by missing English action, problem or connective vocabulary', () => {
  const sections = Array.from({ length: 5 }, (_, index) => `Dimitrie choisit la route ${index + 1}. « Nous cherchons la voile », dit-il. ${'Le navire traverse le passage entre les îles et revient au port. '.repeat(14)}`);
  const report = assessNarrativeQuality(sections.join('\n\n'), { childName: 'Dimitrie', language: 'fr', sections, cohesion });
  assert.equal(report.passed, true, report.defects.join('; '));
  assert.equal(report.defects.some(defect => /meaningful choices|problem and satisfying|consequences/.test(defect)), false);
});


test('a new nightly wish drives the current plot while original Everlasting identity stays immutable', async t => {
  const nightlyWish = 'Explore the island orchard while learning to ride a willing story horse';
  const canon = { coreDream: exactDream, heroIdentity: 'Dimitrie the pirate captain', keyPowers: ['navigation'], coreItems: ['golden chart'], coreCompanions: [] };
  const nightlyBible = { ...clone(bible), primaryGoal: nightlyWish };
  const calls = sdk(t, stage => stage === 'planning' ? { storyBible: nightlyBible, beatSheet }
    : { ...fixture(), storyBible: nightlyBible, heroState: { chapterNumber: 2 } });
  const result = await generateStory({ runtimeContext: { storyInputs: { ...inputs, chapterNumber: 2, customIdea: nightlyWish, coreCanon: canon,
    storyMemory: { coreCanon: canon, everlastingThread: { cohesion }, heroState: { chapterNumber: 1, powers: ['navigation'], inventory: ['golden chart'], activeCliffhanger: doorwayDiscovery } } } } });
  assert.equal(result.coreCanon.coreDream, exactDream);
  assert.equal(result.coreCanon.heroIdentity, canon.heroIdentity);
  assert.equal(result.usedSeed.problem, nightlyWish);
  assert.equal(result.storyBible.primaryGoal, nightlyWish);
  assert.equal(result.usedSeed.setting, cohesion.primaryWorld);
  assert.equal(result.heroState.chapterNumber, 2);
  for (const call of calls) {
    assert.match(call.request.contents + (call.request.config.systemInstruction || ''), /NEW NIGHTLY WISH/);
    assert.ok((call.request.contents + (call.request.config.systemInstruction || '')).includes(nightlyWish));
  }
});
