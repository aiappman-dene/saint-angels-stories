import test from 'node:test';
import assert from 'node:assert/strict';
import { validateWorldCanon, validateCohesivePlan } from '../../services/story-quality-passes.js';

const cohesion = {
  primaryWorld: 'pirate ocean route',
  route: ['harbour', 'open ocean', 'treasure island'],
  causalRule: 'Each chart clue changes the next sea route.',
  supportingCast: [{ role: 'navigator', character: 'Mira', motive: 'guide the child safely' }],
};
const bible = {
  primaryWorld: cohesion.primaryWorld,
  primaryGoal: 'be a pirate captain',
  journeyLocations: cohesion.route,
  causalRule: cohesion.causalRule,
  loreChoice: 'The child checks a real navigation fact before choosing a fictional route.',
  protagonistWant: 'find the treasure', protagonistNeed: 'listen to the chart', actTwoFlaw: 'rushes the first turn',
  worldRule: cohesion.causalRule, immutableTraits: ['brave', 'curious'], supportingCast: cohesion.supportingCast,
};
const beat = (location, index, action, consequence) => ({ scene: index + 1, location, causedBy: index, childAction: action, consequence, emotionalChange: 'doubt to confidence', obstacleOrReversal: 'the chart changes', sensoryDetail: 'salt wind and creaking rope' });
const validBeats = [
  beat('harbour', 0, 'steer toward the first marker', 'the chart reveals the ocean route'),
  beat('harbour', 1, 'choose the tide channel', 'the safe current appears'),
  beat('open ocean', 2, 'follow the whale song clue', 'a false current reverses the route'),
  beat('open ocean', 3, 'turn the sail using the chart', 'the island appears beyond the reef'),
  beat('treasure island', 4, 'read the three map marks', 'the treasure chest opens fairly'),
  beat('treasure island', 5, 'share the treasure discovery', 'the crew returns safely'),
];

test('pirate world canon accepts sea adventure and rejects cross-world mechanics', () => {
  assert.deepEqual(validateWorldCanon(bible, validBeats, { worldCanon: { category: 'pirates-historical-legends' } }), []);
  const invalid = validBeats.map(item => ({ ...item }));
  invalid[2].childAction = 'fly the sky-galleon into space using superhero powers';
  const defects = validateWorldCanon(bible, invalid, { worldCanon: { category: 'pirates-historical-legends' } });
  assert.ok(defects.some(defect => defect.includes('WORLD_CANON_VIOLATION')));
});

test('full cohesive-plan validation includes the world canon lock', () => {
  const result = validateCohesivePlan(bible, validBeats, {
    cohesion,
    primaryGoal: bible.primaryGoal,
    worldCanon: { category: 'pirates-historical-legends' },
  });
  assert.equal(result.passed, true, result.defects.join('; '));
});

test('Story Bible arc plan links flaw setback to changed choice and earned victory', () => {
  const withArc = {
    ...bible,
    arcPlan: {
      flawTriggerBeat: 3,
      changedChoiceBeat: 4,
      victoryApplicationBeat: 5,
      flawConsequence: 'Rushing follows the false current and reverses the route.',
      changedChoice: 'The child listens to the chart and turns the sail deliberately.',
      victoryApplication: 'The careful route reveals the treasure fairly.',
    },
  };
  const valid = validateCohesivePlan(withArc, validBeats, { cohesion, primaryGoal: bible.primaryGoal });
  assert.equal(valid.passed, true, valid.defects.join('; '));

  const invalid = validateCohesivePlan(withArc, validBeats, { cohesion, primaryGoal: bible.primaryGoal });
  withArc.arcPlan.changedChoiceBeat = 2;
  const broken = validateCohesivePlan(withArc, validBeats, { cohesion, primaryGoal: bible.primaryGoal });
  assert.equal(invalid.passed, true);
  assert.equal(broken.passed, false);
  assert.ok(broken.defects.some(defect => defect.includes('flaw trigger -> changed choice -> victory application')));
});
