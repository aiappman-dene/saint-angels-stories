import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADVENTURE_BLUEPRINTS, ADVENTURE_CATEGORIES, DREAMBRAIN_POLICY_VERSION,
  buildDreamAdventure, formatDreamAdventure, getDreamAdventureCohesion,
  normalizeDreamConcept, validateDreamConcept,
} from '../../public/modules/dreambrain.js';

const [MYTH, SEA, PIRATE, SPACE, HERO] = ADVENTURE_CATEGORIES;
const zero = () => 0;
const allIds = ADVENTURE_BLUEPRINTS.map(item => item.seedId);
const allRealms = [...new Set(ADVENTURE_BLUEPRINTS.map(item => item.setting))];
function assertCohesion(cohesion) {
  assert.deepEqual(Object.keys(cohesion).sort(), ['primaryWorld', 'route', 'supportingCast', 'causalRule'].sort());
  assert.ok(Object.isFrozen(cohesion));
  assert.ok(Object.isFrozen(cohesion.route));
  assert.ok(Object.isFrozen(cohesion.supportingCast));
  assert.ok(cohesion.primaryWorld.length > 0);
  assert.ok(cohesion.route.length >= 3);
  assert.equal(new Set(cohesion.route).size, cohesion.route.length);
  assert.ok(cohesion.route.every(place => typeof place === 'string' && place.length > 0));
  assert.ok(cohesion.supportingCast.length >= 2 && cohesion.supportingCast.length <= 4);
  for (const member of cohesion.supportingCast) {
    assert.ok(Object.isFrozen(member));
    assert.deepEqual(Object.keys(member).sort(), ['character', 'motive', 'role']);
    assert.ok(Object.values(member).every(value => typeof value === 'string' && value.length > 0));
  }
  assert.ok(cohesion.causalRule.length > 30);
}

test('all 400 seed contracts are native per-core geography with motivated roles and causal victories', () => {
  assert.equal(DREAMBRAIN_POLICY_VERSION, '2026-12-30-cohesive-v2');
  const worlds = new Map();
  for (const blueprint of ADVENTURE_BLUEPRINTS) {
    const cohesion = getDreamAdventureCohesion(blueprint);
    assertCohesion(cohesion);
    const key = blueprint.coreAdventure;
    if (worlds.has(key)) assert.deepEqual(cohesion, worlds.get(key));
    else worlds.set(key, cohesion);
    assert.match(blueprint.twist, /child.*(?:compares|uses|understands|tests)/);
    assert.match(blueprint.victory, /child.*(?:learned rule|choices).*treasure/);
    assert.doesNotMatch(blueprint.twist, /Blackbeard|parrot|robot|knight|giant|dragon|minotaur|Atlantis|beanstalk/i);
    assert.ok(cohesion.supportingCast.some(member => member.role === 'opposition'));
  }
  assert.equal(worlds.size, 50);
  assert.equal(new Set([...worlds.values()].map(item => item.primaryWorld)).size, 50);
  const wizard = ADVENTURE_BLUEPRINTS.find(item => item.seedId.includes('-wizard-clock-'));
  const clock = getDreamAdventureCohesion(wizard);
  assert.match(clock.primaryWorld, /wizard/);
  assert.doesNotMatch(JSON.stringify(clock), /dragon|minotaur|Atlantis|beanstalk|dinosaur/i);
  const dinosaurIsland = buildDreamAdventure({ customDream: 'pirates and dinosaurs', random: zero });
  assert.doesNotMatch(JSON.stringify(dinosaurIsland), /museum|theatre|wooden|model dinosaur/i);
  assert.equal(getDreamAdventureCohesion(null), null);
});

test('pirates and dinosaurs share ONE voyage to a living island, space and dinosaurs ONE rift planet', () => {
  for (const [dream, category, world, routeRule] of [
    ['pirates and dinosaurs', PIRATE, 'pirate-dinosaur-island-voyage', /galleon.*lagoon.*living dinosaur valley/],
    ['an astronaut in space with dinosaurs', SPACE, 'starship-dinosaur-planet', /starship.*time-rift planet.*living dinosaur plain/],
  ]) {
    const adventure = buildDreamAdventure({ customDream: dream, age: 8, random: () => 0.99 });
    assert.equal(adventure.primaryDream, dream);
    assert.equal(adventure.category, category);
    assert.equal(adventure.cohesion.primaryWorld, world);
    assertCohesion(adventure.cohesion);
    assert.match(adventure.cohesion.route.join(' then '), routeRule);
    assert.match(adventure.cohesion.causalRule, /One .*one /);
    assert.match(`${adventure.coreAdventure} ${adventure.cohesion.causalRule}`, /living dinosaur/);
    assert.doesNotMatch(JSON.stringify(adventure), /museum|theatre|wooden|Atlantis|beanstalk|minotaur|dragon/);
  }
});

test('private custom classifier differentiates requested roles without changing vault normalization', () => {
  for (const [dream, category, world, forbidden] of [
    ['being a magician', HERO, 'magician-theatre-town', /wizard|dragon|star-sword|beanstalk/],
    ['being a wizard', MYTH, 'wizard-observatory-hill', /dragon|minotaur|Atlantis|beanstalk/],
    ['being an astronaut', SPACE, 'floating-continent-planet', /dragon|minotaur|Atlantis|beanstalk/],
    ['being a superhero', HERO, 'superhero-city', /beanstalk|giant|star-sword|dragon/],
    ['driving a fast car', HERO, 'pretend-racing-circuit', /wizard|dragon|beanstalk|submarine/],
    ['riding a horse', HERO, 'horse-trail-valley', /saber.tooth|dragon|beanstalk|star-sword/],
    ['being a baker', HERO, 'bakers-market-town', /wizard|dragon|beanstalk|star-sword/],
    ['being a vet', HERO, 'animal-care-village', /wizard|dragon|beanstalk|star-sword/],
  ]) {
    const adventure = buildDreamAdventure({ customDream: dream, random: () => 0.99 });
    assert.equal(adventure.primaryDream, dream);
    assert.equal(adventure.category, category);
    assert.equal(adventure.cohesion.primaryWorld, world);
    assert.doesNotMatch(JSON.stringify(adventure), forbidden);
    assertCohesion(adventure.cohesion);
  }
  for (const dream of ['being a magician', 'being a superhero', 'driving a fast car', 'riding a horse', 'being a baker', 'being a vet']) assert.equal(normalizeDreamConcept(dream), null);
  assert.equal(validateDreamConcept({ category: HERO, tags: ['magician'] }), null);
  assert.deepEqual(normalizeDreamConcept('wizard'), { category: MYTH, tags: ['wizard'] });
});

test('unknown dreams and unknown roles do not get a random fantasy plot or irrelevant lore', () => {
  for (const dream of ['inventing my own rain-language', 'being a cartographer with a magic pencil', 'a dragonfly with a spacecraft in London', 'being an electrician', 'visiting my aunt in her city']) {
    for (const random of [zero, () => 0.99]) {
      const adventure = buildDreamAdventure({ customDream: dream, random });
      assert.equal(adventure.primaryDream, dream);
      assert.match(adventure.cohesion.primaryWorld, /^world-of-/u);
      assert.equal(adventure.cohesion.route.length, 3);
      assert.ok(adventure.cohesion.route.every(place => place.toLowerCase().includes(dream.split(/\s+/u)[0].toLowerCase()) || place.includes('gateway') || place.includes('trail') || place.includes('heart')));
      assert.equal(adventure.lore, undefined);
      assert.equal(adventure.loreId, '');
      assert.match(adventure.coreAdventure, /exact primary dream/);
      assert.match(adventure.cohesion.causalRule, /Build every scene.*exclusively from/);
      assert.doesNotMatch(`${adventure.coreAdventure} ${adventure.worldRule} ${adventure.twist} ${adventure.victory}`, /minotaur|Atlantis|beanstalk|star-sword|pirate|submarine/);
    }
  }
});

test('recycled concepts remain category-compatible and match the selected primary-world subject', () => {
  for (const [category, tags, world] of [
    [MYTH, ['wizard'], 'wizard-observatory-hill'],
    [SEA, ['saber-tooth', 'riding'], 'living-lost-world-valley'],
    [SEA, ['dinosaur'], 'living-dinosaur-valley'],
    [PIRATE, ['parrot'], 'seven-chest-island'],
    [SPACE, ['mars'], 'mars-garden-habitat'],
    [HERO, ['atlantis'], 'atlantis-council-city'],
    [HERO, ['knight', 'arthur'], 'round-table-kingdom'],
  ]) {
    const adventure = buildDreamAdventure({ recycledConcepts: [{ category, tags }], random: () => 0.99 });
    assert.equal(adventure.category, category);
    assert.equal(adventure.cohesion.primaryWorld, world);
    assertCohesion(adventure.cohesion);
  }
});

test('ages 2, 6 and 8 preserve one world but calibrate play, clear quest, and witty complexity', () => {
  const options = { customDream: 'being a wizard', random: zero };
  const young = buildDreamAdventure({ ...options, age: 2 });
  const middle = buildDreamAdventure({ ...options, age: 6 });
  const older = buildDreamAdventure({ ...options, age: 8 });
  assert.equal(young.cohesion.primaryWorld, older.cohesion.primaryWorld);
  assert.match(young.challengeGuidance, /playful matching.*no combat, peril or scary pursuit.*Recast all quests as play/);
  assert.match(middle.challengeGuidance, /Ages 5-7: one clear quest/);
  assert.match(older.challengeGuidance, /Ages 8-10\+: bold, witty, complex quests; noninjuring/);
  for (const adventure of [young, middle, older]) {
    assert.match(adventure.challengeGuidance, /parent gentleness\/neurodivergent overrides/);
    assert.match(adventure.challengeGuidance, /seated, quiet and nonverbal/);
    assert.equal(JSON.parse(formatDreamAdventure(adventure)).challenge, adventure.challengeGuidance);
  }
});

test('all 400 formatted blueprints preserve world, three route locations, cast instructions and size cap', () => {
  for (const blueprint of ADVENTURE_BLUEPRINTS) {
    for (const age of [2, 8]) {
      const adventure = buildDreamAdventure({ age, usedSeedIds: allIds.filter(id => id !== blueprint.seedId), random: zero });
      assert.equal(adventure.seedId, blueprint.seedId);
      const formatted = formatDreamAdventure(adventure);
      assert.ok(formatted.length <= 1100, `${blueprint.seedId}: ${formatted.length}`);
      const parsed = JSON.parse(formatted);
      assert.equal(parsed.cohesion.world, adventure.cohesion.primaryWorld);
      assert.ok(parsed.cohesion.route.length >= 3);
      assert.equal(parsed.cohesion.cast.length, 2);
      assert.ok(parsed.cohesion.cast.every(member => member.length === 3 && member.every(Boolean)));
      assert.match(parsed.journey, /ONE connected world.*Introduce each.*reversal, earned win/);
      assert.equal(parsed.lore.sourceUrl, adventure.lore.sourceUrl);
      assert.equal(parsed.challenge, adventure.challengeGuidance);
    }
  }
});

test('exhausted custom-theme routes stay in ONE world and retain nonrepeating IDs and local approaches', () => {
  for (const dream of ['wizard', 'pirates and dinosaurs', 'astronaut and dinosaurs', 'being a magician', 'being a baker']) {
    const used = [...allIds];
    const realms = [...allRealms];
    const ids = new Set();
    const routes = new Set();
    const original = buildDreamAdventure({ customDream: dream, random: zero });
    for (let index = 0; index < 40; index += 1) {
      const adventure = buildDreamAdventure({ customDream: dream, usedSeedIds: used, visitedRealms: realms, random: () => 0.99 });
      assert.equal(adventure.cohesion.primaryWorld, original.cohesion.primaryWorld);
      assertCohesion(adventure.cohesion);
      assert.ok(!ids.has(adventure.seedId));
      assert.ok(!realms.includes(adventure.setting));
      assert.ok(!routes.has(adventure.cohesion.route.join(' / ')));
      for (const location of original.cohesion.route.filter(place => !/ approach \d+$/u.test(place))) assert.ok(adventure.cohesion.route.includes(location));
      ids.add(adventure.seedId);
      routes.add(adventure.cohesion.route.join(' / '));
      used.push(adventure.seedId);
      realms.push(adventure.setting);
    }
  }
});

test('currentWorld anchors an established world with bounded cast through exhausted seeds', () => {
  const dream = 'being a wizard';
  const first = buildDreamAdventure({ customDream: dream, random: zero });
  const established = [{ role: 'companion', character: 'Mira', motive: 'restore the village dawn' }];
  const used = [...allIds];
  const realms = [...allRealms];
  for (let index = 0; index < 12; index += 1) {
    const adventure = buildDreamAdventure({ customDream: dream, currentWorld: first.cohesion,
      supportingCast: established, usedSeedIds: used, visitedRealms: realms, random: () => 0.99 });
    assert.equal(adventure.cohesion.primaryWorld, first.cohesion.primaryWorld);
    assert.deepEqual(adventure.cohesion.supportingCast[0], established[0]);
    assert.ok(adventure.cohesion.supportingCast.some(member => member.role === 'opposition'));
    assert.doesNotMatch(JSON.stringify(adventure.cohesion), /dragon|minotaur|Atlantis|beanstalk/);
    used.push(adventure.seedId); realms.push(adventure.setting);
  }
  const requested = buildDreamAdventure({ customDream: 'wizard', requestedCompanions: ['Mira'], random: zero });
  assert.equal(requested.cohesion.supportingCast[0].character, 'Mira');
  assert.ok(!JSON.stringify(first).includes('Mira'));
  const named = buildDreamAdventure({ customDream: dream, currentWorld: 'My clockwork valley', random: zero });
  assert.equal(named.cohesion.primaryWorld, 'My clockwork valley');
  assert.match(named.coreAdventure, /wizard/);
  const mixed = buildDreamAdventure({ customDream: 'pirates and dinosaurs', random: zero });
  const continued = buildDreamAdventure({ customDream: 'pirates and dinosaurs', currentWorld: mixed.cohesion.primaryWorld, random: zero, usedSeedIds: [mixed.seedId] });
  assert.equal(continued.cohesion.primaryWorld, mixed.cohesion.primaryWorld);
  for (const location of mixed.cohesion.route.filter(place => !/ approach \d+$/u.test(place))) assert.ok(continued.cohesion.route.includes(location));
});

test('malformed option arrays and escaped oversized metadata do not break the bounded formatter', () => {
  const adventure = buildDreamAdventure({ customDream: 'wizard', supportingCast: null, requestedCompanions: {}, currentWorld: null, random: zero });
  assertCohesion(adventure.cohesion);
  const hostile = { ...adventure, primaryDream: '\u0000'.repeat(10000), cohesion: {
    primaryWorld: '\u0000'.repeat(1000), route: Array.from({ length: 100 }, () => '\u0000'.repeat(1000)),
    supportingCast: Array.from({ length: 100 }, () => ({ role: '\u0000'.repeat(1000), character: '\u0000'.repeat(1000), motive: '\u0000'.repeat(1000) })),
    causalRule: '\u0000'.repeat(1000),
  } };
  const formatted = formatDreamAdventure(hostile);
  assert.ok(formatted.length <= 1100);
  assert.doesNotThrow(() => JSON.parse(formatted));
  assert.equal(hostile.primaryDream.length, 10000);
});
