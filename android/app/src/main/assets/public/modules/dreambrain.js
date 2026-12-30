/**
 * DreamBrain: authored adventure ingredients, not 400 handwritten stories.
 * Ten cores per category x four compatible twists x two victories = 400
 * combination blueprints. Add cores or category ingredients to extend it.
 * Pure browser/Node ESM: no network, storage, user identifiers, or model calls.
 */
export const DREAMBRAIN_POLICY_VERSION = '2026-12-30-adventure-v1';
export const ADVENTURE_CATEGORIES = Object.freeze([
  'mythic-quests',
  'deep-sea-lost-worlds',
  'pirates-historical-legends',
  'space-new-planets',
  'child-hero-reimaginings',
]);
const [MYTH, SEA, PIRATE, SPACE, HERO] = ADVENTURE_CATEGORIES;

export const LORE_ANCHORS = Object.freeze([
  {
    id: 'blackbeard-wreck', kind: 'history',
    fact: 'Blackbeard\'s Queen Anne\'s Revenge ran aground near Beaufort Inlet in June 1718. Our pirate adventure is fictional, not a portrait of real piracy.',
    sourceUrl: 'https://www.dncr.nc.gov/blog/2026/04/15/queen-annes-revenge-c-86',
  },
  {
    id: 'ocean-sonar', kind: 'science',
    fact: 'Sonar uses sound waves to explore and map underwater features. Our bubble maps and talking sea creatures are make-believe.',
    sourceUrl: 'https://oceanservice.noaa.gov/facts/sonar.html',
  },
  {
    id: 'ocean-depth', kind: 'science',
    fact: 'Challenger Deep in the Mariana Trench is about 10,935 metres deep. Deep-sea travel here is fictional, not an activity to try.',
    sourceUrl: 'https://oceanservice.noaa.gov/facts/oceandepth.html',
  },
  {
    id: 'mars-gravity', kind: 'science',
    fact: 'Mars has about 0.377 times Earth\'s surface gravity. Our new planets and their magical rules are invented, not NASA discoveries.',
    sourceUrl: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/planet_table_ratio.html',
  },
  {
    id: 'moon-gravity', kind: 'science',
    fact: 'The Moon has about 0.166 times Earth\'s surface gravity, roughly one sixth. Our space rides are make-believe, not flight instructions.',
    sourceUrl: 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/planet_table_ratio.html',
  },
  {
    id: 'atlantis-legend', kind: 'legend',
    fact: 'Atlantis is a legendary island described in Plato\'s dialogues, not an established underwater civilisation.',
    sourceUrl: 'https://www.britannica.com/topic/Atlantis-legendary-island',
  },
  {
    id: 'arthur-legend', kind: 'legend',
    fact: 'Arthur and the Round Table belong to medieval legends; historians cannot confirm Arthur\'s existence. Our creatures are invented.',
    sourceUrl: 'https://www.britannica.com/topic/King-Arthur',
  },
  {
    id: 'beanstalk-tale', kind: 'legend',
    fact: 'Jack and the Beanstalk is a traditional fairy tale. Its sky-reaching magic plant is fantasy, not plant science.',
    sourceUrl: 'https://www.britannica.com/topic/Jack-and-the-Beanstalk',
  },
  {
    id: 'saber-cat', kind: 'science',
    fact: 'Smilodon was an extinct saber-toothed cat, not a tiger. Friendly riding cats and our lost-world valley are fantasy.',
    sourceUrl: 'https://nhm.org/stories/smilodon-saber-tooths-and-tigersoh-my',
  },
].map(Object.freeze));
const LORE_BY_ID = new Map(LORE_ANCHORS.map(lore => [lore.id, lore]));

// Each row explicitly authors [id, setting, core adventure, world rule, lore].
// Category-level twists and wins work with every core in their own category.
const CORE_ADVENTURES = {
  [MYTH]: [
    ['dragon-bells', 'a frost dragon\'s fortress above a frozen kingdom', 'Lead a frost dragon duel of magic mirrors; reverse its icy spell to free the bells and earn a sapphire crown.', 'Dragon duels use harmless illusion shields; solving the spell wins, not injury.', 'arthur-legend'],
    ['griffin-atlas', 'a griffin citadel over a volcanic dragon crater', 'Pilot a griffin past a volcanic dragon; redirect its illusion flares to unlock the lost atlas and win a ruby compass.', 'Volcanic flares are story magic; a griffin grants rides and sheltered routes.', 'arthur-legend'],
    ['minotaur-garden', 'a minotaur labyrinth beneath a bronze mountain', 'Challenge the minotaur in its shifting maze; map the false turns, reach the hidden vault and claim the maze-key.', 'The minotaur changes corridors, never harms visitors; a quiet exit is always available.', 'arthur-legend'],
    ['phoenix-bridge', 'a phoenix eyrie beyond a broken twilight bridge', 'Tame a wild phoenix by earning its trust; solve the broken bridge spell and fly together to recover the dawn jewel.', 'Phoenix fire is harmless golden light; taming means a freely chosen bond, never force.', 'arthur-legend'],
    ['sea-serpent-sky', 'a cloud serpent\'s sky lake above a sunken moon tower', 'Outwit the cloud serpent\'s whirlpool challenge; trace the true current to raise the moon tower and win its pearl compass.', 'Whirlpools are illusion puzzles; cloud boats have magical sheltered cabins.', 'arthur-legend'],
    ['wizard-clock', 'a wizard\'s observatory caught in a midnight time-rift', 'Break a wizard\'s time-rift loop; spot the missing minute, restart dawn and discover the hidden spellbook of seasons.', 'Clock spells reset rooms, not people; every loop leaves a clue the child can keep.', 'arthur-legend'],
    ['knight-orchard', 'a knight\'s silver orchard guarded by a thorn dragon', 'Lead a knightly quest through a thorn dragon\'s illusion duel; unravel its root spell and recover the silver acorn treasure.', 'Thorns are harmless story illusions; the dragon yields when its spell is understood.', 'arthur-legend'],
    ['troll-echo', 'a troll stronghold beyond a canyon of false echoes', 'Win a troll\'s echo challenge; expose the voice that leads in circles, open the stone gate and discover the thunder crystal.', 'Echoes create magical platforms with seated paths; the troll honours clever answers.', 'arthur-legend'],
    ['unicorn-lantern', 'a crystal wood sealed by a sphinx at the dawn gate', 'Solve the sphinx\'s three riddles with a unicorn guide; break the false-dawn spell and earn the star lantern treasure.', 'Riddles accept pictures or gestures; a wrong answer gives a clue, not punishment.', 'arthur-legend'],
    ['giant-kite', 'a giant\'s sky fortress inside a storm-monster illusion', 'Command a giant kite through a storm-monster challenge; find its quiet eye, dispel the illusion and recover the sky emerald.', 'Storm monsters are dissolving illusions; enchanted kite cabins shelter every rider.', 'arthur-legend'],
  ],
  [SEA]: [
    ['mermaid-maps', 'a mermaid chart chamber beyond a shifting reef', 'Lead a submarine rescue of mermaid explorers; decode a moving reef map and discover the hidden pearl city.', 'The story submarine stays dry with air and a rest pod; real reefs remain untouched.', 'ocean-sonar'],
    ['submarine-garden', 'a submarine at the legendary gates of Atlantis', 'Captain a submarine into Atlantis; outsmart the gate\'s false sonar echoes and recover the city\'s lost crystal crown.', 'Atlantis is invented; the submarine has magical air, shelter and automatic safe return.', 'atlantis-legend'],
    ['abyss-lights', 'a fictional submarine outpost in the Mariana Trench', 'Lead a Mariana Trench submarine rescue; trace a lost crew\'s beacon through false lights and discover the abyssal star pearl.', 'Trench travel is make-believe; all crews stay in sheltered cabins with air and warmth.', 'ocean-depth'],
    ['atlantis-doors', 'a legendary Atlantis vault guarded by a shell sphinx', 'Solve Atlantis\' shell sphinx riddles; reverse the closing-gate illusion and reveal the legendary city\'s gold archive.', 'The sphinx gives clues instead of threats; Atlantis and its treasure are fictional.', 'atlantis-legend'],
    ['whale-library', 'a whale-shaped archive beneath a drifting seafloor dome', 'Guide a submarine to the whale archive; decode a missing song to restore its beacon and uncover a lost ocean atlas.', 'Whales keep their distance; song maps and the moving archive are story inventions.', 'ocean-sonar'],
    ['coral-train', 'a coral railway crossing an invented underwater chasm', 'Command the coral rescue train; find the reversed track clue, reunite stranded explorers and discover a sunken temple.', 'Bubble train cabins have magical air; passengers can rest while the child solves the route.', 'ocean-sonar'],
    ['lost-world-cat', 'a hidden lost-world valley beyond a mirror waterfall', 'Ride a willing saber-toothed story-cat; outwit a mirror-monster challenge and discover the valley\'s moonstone vault.', 'Creature rides and monsters are fantasy; real wild animals need space, never imitation.', 'saber-cat'],
    ['mammoth-flowers', 'a lost-world mammoth pass beneath an illusion glacier', 'Lead a mammoth expedition past a false glacier; follow ancient tusk-shaped clues to discover a golden fossil hall.', 'Mammoths choose to help; the glacier is a story illusion and fossils stay protected.', 'saber-cat'],
    ['crystal-cavern', 'a submarine inside the Mariana Trench\'s invented crystal cavern', 'Navigate a submarine through crystal echoes; solve the cavern\'s shifting light lock and discover the trench\'s lost observatory.', 'Crystal caverns are invented; a sheltered return route never closes and no rock is removed.', 'ocean-depth'],
    ['turtle-time', 'a sea turtle\'s time-rift beside a legendary drowned palace', 'Follow a turtle through an ocean time-rift; spot the false century, restore the route home and discover a palace of star pearls.', 'Time-rifts are fantasy; travellers stay in a magic air bubble and wildlife is not disturbed.', 'ocean-sonar'],
  ],
  [PIRATE]: [
    ['blackbeard-chart', 'a sky-galleon following a fictional Blackbeard chart', 'Captain a sky-galleon on Blackbeard\'s treasure trail; decode the reversed chart to claim a chest of story gold.', 'Blackbeard clues are fictional; gold is earned through puzzles, never stolen.', 'blackbeard-wreck'],
    ['wreck-museum', 'an enchanted galleon above a protected wreck museum', 'Lead a wreck-map expedition; expose a decoy island, locate the fictional treasure vault and earn its golden ship medallion.', 'Real wrecks stay protected; all exploring happens inside an enchanted museum voyage.', 'blackbeard-wreck'],
    ['compass-islands', 'a sky-galleon among the upside-down compass islands', 'Pilot a sky-galleon through reversed compass islands; solve the northless route and discover the island of golden sails.', 'Magic compass rules are invented; the ship shelters its crew and offers seated command.', 'blackbeard-wreck'],
    ['lighthouse-stars', 'a pirate harbour beneath a lighthouse of false stars', 'Restore the lighthouse before the lost fleet turns astray; identify the false star and earn the harbour\'s pearl treasure.', 'The fleet waits in sheltered magic coves; lighthouse light has no real flame.', 'blackbeard-wreck'],
    ['treasure-kites', 'a treasure island hidden behind a sky-galleon kite maze', 'Race a rival sky-galleon to the treasure island; unravel the kite maze and unlock a chest of gold with the final sky riddle.', 'Rivals compete by navigation puzzles, never threats; earned treasure is shared fairly.', 'blackbeard-wreck'],
    ['sail-archive', 'a ghost-sail archive on a fictional Blackbeard voyage', 'Recover Blackbeard\'s missing story chart; reveal the invisible sail clue and discover a hidden golden astrolabe.', 'Ghost sails are harmless light illusions; the voyage is fiction, not real piracy.', 'blackbeard-wreck'],
    ['parrot-post', 'a parrot lookout above the island of seven locked chests', 'Decode a parrot\'s misleading message; choose the true treasure chest and win the gold key to seven forgotten islands.', 'Messages accept pictures and gestures; false chests give clues, never punishment.', 'blackbeard-wreck'],
    ['tide-clock', 'a pirate port where a magical tide-clock hides an island', 'Master the backwards tide-clock; lead the galleon to the revealed island and earn the treasure of its moon-gold vault.', 'Tides move by story magic; no real boating instructions and an adult handles real boats.', 'blackbeard-wreck'],
    ['shipwright-fair', 'a sky shipyard with a galleon missing its wind crystal', 'Restore a sky-galleon\'s lost wind crystal; solve the shipyard\'s false blueprint and fly to discover the cloud-gold reef.', 'Ship parts join by magic, without tools; the child commands from a sheltered cabin.', 'blackbeard-wreck'],
    ['captain-peace', 'a pirate captains\' council at the split treasure strait', 'Outsmart rival pirate captains at the split strait; join their half-charts, lead the fleet and unlock the shared gold treasury.', 'Captains honour clever bargains, never threats; nobody steals another crew\'s treasure.', 'blackbeard-wreck'],
  ],
  [SPACE]: [
    ['new-planet', 'a starship above a new planet with floating continents', 'Command a starship rescue on a new planet; decode its drifting continents to reunite explorers and discover a crystal ocean.', 'Starships have magical air and warmth; gravity rules and rescue routes are invented.', 'mars-gravity'],
    ['moon-orchestra', 'a zero-gravity moon station with a silent rescue beacon', 'Lead a zero-gravity space rescue; recover the moon beacon\'s drifting notes and unlock the lost lunar observatory.', 'The station has air and soft magnetic seats; its sound puzzle is inside, not in space.', 'moon-gravity'],
    ['mars-seeds', 'an imaginary Mars habitat with a frozen seed vault', 'Save the Mars seed vault; solve a reversed warmth code, restart the habitat garden and discover its hidden amber seed treasure.', 'The fictional habitat always supplies air and shelter; warmth codes are not real controls.', 'mars-gravity'],
    ['comet-mail', 'a starship caught beside a comet-shaped time-rift station', 'Break a starship\'s time-rift loop; recognise the message from tomorrow, rescue the survey crew and discover a comet crystal.', 'Comets and time-rifts are story inventions; the crew remains sheltered, never rides real comets.', 'moon-gravity'],
    ['ring-bridge', 'a ringed planet\'s sky city divided by drifting moon bridges', 'Lead a starship rescue across broken ring bridges; find the zero-gravity shortcut and discover the planet\'s buried star engine.', 'Magic bridges and sheltered pods support everyone, with seated and low-sensory routes.', 'mars-gravity'],
    ['robot-garden', 'a robot outpost on a new planet behind a mirror storm', 'Outwit a mirror-monster guarding a robot outpost; solve its repeating signal, restore the route and earn a robot star-key.', 'The monster is a harmless hologram; robots ask permission before helping anyone.', 'mars-gravity'],
    ['star-map', 'a starship observatory facing a maze of false constellations', 'Navigate a starship through false constellations; identify the missing star, rescue lost scouts and discover a sapphire planet.', 'Constellation routes are invented; scouts wait in sheltered capsules with air and warmth.', 'moon-gravity'],
    ['cloud-planet', 'a new cloud planet hiding a floating explorer citadel', 'Captain a starship into a cloud planet; decode the invisible beacon, rescue explorers and discover the hidden sky citadel.', 'Cloud platforms and starships use story magic, with protected cabins and no flight advice.', 'mars-gravity'],
    ['asteroid-library', 'a starship beside a drifting asteroid archive', 'Lead an asteroid rescue in zero-gravity; solve a drifting lock, recover the archive crew and discover the first star atlas.', 'Everyone stays in air-filled magical pods; asteroid rescue is fantasy, not a real procedure.', 'moon-gravity'],
    ['two-moon-fair', 'a new planet whose twin moons open a time-rift', 'Close a twin-moon time-rift; catch the false rhythm, bring the explorer fleet home and discover the planet\'s silver starstone.', 'Moon rhythms may be shown as lights; time-rifts are invented and crews remain sheltered.', 'mars-gravity'],
  ],
  [HERO]: [
    ['hero-beanstalk', 'a fairy-tale beanstalk reaching a giant\'s locked sky castle', 'Be the child who climbs the beanstalk; outwit the castle\'s echo giant, recover the lost harp and earn a golden bean.', 'Climbing is magical with leaf lifts and sheltered seats; the harp is returned, never stolen.', 'beanstalk-tale'],
    ['hero-round-table', 'a legendary Round Table beside the star-sword stone', 'Be the child who pulls the star-sword from stone; solve its oath riddle, break the frost spell and earn the kingdom\'s star crown.', 'The star-sword is a harmless light key for spells, never a real weapon or fighting lesson.', 'arthur-legend'],
    ['hero-atlantis', 'a child-commanded submarine beneath legendary Atlantis', 'Be Atlantis\' submarine captain; outwit a sea-monster illusion, rescue the lost council and discover the golden tide throne.', 'Atlantis and sea monsters are fictional; submarine cabins remain sheltered with air.', 'atlantis-legend'],
    ['hero-cloud-harp', 'a giant\'s cloud tower sealed by a sleeping thunder spell', 'Be the child who climbs to the cloud harp; uncover the silent note, undo the thunder spell and win the giant\'s sky sapphire.', 'The magic plant provides lifts; thunder can be quiet lights and the harp accepts gestures.', 'beanstalk-tale'],
    ['hero-knight-message', 'a knightly pass guarded by an enchanted frost dragon', 'Be the young knight who wins a frost dragon illusion duel; decipher its snow-runes, free the pass and earn a crystal shield.', 'Duels test harmless magic shields and clever choices, never injury or weapon techniques.', 'arthur-legend'],
    ['hero-bean-garden', 'a magic-bean garden beneath a vanished sky kingdom', 'Grow and climb a magic beanstalk; solve the giant\'s backwards gate riddle and discover the vanished kingdom\'s golden seed vault.', 'Beanstalks grow magical seated lifts; this is not real climbing or plant-growing advice.', 'beanstalk-tale'],
    ['hero-lake-council', 'an Arthurian lake hiding a star-sword and mirror dragon', 'Raise the star-sword from the lake; outwit the mirror dragon, restore the floating island and earn its moonstone treasure.', 'The star-sword is a harmless light key for spells; the dragon challenge harms nobody.', 'arthur-legend'],
    ['hero-shell-archive', 'an Atlantis archive lost inside a shell time-rift', 'Be the explorer who breaks Atlantis\' time-rift; decode the oldest shell, recover the city map and discover the pearl treasury.', 'Maps and time-rifts are invented; no historical discovery or real diving is claimed.', 'atlantis-legend'],
    ['hero-giant-goose', 'a giant\'s sky farm beyond a maze of golden clouds', 'Ride a willing giant goose through the false-cloud maze; rescue the lost harp keeper and earn a golden feather treasure.', 'The goose freely chooses to help; its magic saddle shelters riders and no eggs are taken.', 'beanstalk-tale'],
    ['hero-quest-council', 'a young Round Table facing a volcanic dragon\'s illusion castle', 'Lead the Round Table against a volcanic dragon\'s spell; solve the fire-rune challenge, free the castle and earn a ruby star-sword.', 'Dragon fire is harmless light; the star-sword is a spell key, not a weapon to imitate.', 'arthur-legend'],
  ],
};
const INGREDIENTS = {
  [MYTH]: {
    twists: [
      'The guardian\'s strongest spell hides a reversed rune; the child turns it into the final key.',
      'The glittering prize is a decoy; the child follows its shadow to the true vault.',
      'The guide forgets the last clue; the child spots the pattern and takes command.',
      'The gateway shifts after the first success; the child combines two clues to open a new route.',
    ],
    victories: [
      'The child breaks the spell, earns the treasure and wins the guardian\'s respect.',
      'The child outwits the illusion, restores the realm and reveals its hidden vault.',
    ],
    stations: ['frost-rune gate', 'dragon mirror arena', 'phoenix eyrie', 'sphinx riddle arch', 'volcanic illusion bridge', 'minotaur maze', 'star-sword vault', 'sheltered griffin roost'],
  },
  [SEA]: {
    twists: [
      'The brightest beacon is a false echo; the child compares two maps to find the real route.',
      'The current reverses at the final gate; the child decodes its rhythm to reach the hidden chamber.',
      'A tiny creature reveals the clue the expedition missed; the child replots the discovery route.',
      'The treasure map is incomplete; the child joins its two halves to reveal a sheltered passage.',
    ],
    victories: [
      'The child solves the ocean lock, reveals the treasure and brings the crew home.',
      'The child discovers the lost wonder; real reefs and relics remain untouched.',
    ],
    stations: ['submarine command dome', 'Atlantean gold gate', 'Mariana beacon canyon', 'false-sonar reef', 'shell sphinx vault', 'lost-world fossil hall', 'crystal echo lock', 'sheltered pearl outpost'],
  },
  [PIRATE]: {
    twists: [
      'Blackbeard\'s fictional chart points to a decoy; the child reads its reverse to reveal the gold route.',
      'A rival crew reaches the gate first but lacks the key; the child solves its riddle and bargains fairly.',
      'The compass spins near the prize; the child uses the sail shadows to chart a new approach.',
      'The parrot\'s clue sounds backwards; the child decodes it to find the chest beneath the false floor.',
    ],
    victories: [
      'The child unlocks the treasure, earns the gold and returns as fleet captain.',
      'The child wins the chart challenge, discovers the treasury and shares the gold.',
    ],
    stations: ['sky-galleon helm', 'Blackbeard chart vault', 'reverse-compass strait', 'ghost-sail arch', 'gold-chest island', 'parrot riddle lookout', 'moon-tide gate', 'sheltered treasure cabin'],
  },
  [SPACE]: {
    twists: [
      'The beacon repeats yesterday\'s signal; the child identifies the new pulse to break the route loop.',
      'Gravity reverses at the final lock; the child uses drifting symbols to reveal the hidden route.',
      'The robot\'s map shows a false destination; the child checks the star pattern and redirects the crew.',
      'The final code arrives as silent pictures; the child joins their clues to complete the mission.',
    ],
    victories: [
      'The child solves the space lock, earns a star crystal and completes the mission.',
      'The child restores the beacon, brings crews home and charts a new planet.',
    ],
    stations: ['starship command dome', 'asteroid rescue beacon', 'zero-gravity lock', 'time-rift observatory', 'false-star maze', 'twin-moon gateway', 'crystal planet vault', 'sheltered scout capsule'],
  },
  [HERO]: {
    twists: [
      'The famous knight or giant cannot solve the final clue; the child takes command and finds the key.',
      'The obvious prize is an illusion; the child spots its missing shadow and reveals the real treasure.',
      'The old tale\'s route loops back; the child invents a magical seated path beyond the final gate.',
      'The guardian changes the last riddle; the child combines everyone\'s clues and chooses a new ending.',
    ],
    victories: [
      'The child breaks the spell, earns the treasure and becomes the realm\'s hero.',
      'The child outwits the guardian, restores the wonder and shares the reward.',
    ],
    stations: ['beanstalk leaf lift', 'star-sword stone', 'giant echo gate', 'frost dragon arena', 'Atlantean submarine dock', 'cloud-harp vault', 'golden goose maze', 'sheltered Round Table tower'],
  },
};

export const ADVENTURE_BLUEPRINTS = Object.freeze(ADVENTURE_CATEGORIES.flatMap(category =>
  CORE_ADVENTURES[category].flatMap(([id, setting, coreAdventure, worldRule, loreId]) =>
    INGREDIENTS[category].twists.flatMap((twist, twistIndex) =>
      INGREDIENTS[category].victories.map((victory, victoryIndex) => Object.freeze({
        seedId: `adventure-v1-${category}-${id}-t${twistIndex + 1}-v${victoryIndex + 1}`,
        category, setting, coreAdventure, worldRule, twist, victory, loreId,
      })),
    ),
  ),
));

// The vocabulary is authored, closed, and deliberately English-only. Unknown
// language/text is skipped rather than guessed. Aliases are input only: output
// consists exclusively of these lowercase IDs, never aliases or raw strings.
const TAXONOMY_ROWS = [
  ['dragon', [MYTH], 'dragon quests', ['dragon', 'dragons']],
  ['wizard', [MYTH], 'wizardry', ['wizard', 'wizards']],
  ['knight', [MYTH, HERO], 'knightly quests', ['knight', 'knights']],
  ['griffin', [MYTH], 'griffins', ['griffin', 'griffins', 'gryphon', 'gryphons']],
  ['phoenix', [MYTH], 'phoenixes', ['phoenix', 'phoenixes']],
  ['unicorn', [MYTH], 'unicorns', ['unicorn', 'unicorns']],
  ['troll', [MYTH], 'troll challenges', ['troll', 'trolls']],
  ['minotaur', [MYTH], 'a minotaur labyrinth', ['minotaur', 'minotaurs']],
  ['monster', [MYTH], 'imaginary monster challenges', ['monster', 'monsters', 'friendly monster', 'friendly monsters']],
  ['giant', [MYTH, HERO], 'fairy-tale giants', ['giant', 'giants']],
  ['castle', [MYTH, HERO], 'an enchanted castle', ['castle', 'castles']],
  ['magic', [MYTH, HERO], 'story magic', ['magic', 'magical']],
  ['quest', [MYTH, HERO], 'a legendary quest', ['quest', 'quests']],
  ['mermaid', [SEA], 'mermaids', ['mermaid', 'mermaids']],
  ['submarine', [SEA], 'a pretend submarine', ['submarine', 'submarines']],
  ['ocean', [SEA], 'the story ocean', ['ocean', 'oceans', 'sea', 'deep sea', 'underwater']],
  ['coral', [SEA], 'a coral world', ['coral', 'reef', 'reefs', 'coral reef']],
  ['whale', [SEA], 'whales', ['whale', 'whales']],
  ['sea-turtle', [SEA], 'sea turtles', ['turtle', 'turtles', 'sea turtle', 'sea turtles']],
  ['sea-serpent', [SEA, MYTH], 'a mythical sea serpent', ['sea serpent', 'sea serpents']],
  ['lost-world', [SEA], 'an imaginary lost world', ['lost world', 'lost worlds']],
  ['saber-tooth', [SEA], 'an imaginary saber-toothed cat', ['saber tooth', 'sabre tooth', 'saber toothed cat', 'sabre toothed cat', 'saber tooth tiger', 'sabre tooth tiger', 'saber toothed tiger', 'sabre toothed tiger', 'smilodon']],
  ['mammoth', [SEA], 'lost-world mammoths', ['mammoth', 'mammoths']],
  ['dinosaur', [SEA], 'story dinosaurs', ['dinosaur', 'dinosaurs']],
  ['atlantis', [SEA, HERO], 'legendary Atlantis', ['atlantis']],
  ['pirate', [PIRATE], 'pirate voyages', ['pirate', 'pirates']],
  ['blackbeard', [PIRATE], 'a fictional Blackbeard treasure voyage', ['blackbeard']],
  ['shipwreck', [PIRATE, SEA], 'a protected shipwreck museum model', ['shipwreck', 'shipwrecks']],
  ['sailing', [PIRATE], 'pretend sailing', ['sail', 'sailing', 'sailing ship']],
  ['parrot', [PIRATE], 'parrots', ['parrot', 'parrots']],
  ['lighthouse', [PIRATE], 'a story lighthouse', ['lighthouse', 'lighthouses']],
  ['compass', [PIRATE, MYTH], 'an imaginary compass', ['compass', 'compasses']],
  ['treasure', [PIRATE, MYTH, SEA, HERO], 'shared story treasure', ['treasure', 'treasures', 'treasure chest']],
  ['map', ADVENTURE_CATEGORIES, 'picture maps', ['map', 'maps', 'mapping']],
  ['island', [PIRATE, SEA, HERO], 'a story island', ['island', 'islands']],
  ['space', [SPACE], 'outer space', ['space', 'outer space']],
  ['new-planet', [SPACE], 'a new imaginary planet', ['new planet', 'new planets', 'planet', 'planets']],
  ['moon', [SPACE], 'the Moon', ['moon', 'moons', 'lunar']],
  ['mars', [SPACE], 'an imaginary Mars habitat', ['mars']],
  ['rocket', [SPACE], 'a pretend rocket', ['rocket', 'rockets', 'spaceship', 'space ship']],
  ['astronaut', [SPACE], 'story astronauts', ['astronaut', 'astronauts']],
  ['robot', [SPACE], 'explorer robots', ['robot', 'robots']],
  ['alien', [SPACE], 'imagined space neighbours', ['alien', 'aliens']],
  ['comet', [SPACE], 'a pretend comet station', ['comet', 'comets']],
  ['asteroid', [SPACE], 'a pretend asteroid dome', ['asteroid', 'asteroids']],
  ['star', [SPACE, MYTH], 'stars', ['star', 'stars', 'starlight']],
  ['gravity', [SPACE], 'zero-gravity puzzles', ['gravity', 'low gravity']],
  ['beanstalk', [HERO], 'a fairy-tale beanstalk', ['beanstalk', 'bean stalk', 'jack and the beanstalk']],
  ['arthur', [HERO], 'a reimagined Arthurian hero quest', ['arthur', 'king arthur']],
  ['round-table', [HERO], 'the legendary Round Table', ['round table']],
  ['child-hero', [HERO], 'being the child hero', ['hero', 'child hero', 'being the hero']],
  ['harp', [HERO, MYTH], 'a story harp', ['harp', 'harps']],
  ['flying', [SPACE, MYTH, HERO], 'a magical or pretend flight', ['fly', 'flying', 'flight']],
  ['riding', [SEA, MYTH, HERO], 'a willing imaginary creature ride', ['ride', 'riding']],
];
const TAXONOMY = new Map(TAXONOMY_ROWS.map(([id, categories, label, aliases]) =>
  [id, Object.freeze({ categories: Object.freeze([...categories]), label, aliases: Object.freeze(aliases) })]));
const normalText = text => text.toLowerCase().replace(/[\u2010-\u2015-]/gu, ' ').replace(/\s+/gu, ' ').trim();
const ALIASES = TAXONOMY_ROWS.flatMap(([id, , , aliases]) =>
  [id, ...aliases].map(alias => ({ id, words: normalText(alias).split(' ') })))
  .sort((a, b) => b.words.length - a.words.length || a.id.localeCompare(b.id));
const FILLERS = new Set('i me my we our want wants wanted dream dreams dreaming dreamed about of to a an the and with in on for as am is be being would like go going visit visiting explore exploring discover discovering find finding friendly kind gentle pretend imaginary story please adventure adventures new'.split(' '));
const UNSAFE = /\b(?:kill(?:ing|ed|s)?|murder|blood|bloody|gore|cruel(?:ty)?|torture|hurt(?:ing)?|attack(?:ing|s)?|fight(?:ing|s)?|combat|war|weapon(?:s)?|gun(?:s)?|pistol(?:s)?|rifle(?:s)?|cannon(?:s)?|bomb(?:s)?|shoot(?:ing)?|stab(?:bing)?|steal(?:ing)?|death|dead|drown(?:ing)?|naked|sex(?:ual)?|suicide|abuse|hate)\b/iu;

// Private genre hint only: unlike vault normalization, unknown custom words are
// ignored. Only closed aliases vote; no raw words, tags or concept are returned
// or persisted. Exact custom text still belongs to the parent's safety handling.
function customCategoryFor(dream) {
  const tokens = normalText(dream).replace(/[^a-z\s]/gu, ' ').split(/\s+/u).filter(Boolean);
  const tags = new Set();
  for (let position = 0; position < tokens.length;) {
    const match = ALIASES.find(alias => alias.words.every((word, offset) => tokens[position + offset] === word));
    if (match) {
      tags.add(match.id);
      position += match.words.length;
    } else {
      position += 1;
    }
  }
  if (!tags.size) return undefined;
  // Prefer a genre compatible with all hints; otherwise use the dominant genre
  // with category order as a stable tie-breaker. Repeating a word gives no votes.
  const compatible = categoriesFor([...tags]);
  if (compatible.length) return compatible[0];
  return ADVENTURE_CATEGORIES.map(category => ({
    category, score: [...tags].filter(tag => TAXONOMY.get(tag).categories.includes(category)).length,
  })).sort((a, b) => b.score - a.score)[0].category;
}

function exactRecord(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const ownKeys = Reflect.ownKeys(value);
  return ownKeys.length === keys.length && ownKeys.every(key =>
    typeof key === 'string' && keys.includes(key) &&
    Object.getOwnPropertyDescriptor(value, key)?.enumerable === true &&
    Object.hasOwn(Object.getOwnPropertyDescriptor(value, key), 'value'));
}
function categoriesFor(tags) {
  return ADVENTURE_CATEGORIES.filter(category =>
    tags.every(tag => TAXONOMY.get(tag)?.categories.includes(category)));
}
function canonicalConcept(category, tags) {
  return Object.freeze({ category, tags: Object.freeze([...tags].sort()) });
}

/**
 * Vault contract: exactly {category,tags}, with only closed authored IDs.
 * Extra fields (including conceptId) are rejected here, not silently projected.
 * Tags must all be compatible with the supplied category. No raw text is stored.
 */
export function validateDreamConcept(value) {
  try {
    if (!exactRecord(value, ['category', 'tags'])) return null;
    if (!ADVENTURE_CATEGORIES.includes(value.category) || !Array.isArray(value.tags)) return null;
    const tags = value.tags;
    if (!tags.length || tags.length > TAXONOMY.size ||
        Reflect.ownKeys(tags).length !== tags.length + 1 ||
        Object.getPrototypeOf(tags) !== Array.prototype) return null;
    for (let index = 0; index < tags.length; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(tags, String(index));
      if (!descriptor || !Object.hasOwn(descriptor, 'value') ||
          typeof descriptor.value !== 'string' || !TAXONOMY.has(descriptor.value)) return null;
    }
    if (new Set(tags).size !== tags.length || !categoriesFor(tags).includes(value.category)) return null;
    return canonicalConcept(value.category, tags);
  } catch {
    return null; // Malformed/proxy/accessor documents fail closed as well.
  }
}

/**
 * Return ONLY {category,tags}, or null. Known supplied identifiers are removed
 * from input before parsing; any other unknown word/name/UID/location, unsafe
 * word, URL, number, symbol, or incompatible category combination rejects it.
 * There is intentionally no hash or name-derived ID: the parent vault owns IDs.
 */
export function normalizeDreamConcept(raw, { identifiers = [] } = {}) {
  if (typeof raw !== 'string') return validateDreamConcept(raw);
  if (!raw.trim() || raw.length > 4096) return null;
  let text = normalText(raw);
  if (UNSAFE.test(text)) return null;
  if (Array.isArray(identifiers)) {
    // Whole-token masking, never substring masking (e.g. Tom in 'tomorrow').
    for (const identifier of identifiers) {
      if (typeof identifier !== 'string' || !identifier.trim()) continue;
      const words = normalText(identifier);
      if (!/^[a-z]+(?: [a-z]+)*$/u.test(words)) continue;
      text = text.replace(new RegExp(`(^| )${words}(?= |$)`, 'gu'), '$1');
    }
  }
  // Limited punctuation is grammatical only. Email/URL/UID syntax is refused.
  if (/[^a-z\s,.!?]/u.test(text)) return null;
  const tokens = text.replace(/[,.!?]/gu, ' ').split(/\s+/u).filter(Boolean);
  const tags = new Set();
  for (let position = 0; position < tokens.length;) {
    const match = ALIASES.find(alias => alias.words.every((word, offset) => tokens[position + offset] === word));
    if (match) {
      tags.add(match.id);
      position += match.words.length;
    } else if (FILLERS.has(tokens[position])) {
      position += 1;
    } else {
      return null;
    }
  }
  if (!tags.size) return null;
  const sortedTags = [...tags].sort();
  const categories = categoriesFor(sortedTags);
  return categories.length ? canonicalConcept(categories[0], sortedTags) : null;
}

function recycledConcept(value) {
  const direct = validateDreamConcept(value);
  if (direct) return direct;
  // Only the builder tolerates the parent vault's SHA-256 envelope. Even here,
  // reject ALL other extra keys and validate the category/tags again. The ID is
  // ledger metadata only; formatDreamAdventure never sends it to the story.
  try {
    if (!exactRecord(value, ['category', 'tags', 'conceptId']) ||
        typeof value.conceptId !== 'string' || !/^[a-f0-9]{64}$/u.test(value.conceptId)) return null;
    const concept = validateDreamConcept({ category: value.category, tags: value.tags });
    return concept ? Object.freeze({ ...concept, conceptId: value.conceptId }) : null;
  } catch {
    return null;
  }
}
function chooseIndex(length, random) {
  let draw = 0;
  try { draw = typeof random === 'function' ? random() : 0; } catch { /* deterministic fallback */ }
  if (typeof draw !== 'number' || !Number.isFinite(draw)) draw = 0;
  return Math.floor(Math.min(Math.max(draw, 0), 1 - Number.EPSILON) * length);
}
const realmKey = realm => realm.normalize('NFKC').trim().toLowerCase();
function proceduralBlueprint(category, used, excluded, random) {
  const prefix = `procedural-v1-${category}-`;
  // BigInt avoids a numeric ceiling or wraparound. Each call skips every used
  // ordinal or realm, including supplied IDs. It never resets the catalogue.
  const base = ADVENTURE_BLUEPRINTS.filter(blueprint => blueprint.category === category);
  const chosen = base[chooseIndex(base.length, random)];
  let ordinal = 0n;
  const settingFor = value => `${chosen.setting}; fresh ${category} realm ${value}`;
  // Finite input sets can exclude only finitely many unique IDs/settings.
  while (used.has(`${prefix}${ordinal}`) || excluded.has(realmKey(settingFor(ordinal)))) ordinal += 1n;
  const stations = INGREDIENTS[category].stations;
  // A bijective authored-station route gives successive procedural blueprints
  // different narrative routes, not just a fresh ID on an identical blueprint.
  let routeNumber = ordinal + 1n;
  const route = [];
  while (routeNumber > 0n) {
    routeNumber -= 1n;
    route.push(stations[Number(routeNumber % BigInt(stations.length))]);
    routeNumber /= BigInt(stations.length);
  }
  return Object.freeze({
    ...chosen, seedId: `${prefix}${ordinal}`,
    setting: settingFor(ordinal),
    worldRule: `${chosen.worldRule} Follow the route: ${route.reverse().join(' then ')}.`,
    twist: `${chosen.twist} A route marker offers a new picture puzzle.`,
  });
}
function guidanceFor(age, category) {
  const calibratedAge = typeof age === 'string' && /^\d+(?:\.\d+)?$/u.test(age.trim()) ? Number(age) : age;
  const young = typeof calibratedAge === 'number' && Number.isFinite(calibratedAge) && calibratedAge <= 4;
  const challenge = young
    ? 'Ages 2-4: playful matching, choosing and helping; no combat, peril or scary pursuit. Recast all quests as play.'
    : 'Ages 5+: bold quests, non-graphic imaginary duels. No cruelty, gore, real-weapon instructions or danger imitation.';
  const context = category === PIRATE ? ' Pirates are fictional.' : '';
  return `${challenge} Respect parent gentleness/neurodivergent overrides; offer seated, quiet and nonverbal choices, help and rest; end safely.${context}`;
}

export function buildDreamAdventure({
  customDream = '', usedSeedIds = [], age = 7, random = Math.random, recycledConcepts = [],
  recentRealms = [], visitedRealms = [], excludedRealms = [],
} = {}) {
  const dream = typeof customDream === 'string' ? customDream.trim() : '';
  const used = new Set(Array.isArray(usedSeedIds) ? usedSeedIds.filter(id => typeof id === 'string') : []);
  const excluded = new Set([recentRealms, visitedRealms, excludedRealms].flatMap(realms =>
    Array.isArray(realms) ? realms.filter(realm => typeof realm === 'string').map(realmKey) : []));
  const concepts = Array.isArray(recycledConcepts) ? recycledConcepts.map(recycledConcept)
    .filter(concept => concept && (!concept.conceptId || !used.has(`vault:${concept.conceptId}`))) : [];
  // Custom dreams outrank both the vault and random dream ideas. A known custom
  // theme can select its category; unknown custom text is kept exactly, not parsed
  // into the concept vault. Parent safety/prompt handling remains responsible.
  const customConcept = dream ? normalizeDreamConcept(dream) : null;
  const concept = !dream && concepts.length ? concepts[chooseIndex(concepts.length, random)] : null;
  const preferredCategory = customConcept?.category || (dream ? customCategoryFor(dream) : concept?.category);
  const available = ADVENTURE_BLUEPRINTS.filter(blueprint =>
    !used.has(blueprint.seedId) && !excluded.has(realmKey(blueprint.setting)) &&
    (!preferredCategory || blueprint.category === preferredCategory));
  const category = preferredCategory || ADVENTURE_CATEGORIES[chooseIndex(ADVENTURE_CATEGORIES.length, random)];
  const blueprint = available.length
    ? available[chooseIndex(available.length, random)]
    : proceduralBlueprint(category, used, excluded, random);
  const primaryDream = dream || (concept
    ? `A dream about ${concept.tags.map(tag => TAXONOMY.get(tag).label).join(', ')}.`
    : blueprint.coreAdventure);
  return Object.freeze({
    ...blueprint,
    seedId: concept?.conceptId ? `vault:${concept.conceptId}` : blueprint.seedId,
    lore: LORE_BY_ID.get(blueprint.loreId),
    primaryDream,
    challengeGuidance: guidanceFor(age, blueprint.category),
    ...(concept?.conceptId ? { recycledConcept: concept } : {}),
  });
}

/** Compact, valid JSON <= 1100 UTF-16 characters, including escaped input.
 * Full primaryDream remains untouched on the adventure for the parent prompt;
 * this summary is explicitly allowed to shorten it. No unsafe string slicing
 * of JSON or surrogate pairs. The full lore URL lives on adventure.lore.
 */
export function formatDreamAdventure(adventure) {
  if (!adventure || typeof adventure !== 'object') return '{}';
  const clip = (value, max) => {
    const characters = Array.from(typeof value === 'string' ? value : '');
    return characters.length <= max ? characters.join('') : `${characters.slice(0, Math.max(0, max - 1)).join('')}…`;
  };
  const limits = { dream: 160, setting: 75, quest: 100, rule: 90, twist: 90, win: 90, fact: 145, challenge: 260 };
  const lore = LORE_BY_ID.get(adventure.loreId);
  const render = () => JSON.stringify({
    category: ADVENTURE_CATEGORIES.includes(adventure.category) ? adventure.category : '',
    dream: clip(adventure.primaryDream, limits.dream),
    setting: clip(adventure.setting, limits.setting),
    quest: clip(adventure.coreAdventure, limits.quest),
    rule: clip(adventure.worldRule, limits.rule),
    twist: clip(adventure.twist, limits.twist),
    win: clip(adventure.victory, limits.win),
    lore: lore ? { id: lore.id, kind: lore.kind, fact: clip(lore.fact, limits.fact), sourceUrl: lore.sourceUrl } : null,
    challenge: clip(adventure.challengeGuidance, limits.challenge),
  });
  let output = render();
  const order = ['fact', 'rule', 'twist', 'setting', 'win', 'quest', 'dream', 'challenge'];
  while (output.length > 1100) {
    const storyKeys = order.filter(candidate => candidate !== 'challenge' && limits[candidate] > 20);
    const candidates = storyKeys.length ? storyKeys : order.filter(candidate => limits[candidate] > 0);
    const key = candidates.sort((a, b) => limits[b] - limits[a])[0];
    if (!key) break;
    limits[key] = Math.max(0, limits[key] - 10);
    output = render();
  }
  return output;
}
