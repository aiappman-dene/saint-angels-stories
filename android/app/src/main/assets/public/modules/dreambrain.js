/**
 * DreamBrain: authored adventure ingredients, not 400 handwritten stories.
 * Ten cores per category x four compatible twists x two victories = 400
 * combination blueprints. Add cores or category ingredients to extend it.
 * Pure browser/Node ESM: no network, storage, user identifiers, or model calls.
 */
export const DREAMBRAIN_POLICY_VERSION = '2026-12-30-cohesive-v2';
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
// Each core has its own connected world contract below; no category-wide stations.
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
    ['mammoth-flowers', 'a lost-world mammoth pass beneath an illusion glacier', 'Lead a living mammoth expedition through the flower pass; expose the false glacier, reunite the herd and discover its golden valley.', 'Mammoths choose to help; the glacier is a story illusion and fossils stay protected.', 'saber-cat'],
    ['crystal-cavern', 'a submarine inside the Mariana Trench\'s invented crystal cavern', 'Navigate a submarine through crystal echoes; solve the cavern\'s shifting light lock and discover the trench\'s lost observatory.', 'Crystal caverns are invented; a sheltered return route never closes and no rock is removed.', 'ocean-depth'],
    ['turtle-time', 'a sea turtle\'s time-rift beside a legendary drowned palace', 'Follow a turtle through an ocean time-rift; spot the false century, restore the route home and discover a palace of star pearls.', 'Time-rifts are fantasy; travellers stay in a magic air bubble and wildlife is not disturbed.', 'ocean-sonar'],
  ],
  [PIRATE]: [
    ['blackbeard-chart', 'a galleon following a fictional Blackbeard chart', 'Captain a galleon on Blackbeard\'s treasure trail; decode the reversed chart to claim a chest of story gold.', 'Blackbeard clues are fictional; gold is earned through puzzles, never stolen.', 'blackbeard-wreck'],
    ['wreck-museum', 'a galleon sailing a protected wreck coast', 'Lead a living crew along the wreck coast; expose a decoy island, discover the sheltered harbour and earn its golden ship medallion.', 'Real wrecks stay protected; the crew sails a fictional coast without taking relics.', 'blackbeard-wreck'],
    ['compass-islands', 'a galleon among the upside-down compass islands', 'Pilot a galleon through reversed compass islands; solve the northless route and discover the island of golden sails.', 'Magic compass rules are invented; the ship shelters its crew and offers seated command.', 'blackbeard-wreck'],
    ['lighthouse-stars', 'a pirate harbour beneath a lighthouse of false stars', 'Restore the lighthouse before the lost fleet turns astray; identify the false star and earn the harbour\'s pearl treasure.', 'The fleet waits in sheltered magic coves; lighthouse light has no real flame.', 'blackbeard-wreck'],
    ['treasure-kites', 'a treasure island hidden behind a galleon kite maze', 'Race a rival galleon to the treasure island; unravel the kite maze and unlock a chest of gold with the final sea riddle.', 'Rivals compete by navigation puzzles, never threats; earned treasure is shared fairly.', 'blackbeard-wreck'],
    ['sail-archive', 'a ghost-sail archive on a fictional Blackbeard voyage', 'Recover Blackbeard\'s missing story chart; reveal the invisible sail clue and discover a hidden golden astrolabe.', 'Ghost sails are harmless light illusions; the voyage is fiction, not real piracy.', 'blackbeard-wreck'],
    ['parrot-post', 'a parrot lookout above the island of seven locked chests', 'Decode a parrot\'s misleading message; choose the true treasure chest and win the gold key to seven forgotten islands.', 'Messages accept pictures and gestures; false chests give clues, never punishment.', 'blackbeard-wreck'],
    ['tide-clock', 'a pirate port where a magical tide-clock hides an island', 'Master the backwards tide-clock; lead the galleon to the revealed island and earn the treasure of its moon-gold vault.', 'Tides move by story magic; no real boating instructions and an adult handles real boats.', 'blackbeard-wreck'],
    ['shipwright-fair', 'a seaside shipyard with a galleon missing its wind crystal', 'Restore a galleon\'s lost wind crystal; solve the shipyard\'s false blueprint and sail to discover the golden reef.', 'Ship parts join by magic, without tools; the child commands from a sheltered cabin.', 'blackbeard-wreck'],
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
// Authored geography and living roles belong to ONE core, never its category.
// Row: primary world, connected route, guide, guide motive, opposition, motive,
// goal, causal rule. Opposition may be a mistaken belief or willing competitor.
const WORLD_ROWS = {
  'dragon-bells': ['frost-dragon-kingdom', ['kingdom quay', 'fortress ascent', 'bell courtyard'], 'Iona the bellkeeper', 'free the kingdom bells', 'frost dragon', 'protect the bell song', 'free the bells', 'Mirror shields reflect the icy spell; the child redirects it to free the bells.'],
  'griffin-atlas': ['griffin-crater-citadel', ['citadel roost', 'crater rim', 'atlas terrace'], 'Ari the griffin', 'recover the flight atlas', 'volcanic dragon', 'shelter its crater', 'recover the atlas', 'Illusion flares reveal updrafts; the child steers around them to the atlas.'],
  'minotaur-garden': ['bronze-mountain-labyrinth', ['mountain garden', 'root corridor', 'maze heart'], 'Neri the gardener', 'find the lost garden map', 'minotaur', 'keep the maze growing', 'map the maze', 'Living roots turn corridors; mapping their growth reveals the maze heart.'],
  'phoenix-bridge': ['twilight-phoenix-cliffs', ['cliff village', 'twilight bridge', 'phoenix eyrie'], 'Rin the bridgekeeper', 'rejoin the cliff villages', 'wary phoenix', 'protect its eyrie', 'recover the dawn jewel', 'Trust lets the phoenix light the bridge; the child earns a willing flight.'],
  'sea-serpent-sky': ['cloud-serpent-lake', ['lake landing', 'current channel', 'moon tower'], 'Uma the cloud boater', 'restore the lake route', 'cloud serpent', 'guard the true current', 'raise the moon tower', 'Matching currents lift the tower; the child follows the real flow by boat.'],
  'wizard-clock': ['wizard-observatory-hill', ['hill village', 'clock stair', 'dawn observatory'], 'Orin the apprentice', 'bring dawn to the hill', 'wizard clockkeeper', 'save a lost minute', 'restart dawn', 'Each time loop keeps one clue; the child restores the missing minute.'],
  'knight-orchard': ['silver-orchard-kingdom', ['orchard village', 'root trail', 'silver grove'], 'Ada the young knight', 'restore the orchard paths', 'thorn dragon', 'protect the silver acorn', 'recover the silver acorn', 'Illusion roots follow reflected light; the child untangles their spell.'],
  'troll-echo': ['troll-echo-canyon', ['canyon camp', 'echo ledge', 'troll stronghold'], 'Bo the canyon courier', 'deliver the true message', 'echo troll', 'keep false voices out', 'find the thunder crystal', 'Real echoes repeat once; the child compares voices along the canyon.'],
  'unicorn-lantern': ['crystal-wood', ['woodland camp', 'crystal trail', 'dawn clearing'], 'Lumi the unicorn', 'bring dawn to the wood', 'sphinx', 'test careful listening', 'restore true dawn', 'Riddles reveal false dawn; clues along the trail light the star lantern.'],
  'giant-kite': ['giant-sky-fortress', ['kite harbour', 'sheltered sky channel', 'fortress courtyard'], 'Fen the kite pilot', 'rejoin the sky community', 'storm illusion keeper', 'hide the quiet sky eye', 'recover the sky emerald', 'Still light marks the illusion eye; the child steers the sheltered kite there.'],
  'mermaid-maps': ['mermaid-reef-city', ['submarine dock', 'reef channel', 'pearl city'], 'Mira the mermaid scout', 'rejoin her explorers', 'shifting reef', 'follow the changing tide', 'reunite the explorers', 'Sonar echoes map the reef; comparing passes reveals the safe city channel.'],
  'submarine-garden': ['atlantis-garden-city', ['submarine mooring', 'garden canal', 'city square'], 'Neri the city gardener', 'restore the city garden', 'false sonar echoes', 'repeat old city routes', 'recover the crystal crown', 'Comparing echoes with canal shapes reveals the living city route.'],
  'abyss-lights': ['trench-beacon-expedition', ['submarine outpost', 'beacon canyon', 'crew refuge'], 'Kai the crew navigator', 'rejoin the survey crew', 'false beacon lights', 'reflect crystal walls', 'reunite the lost crew', 'New beacon pulses differ from reflections; the child traces them to the crew.'],
  'atlantis-doors': ['atlantis-shell-city', ['city dock', 'shell promenade', 'archive square'], 'Tala the archivist', 'reopen the city stories', 'shell sphinx', 'protect fragile stories', 'reveal the gold archive', 'Shell patterns repeat through the city; the child connects them for the sphinx.'],
  'whale-library': ['whale-archive-dome', ['dome dock', 'song channel', 'archive atrium'], 'Ola the song librarian', 'restore the archive beacon', 'missing song', 'drift beyond the dome', 'restore the song beacon', 'Each channel carries a verse; joining them restores the archive beacon.'],
  'coral-train': ['coral-railway-world', ['train depot', 'coral junction', 'explorer station'], 'Pip the conductor', 'reunite waiting explorers', 'reversed rail signals', 'follow an old timetable', 'reunite the explorers', 'Signals mirror the old route; the child compares tracks and redirects the train.'],
  'lost-world-cat': ['living-lost-world-valley', ['waterfall landing', 'fern trail', 'moonstone meadow'], 'Sola the story-cat', 'find her valley family', 'mirror illusion', 'repeat the wrong trail', 'discover the moonstone valley', 'True pawprints continue past reflections; the child and willing cat follow them.'],
  'mammoth-flowers': ['living-mammoth-valley', ['valley camp', 'flower pass', 'herd meadow'], 'Mallow the mammoth', 'rejoin the wandering herd', 'false glacier illusion', 'hide the flower pass', 'reunite the mammoth herd', 'Flowers show the real warm pass; the child follows them through the illusion.'],
  'crystal-cavern': ['trench-crystal-cavern', ['submarine berth', 'echo gallery', 'observatory basin'], 'Elio the surveyor', 'reach the old observatory', 'crystal reflections', 'multiply the light signals', 'discover the observatory', 'Matching echo and light reveals the navigable cavern, not a new world.'],
  'turtle-time': ['turtle-palace-coast', ['bubble dock', 'turtle channel', 'palace lagoon'], 'Tavi the turtle guide', 'restore her home route', 'false time current', 'repeat a vanished tide', 'restore the route home', 'Shell growth marks the true century; the child returns the bubble to its tide.'],
  'blackbeard-chart': ['blackbeard-chart-voyage', ['galleon harbour', 'chart strait', 'treasure island cove'], 'Nell the navigator', 'complete the crew chart', 'reversed chart', 'conceal the story prize', 'discover the story gold', 'Sail shadows correct the fictional chart; the child charts the island approach.'],
  'wreck-museum': ['protected-wreck-coast', ['crew harbour', 'wreck coast channel', 'island harbour'], 'Rae the coast guide', 'protect the coast relics', 'decoy island chart', 'mislead visiting crews', 'discover the sheltered harbour', 'Coast shapes expose the decoy; the crew reaches harbour without taking relics.'],
  'compass-islands': ['reverse-compass-islands', ['galleon mooring', 'compass strait', 'golden-sail island'], 'Kit the navigator', 'rejoin the island fleet', 'reversing compass', 'follow island magnet magic', 'find golden-sail island', 'Sail shadows stay true when the compass turns; the child charts their route.'],
  'lighthouse-stars': ['lighthouse-pirate-coast', ['pirate harbour', 'headland path', 'lighthouse balcony'], 'Lena the lightkeeper', 'guide the waiting fleet', 'false star reflection', 'copy the lighthouse light', 'restore the lighthouse', 'Moving reflections reveal the false star; the child restores the coast beacon.'],
  'treasure-kites': ['kite-island-voyage', ['galleon deck', 'kite channel', 'treasure island beach'], 'Kip the sailmaker', 'finish the island voyage', 'rival captain', 'win a fair navigation race', 'reach the treasure island', 'Kite shadows reveal the channel; the child replots rather than following rivals.'],
  'sail-archive': ['ghost-sail-voyage', ['galleon cabin', 'sail channel', 'archive island quay'], 'Bea the chart keeper', 'recover the crew history', 'ghost-sail illusion', 'hide an incomplete chart', 'recover the missing chart', 'Light through sails reveals chart marks; the child joins them during the voyage.'],
  'parrot-post': ['seven-chest-island', ['island quay', 'parrot trail', 'treasure clearing'], 'Paco the parrot courier', 'deliver the island message', 'reversed message', 'conceal the shared prize', 'find the true treasure chest', 'The parrot reverses word order; trail clues let the child decode the message.'],
  'tide-clock': ['moon-tide-pirate-coast', ['pirate port', 'tide channel', 'moon-gold island'], 'Mo the tidekeeper', 'bring island crews together', 'backwards tide-clock', 'repeat the previous tide', 'reach the moon-gold island', 'Matching clock shadows to tides reveals the island channel for the galleon.'],
  'shipwright-fair': ['wind-crystal-shipyard', ['crew quay', 'sky shipyard', 'cloud-gold reef'], 'Wren the shipwright', 'rejoin the reef expedition', 'false blueprint', 'reverse the crystal pattern', 'restore the galleon voyage', 'The crew compares sail patterns; the restored wind crystal carries them to the reef.'],
  'captain-peace': ['split-strait-fleet', ['council harbour', 'split strait', 'shared island quay'], 'Jori the chart envoy', 'unite the waiting crews', 'rival captains', 'protect their half-charts', 'lead the united fleet', 'Each captain has half the route; the child earns trust and joins their charts.'],
  'new-planet': ['floating-continent-planet', ['starship landing', 'continent channel', 'explorer settlement'], 'Asha the survey pilot', 'rejoin the planet explorers', 'drifting continents', 'follow the planet rhythm', 'reunite the explorers', 'Drift patterns reveal connected landings; the child replots the starship route.'],
  'moon-orchestra': ['lunar-beacon-station', ['landing dome', 'music corridor', 'beacon observatory'], 'Leo the moon musician', 'rejoin the station crew', 'drifting beacon notes', 'follow the station airflow', 'restore the moon beacon', 'Notes travel inside the air-filled station; the child orders them by their echoes.'],
  'mars-seeds': ['mars-garden-habitat', ['habitat dock', 'garden corridor', 'seed nursery'], 'Suri the botanist', 'grow food for the crew', 'reversed warmth code', 'repeat the winter setting', 'restore the habitat garden', 'Leaf changes expose the reversed code; the child restores the fictional garden.'],
  'comet-mail': ['comet-rift-station', ['starship dock', 'message corridor', 'survey dome'], 'Zed the mail pilot', 'reunite the survey crew', 'repeating time message', 'hold yesterday in place', 'bring the survey crew home', 'Each loop preserves one new message; comparing them reveals the way home.'],
  'ring-bridge': ['ringed-sky-city', ['starship quay', 'moon-bridge channel', 'sky-city plaza'], 'Rumi the pod pilot', 'reconnect the city residents', 'drifting moon bridges', 'follow the ring rhythm', 'reconnect the sky city', 'Bridge rhythms reveal sheltered pod crossings; the child coordinates their route.'],
  'robot-garden': ['robot-mirror-planet', ['starship landing', 'mirror plain', 'robot garden'], 'Botan the garden robot', 'welcome returning explorers', 'mirror hologram', 'repeat an outdated signal', 'restore the robot route', 'The hologram repeats exactly; the child changes the signal to reveal the path.'],
  'star-map': ['sapphire-planet-voyage', ['starship observatory', 'scout channel', 'sapphire-planet landing'], 'Vega the scout pilot', 'bring her scouts home', 'false star map', "copy yesterday's sky", 'reunite the lost scouts', 'The missing star distinguishes the real route; the child checks it at each landing.'],
  'cloud-planet': ['cloud-citadel-planet', ['starship landing', 'cloud channel', 'explorer citadel'], 'Nia the cloud scout', 'rejoin the citadel explorers', 'hidden beacon', 'shine through moving clouds', 'reach the explorer citadel', 'Cloud gaps reveal the beacon rhythm; the child follows it by sheltered starship.'],
  'asteroid-library': ['asteroid-archive-station', ['starship berth', 'archive corridor', 'crew library'], 'Tess the space librarian', 'reunite the archive crew', 'drifting archive symbols', 'follow the air current', 'recover the crew atlas', 'Symbols drift in a repeating order; the child uses it to reach the waiting crew.'],
  'two-moon-fair': ['twin-moon-planet', ['fleet landing', 'rhythm valley', 'return observatory'], 'Sol the fleet pilot', 'bring the explorers home', 'twin-moon time-rift', 'repeat the wrong rhythm', 'bring the fleet home', 'The moons have different rhythms; the child matches the true pair to close the rift.'],
  'hero-beanstalk': ['giant-beanstalk-kingdom', ['bean village', 'leaf-lift trail', 'giant sky castle'], 'Poppy the harp keeper', 'bring the lost harp home', 'echo giant', 'protect the sky music', 'recover the lost harp', 'Leaf lifts follow music; the child decodes echoes and returns the harp fairly.'],
  'hero-round-table': ['round-table-kingdom', ['village green', 'oath path', 'Round Table court'], 'Rowan the page', 'end the kingdom frost', 'star-stone oath', 'test honest promises', 'break the kingdom frost', 'A kept promise releases the light key; the child uses it to undo the frost.'],
  'hero-atlantis': ['atlantis-council-city', ['submarine dock', 'council canal', 'tide square'], 'Marin the council guide', 'reunite the city council', 'sea-monster illusion', 'hide the council route', 'reunite the lost council', 'The illusion follows false tides; the child compares canals to find the council.'],
  'hero-cloud-harp': ['giant-cloud-tower', ['bean village', 'leaf-lift walkway', 'cloud-harp terrace'], 'Hana the harp pupil', 'restore the tower song', 'sleeping thunder spell', 'repeat a missing note', 'restore the cloud harp', 'Silent gestures reveal the missing note; the child carries it up the leaf lift.'],
  'hero-knight-message': ['frost-dragon-pass', ['knight camp', 'snow-rune trail', 'pass village'], 'Edie the courier', 'deliver the village message', 'frost dragon', 'guard the pass rune', 'free the knightly pass', 'Snow-runes turn illusion shields; the child reads them along the pass.'],
  'hero-bean-garden': ['vanished-beanstalk-kingdom', ['bean garden', 'leaf-lift grove', 'sky seed nursery'], 'Flora the seed keeper', 'restore her sky garden', 'giant gardener', 'protect the golden seeds', 'restore the sky kingdom', 'Backwards leaf patterns reveal the lift route; the child grows a willing passage.'],
  'hero-lake-council': ['arthurian-mirror-lake', ['lake village', 'mirror-water channel', 'floating island'], 'Lark the boat guide', 'reconnect the lake villages', 'mirror dragon', 'guard the lake reflection', 'restore the floating island', 'True ripples reveal the light key; the child reflects its spell toward the island.'],
  'hero-shell-archive': ['atlantis-shell-archive', ['city dock', 'shell canal', 'archive terrace'], 'Pearl the city historian', 'restore the city map', 'shell time-rift', 'repeat a mistaken century', 'recover the city map', 'Shell layers retain each clue; the child orders them to restore the city route.'],
  'hero-giant-goose': ['giant-cloud-farm', ['farm landing', 'cloud-field trail', "harp keeper's meadow"], 'Goldie the willing goose', 'find her harp-keeper friend', 'false cloud maze', 'copy the farm paths', 'reunite the harp keeper', 'Real cloud fields cast matching shadows; the child and goose follow them home.'],
  'hero-quest-council': ['round-table-volcanic-castle', ['Round Table camp', 'crater trail', 'castle courtyard'], 'Ash the young knight', 'restore the castle community', 'volcanic dragon', 'protect the castle rune', 'free the castle', 'Fire-runes are harmless light; the child redirects their pattern to undo the spell.'],
};
function freezeCohesion({ primaryWorld, route, supportingCast, causalRule }) {
  return Object.freeze({ primaryWorld, route: Object.freeze([...route]),
    supportingCast: Object.freeze(supportingCast.map(member => Object.freeze({ ...member }))), causalRule });
}
const CORE_CONTRACTS = new Map(Object.entries(WORLD_ROWS).map(([id, row]) => {
  const [primaryWorld, route, guide, motive, opposition, oppositionMotive, goal, causalRule] = row;
  return [id, Object.freeze({ goal, opposition, cohesion: freezeCohesion({ primaryWorld, route,
    supportingCast: [{ role: 'guide', character: guide, motive },
      { role: 'opposition', character: opposition, motive: oppositionMotive }], causalRule }) })];
}));
const CORE_IDS = new Map();
const TWISTS = [
  'The guide misreads an earlier clue; the child compares the route clues and corrects the plan.',
  'The apparent shortcut circles back; the child uses an earlier observation to choose the true path.',
  'The opposition has a useful motive; the child understands it and turns resistance into help.',
  'The first plan fails; the child tests the world rule in reverse and earns a new approach.',
];
function plotForAdventure({ route = [], goal = '', twist = '', victory = '', causalRule = '' } = {}) {
  const stops = route.slice(0, 3);
  return Object.freeze({
    goal: String(goal),
    causalRule: String(causalRule),
    stages: Object.freeze([
      Object.freeze({ stage: 1, location: stops[0] || 'starting point', beat: 'Launch with immediate action toward the goal and meet the first obstacle.' }),
      Object.freeze({ stage: 2, location: stops[0] || 'starting point', nextLocation: stops[1] || 'middle route', beat: 'Make a first choice that reveals a clue or limitation.' }),
      Object.freeze({ stage: 3, location: stops[1] || 'middle route', beat: `Travel using the clue, face a reversal and pivot strategy: ${String(twist)}` }),
      Object.freeze({ stage: 4, location: stops[2] || 'final destination', beat: `Use established clues or powers to earn the victory: ${String(victory)} For Everlasting Stories only, reveal one safe next-night discovery; standalone stories resolve without a crossover.` }),
      Object.freeze({ stage: 5, location: 'safe return and rest', beat: 'Celebrate the earned result, return safely and settle into a complete peaceful sleep ending.' }),
    ]),
  });
}
export const ADVENTURE_BLUEPRINTS = Object.freeze(ADVENTURE_CATEGORIES.flatMap(category =>
  CORE_ADVENTURES[category].flatMap(([id, setting, coreAdventure, worldRule, loreId]) => {
    const contract = CORE_CONTRACTS.get(id);
    return TWISTS.flatMap((twist, twistIndex) => [
      `The child uses the learned rule to ${contract.goal}, earns treasure and shares the discovery.`,
      `The child helps the companions ${contract.goal}; their choices earn treasure and a safe return.`,
    ].map((victory, victoryIndex) => {
      const blueprint = Object.freeze({
        seedId: `adventure-v1-${category}-${id}-t${twistIndex + 1}-v${victoryIndex + 1}`,
        category, setting, coreAdventure, worldRule, twist, victory, loreId,
        plot: plotForAdventure({ route: contract.cohesion.route, goal: contract.goal, twist, victory, causalRule: contract.cohesion.causalRule }),
      });
      CORE_IDS.set(blueprint.seedId, id);
      return blueprint;
    }));
  }),
));
/** Pure authored lookup, with no parsing of personal text or vault changes. */
export function getDreamAdventureCohesion(blueprint) {
  return CORE_CONTRACTS.get(CORE_IDS.get(blueprint?.seedId))?.cohesion || null;
}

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
  ['jungle', [SEA], 'a living jungle expedition', ['jungle', 'rainforest', 'safari']],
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

// PRIVATE custom-world classification is separate from the fail-closed vault.
// Exact whole words/phrases only. Magicians are stage performers, not wizards.
// Unknown dreams get open, dream-derived scaffolding, NEVER a random seed plot.
function customWorldFor(dream) {
  const text = normalText(dream).replace(/[^a-z\s]/gu, ' ');
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
  const has = phrase => new RegExp(`\\b(?:${phrase})\\b`, 'u').test(text);
  const role = text.match(/\b(?:being|become|becoming|am)\s+(?:a|an)\s+([a-z]+)/u)?.[1];
  if (role && !/^(?:magician|wizard|astronaut|superhero|baker|vet|veterinarian|horse|pirate|knight|captain|dragon|unicorn|giant|hero)$/u.test(role)) return { category: HERO, kind: 'custom', dream };
  if (has('magician|magicians|stage magic')) return { category: HERO, kind: 'magician' };
  if (has('superhero|superheroes|super hero')) return { category: HERO, kind: 'superhero' };
  if (has('driving|drive|racing|fast car|race car|cars')) return { category: HERO, kind: 'driving-fast-car' };
  if (has('veterinarian|veterinary|vet|vets')) return { category: HERO, kind: 'vet' };
  if (has('baker|bakers|bakery|baking')) return { category: HERO, kind: 'baker' };
  if (has('horse|horses|pony|ponies')) return { category: HERO, kind: 'horse' };
  if (has('pirate|pirates|blackbeard|sailing|galleon') && has('dinosaur|dinosaurs')) return { category: PIRATE, kind: 'pirate-dinosaur' };
  if (has('space|spaceship|starship|astronaut|astronauts|rocket|planet') && has('dinosaur|dinosaurs')) return { category: SPACE, kind: 'space-dinosaur' };
  if (has('jungle|rainforest|safari')) return { category: HERO, kind: 'custom', dream };
  const matches = [
    ['wizard|wizards', MYTH, 'wizard-clock'], ['dragon|dragons', MYTH, 'dragon-bells'],
    ['griffin|griffins|gryphon', MYTH, 'griffin-atlas'], ['phoenix|phoenixes', MYTH, 'phoenix-bridge'],
    ['minotaur|minotaurs', MYTH, 'minotaur-garden'], ['unicorn|unicorns', MYTH, 'unicorn-lantern'],
    ['troll|trolls', MYTH, 'troll-echo'], ['knight|knights', MYTH, 'knight-orchard'],
    ['blackbeard', PIRATE, 'blackbeard-chart'], ['pirate|pirates|sailing|galleon', PIRATE, 'compass-islands'],
    ['beanstalk|bean stalk', HERO, 'hero-beanstalk'], ['arthur|round table', HERO, 'hero-round-table'],
    ['astronaut|astronauts', SPACE, 'new-planet'], ['mars', SPACE, 'mars-seeds'], ['moon|lunar', SPACE, 'moon-orchestra'],
    ['space|spaceship|starship|rocket|planet|planets', SPACE, 'new-planet'],
    ['atlantis', SEA, 'submarine-garden'], ['mermaid|mermaids', SEA, 'mermaid-maps'],
    ['submarine|submarines|ocean|underwater', SEA, 'mermaid-maps'],
    ['saber tooth|sabre tooth|smilodon', SEA, 'lost-world-cat'], ['mammoth|mammoths', SEA, 'mammoth-flowers'],
  ];
  for (const [words, category, coreId] of matches) if (has(words)) return { category, coreId };
  if (has('dinosaur|dinosaurs')) return { category: SEA, kind: 'living-dinosaur' };
  return { category: HERO, kind: 'custom', dream };
}
// Public interest is not a checklist: choose only a fitting native core, not all
// tagged creatures. Closed concepts and their canonical labels remain unchanged.
function worldForConcept(concept) {
  const choices = {
    [MYTH]: { wizard: 'wizard-clock', dragon: 'dragon-bells', griffin: 'griffin-atlas', phoenix: 'phoenix-bridge', minotaur: 'minotaur-garden', unicorn: 'unicorn-lantern', troll: 'troll-echo', knight: 'knight-orchard', 'sea-serpent': 'sea-serpent-sky', giant: 'giant-kite' },
    [SEA]: { mermaid: 'mermaid-maps', submarine: 'mermaid-maps', atlantis: 'submarine-garden', whale: 'whale-library', 'sea-turtle': 'turtle-time', 'saber-tooth': 'lost-world-cat', mammoth: 'mammoth-flowers' },
    [PIRATE]: { blackbeard: 'blackbeard-chart', lighthouse: 'lighthouse-stars', parrot: 'parrot-post', shipwreck: 'wreck-museum', compass: 'compass-islands' },
    [SPACE]: { mars: 'mars-seeds', moon: 'moon-orchestra', robot: 'robot-garden', comet: 'comet-mail', asteroid: 'asteroid-library' },
    [HERO]: { beanstalk: 'hero-beanstalk', arthur: 'hero-round-table', 'round-table': 'hero-round-table', atlantis: 'hero-atlantis', harp: 'hero-cloud-harp' },
  };
  if (concept.category === SEA && concept.tags.includes('dinosaur')) return { category: SEA, kind: 'living-dinosaur' };
  const coreId = Object.entries(choices[concept.category]).find(([tag]) => concept.tags.includes(tag))?.[1]
    || CORE_ADVENTURES[concept.category][0][0];
  return { category: concept.category, coreId };
}
const CUSTOM_WORLDS = {
  magician: ['magician-theatre-town', ['rehearsal courtyard', 'festival lane', 'open-air stage'], 'Jo the stage partner', 'help the audience enjoy the show', 'rival performer', 'win applause fairly', 'lead a travelling magic show', 'Stage tricks are pretend; listening and practice turn a failed act into a shared finale.'],
  superhero: ['superhero-city', ['hero neighbourhood', 'city transit path', 'community plaza'], 'Nova the fellow hero', 'bring neighbours together', 'misdirected city signals', 'repeat an outdated route', 'lead a city helping mission', 'Invented noninjuring powers help neighbours; noticing each clue changes the rescue plan.'],
  'driving-fast-car': ['pretend-racing-circuit', ['team paddock', 'practice circuit', 'finish straight'], 'Alex the team coach', 'help the child learn the course', 'rival driver', 'win a fair pretend race', 'drive a fast car in a pretend race', 'A child rides only a pretend car; reading the course and teamwork earn the finish.'],
  horse: ['horse-trail-valley', ['stable yard', 'meadow bridleway', 'valley riding camp'], 'Fern the willing pony', 'rejoin the trail group', 'mistaken trail signs', 'repeat the old trail', 'ride with the valley trail group', 'The willing story horse follows familiar paths; noticing hoofprints reunites the group.'],
  baker: ['bakers-market-town', ['bakery courtyard', 'market lane', 'community picnic green'], 'Lee the fellow baker', 'share the community picnic', 'mixed-up picnic orders', 'reach the wrong neighbours', 'lead a travelling bakery picnic', 'Matching neighbours to their orders lets the child change the plan and deliver together.'],
  vet: ['animal-care-village', ['care clinic garden', 'animal meadow path', 'animal sanctuary'], 'Sam the animal carer', 'keep the animals comfortable', 'mixed-up animal records', 'send carers to the wrong place', 'help a vet reunite animal carers', 'Observing animal preferences corrects the records; qualified adults provide all real care.'],
  'pirate-dinosaur': ['pirate-dinosaur-island-voyage', ['galleon harbour', 'lost-island lagoon', 'living dinosaur valley'], 'Nell the navigator', 'reunite the island expedition', 'rival captain', 'find the island fairly', 'sail to one living dinosaur island', 'One galleon sails to one lost island; dinosaur tracks reveal the valley beyond its lagoon.'],
  'space-dinosaur': ['starship-dinosaur-planet', ['starship cabin', 'time-rift planet landing', 'living dinosaur plain'], 'Asha the survey pilot', 'reunite the planet expedition', 'repeating rift signal', 'hide the correct landing', 'explore one living dinosaur planet', 'One sheltered starship crosses one rift to one planet; living tracks correct the landing map.'],
  jungle: ['emerald-jungle-river', ['riverbank camp', 'canopy rope-walk', 'hidden waterfall temple'], 'Kiko the river tracker', 'reunite the jungle expedition', 'mistaken canopy map', "follow yesterday's trail", 'explore a living jungle river', 'Jungle animals stay free and respected; canopy paths, river currents and animal tracks connect every stop.'],
  'living-dinosaur': ['living-dinosaur-valley', ['expedition camp', 'fern river trail', 'dinosaur nesting meadow'], 'Dee the field guide', 'observe the living herd respectfully', 'mistaken herd map', "follow yesterday's tracks", 'discover a living dinosaur herd', 'Living tracks connect camp, river and meadow; the child replots while giving animals space.'],
  custom: ['custom-dream-world', ["dream's departure place", "adjoining journey path", "dream's destination"], 'a dream-native companion', 'help achieve the exact dream', 'a dream-relevant obstacle', 'arise from the same goal', 'realise the exact primary dream', 'Invent freely from the exact dream, not a seed plot; connect its places and earn its own goal.'],
};
function dynamicCustomWorld(dream) {
  const cleanDream = boundedText(dream, 70) || 'a wondrous new dream';
  return [
    `world-of-${normalText(cleanDream).replace(/[^a-z0-9]+/gu, '-').slice(0, 40) || 'wonder'}`,
    [`the gateway to ${cleanDream}`, `the inner trail of ${cleanDream}`, `the heart of ${cleanDream}`],
    'a dream-native companion',
    `help achieve the dream: ${cleanDream}`,
    'a dream-native challenge or rival',
    'guard the final discovery fairly',
    `fulfil the exact dream: ${cleanDream}`,
    `Build every scene, character, power and obstacle exclusively from "${cleanDream}" (reimagining any trademarked brand into an original child-safe hero world). Connect the three locations physically through cause and effect.`,
  ];
}
function customBlueprint(selection) {
  const [primaryWorld, route, guide, motive, opposition, oppositionMotive, goal, causalRule] =
    selection.kind === 'custom' ? dynamicCustomWorld(selection.dream) : CUSTOM_WORLDS[selection.kind];
  const cohesion = freezeCohesion({ primaryWorld, route,
    supportingCast: [{ role: 'guide', character: guide, motive }, { role: 'opposition', character: opposition, motive: oppositionMotive }], causalRule });
  return { seedId: '', category: selection.category, setting: primaryWorld.replace(/-/gu, ' '),
    coreAdventure: selection.kind === 'custom'
      ? `Realise the exact primary dream ("${boundedText(selection.dream, 90)}"); derive a living journey, goal and opposition strictly from it. Never replace it with an unrelated seed plot.`
      : `The child will ${goal}; meet a willing companion, follow the connected route, rethink an earlier clue and earn the shared success.`,
    worldRule: causalRule, twist: TWISTS[0],
    victory: `The child uses an earlier discovery to ${goal}; the companions celebrate an earned, safe success.`,
    plot: plotForAdventure({ route, goal, twist: TWISTS[0], victory: `The child uses an earlier discovery to ${goal}`, causalRule }),
    loreId: selection.kind === 'pirate-dinosaur' ? 'blackbeard-wreck' : selection.kind === 'space-dinosaur' ? 'mars-gravity' : '', cohesion };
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
// nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp -- bounded and escaped internal vocabulary/configuration; no executable user regex.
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
function proceduralBlueprint(category, used, excluded, random, compatible) {
  const prefix = `procedural-v1-${category}-`;
  const base = compatible?.length ? compatible : ADVENTURE_BLUEPRINTS.filter(item => item.category === category);
  const chosen = base[chooseIndex(base.length, random)];
  const original = chosen.cohesion || getDreamAdventureCohesion(chosen);
  let ordinal = 0n;
  const settingFor = value => `${chosen.setting}; connected journey ${value}`;
  while (used.has(`${prefix}${ordinal}`) || excluded.has(realmKey(settingFor(ordinal)))) ordinal += 1n;
  // A new local approach belongs to the SAME authored route. No category-wide
  // creature/station shuffle, even after every authored ID/realm is exhausted.
  const route = [...original.route];
  route.splice(1, 0, `${route[1]} approach ${ordinal + 1n}`);
  return Object.freeze({ ...chosen, seedId: `${prefix}${ordinal}`, setting: settingFor(ordinal),
    worldRule: `${chosen.worldRule} Follow connected approach ${ordinal + 1n} within this world.`,
    cohesion: freezeCohesion({ ...original, route }) });
}
function guidanceFor(age, category) {
  const number = typeof age === 'string' && /^\d+(?:\.\d+)?$/u.test(age.trim()) ? Number(age) : age;
  const young = typeof number === 'number' && Number.isFinite(number) && number <= 4;
  const older = typeof number === 'number' && Number.isFinite(number) && number >= 8;
  const challenge = young
    ? 'Ages 2-4: playful matching, choosing and helping; no combat, peril or scary pursuit. Recast all quests as play.'
    : older
      ? 'Ages 8-10+: bold, witty, complex quests; noninjuring reversals and earned victories.'
      : 'Ages 5-7: one clear quest, helpful clues, noninjuring opposition and an earned victory.';
  return `${challenge} Respect parent gentleness/neurodivergent overrides; seated, quiet and nonverbal choices, help and rest; end safely.${young ? '' : ' No gore, cruelty or danger imitation.'}${category === PIRATE ? ' Fictional pirates.' : ''}`;
}
function boundedText(value, limit = 80) {
  return typeof value === 'string' ? Array.from(value.trim()).slice(0, limit).join('') : '';
}
function castFor(cohesion, established, requested) {
  const cast = [];
  // Established cast keeps its identity, but gets an introduction and a motive.
  // At most four living roles; interests/companions are optional, never mandatory.
  for (const member of Array.isArray(established) ? established.slice(0, 4) : []) {
    if (!member || typeof member !== 'object') continue;
    const character = boundedText(member.character || member.name, 60);
    if (!character) continue;
    cast.push({ role: boundedText(member.role, 24) || 'companion', character,
      motive: boundedText(member.motive, 80) || 'help achieve the same journey goal' });
  }
  if (!cast.length && Array.isArray(requested)) {
    for (const member of requested.slice(0, 2)) {
      const character = boundedText(typeof member === 'string' ? member : member?.character || member?.name, 60);
      if (character) cast.push({ role: 'companion', character, motive: 'help achieve the same journey goal' });
    }
  }
  for (const member of cohesion.supportingCast) {
    if (cast.length >= 4) break;
    if (!cast.some(existing => existing.character === member.character || existing.role === member.role)) cast.push(member);
  }
  return cast;
}
function currentWorldName(value) {
  return boundedText(typeof value === 'string' ? value : value?.primaryWorld, 120);
}
export function buildDreamAdventure({
  customDream = '', usedSeedIds = [], age = 7, random = Math.random, recycledConcepts = [],
  recentRealms = [], visitedRealms = [], excludedRealms = [], currentWorld = '',
  supportingCast = [], requestedCompanions = [],
} = {}) {
  const dream = typeof customDream === 'string' ? customDream.trim() : '';
  const used = new Set(Array.isArray(usedSeedIds) ? usedSeedIds.filter(id => typeof id === 'string') : []);
  const excluded = new Set([recentRealms, visitedRealms, excludedRealms].flatMap(realms =>
    Array.isArray(realms) ? realms.filter(realm => typeof realm === 'string').map(realmKey) : []));
  const concepts = Array.isArray(recycledConcepts) ? recycledConcepts.map(recycledConcept)
    .filter(concept => concept && (!concept.conceptId || !used.has(`vault:${concept.conceptId}`))) : [];
  const concept = !dream && concepts.length ? concepts[chooseIndex(concepts.length, random)] : null;
  const selection = dream ? customWorldFor(dream) : concept ? worldForConcept(concept) : null;
  const worldName = currentWorldName(currentWorld);
  let compatible = ADVENTURE_BLUEPRINTS;
  if (worldName) {
    compatible = compatible.filter(item => realmKey(getDreamAdventureCohesion(item).primaryWorld) === realmKey(worldName) || realmKey(item.setting) === realmKey(worldName));
  } else if (selection?.coreId) {
    compatible = compatible.filter(item => CORE_IDS.get(item.seedId) === selection.coreId);
  } else if (selection) {
    compatible = [];
  }
  const category = (worldName ? compatible[0]?.category : null) || selection?.category
    || ADVENTURE_CATEGORIES[chooseIndex(ADVENTURE_CATEGORIES.length, random)];
  let blueprint;
  if (compatible.length) {
    const available = compatible.filter(item => !used.has(item.seedId) && !excluded.has(realmKey(item.setting)));
    blueprint = available.length ? available[chooseIndex(available.length, random)]
      : proceduralBlueprint(category, used, excluded, random, compatible.filter(item => item.category === category));
  } else {
    const template = selection?.coreId
      ? ADVENTURE_BLUEPRINTS.find(item => CORE_IDS.get(item.seedId) === selection.coreId) : null;
    const custom = template ? { ...template, cohesion: getDreamAdventureCohesion(template) }
      : customBlueprint(selection?.kind ? selection : { category, kind: 'custom' });
    if (worldName) {
      const named = worldName;
      const originalRoute = typeof currentWorld === 'object' && Array.isArray(currentWorld?.route)
        ? currentWorld.route.filter(place => typeof place === 'string').slice(0, 4).map(place => boundedText(place, 80)) : [];
      custom.setting = named;
      custom.cohesion = freezeCohesion({ ...custom.cohesion, primaryWorld: named,
        route: originalRoute.length >= 3 ? originalRoute : custom.cohesion.route,
        causalRule: custom.cohesion.causalRule });
      custom.worldRule = custom.cohesion.causalRule;
    }
    blueprint = selection?.kind === 'custom'
      ? Object.freeze({ ...custom, seedId: `custom-v1-${normalText(selection.dream).replace(/[^a-z0-9]+/gu, '-').slice(0, 48) || 'wonder'}` })
      : proceduralBlueprint(category, used, excluded, random, [custom]);
  }
  const primaryDream = dream || (concept
    ? `A dream about ${concept.tags.map(tag => TAXONOMY.get(tag).label).join(', ')}.`
    : blueprint.coreAdventure);
  const native = blueprint.cohesion || getDreamAdventureCohesion(blueprint);
  const cohesion = freezeCohesion({ ...native, supportingCast: castFor(native, supportingCast, requestedCompanions),
    causalRule: dream ? `Exact dream goal first; seed mechanics are optional. ${native.causalRule}` : native.causalRule });
  const plot = plotForAdventure({ route: cohesion.route, goal: blueprint.coreAdventure || primaryDream, twist: blueprint.twist, victory: blueprint.victory, causalRule: cohesion.causalRule });
  return Object.freeze({ ...blueprint, plot,
    seedId: concept?.conceptId ? `vault:${concept.conceptId}` : blueprint.seedId,
    lore: LORE_BY_ID.get(blueprint.loreId), primaryDream, cohesion,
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
  const limits = { dream: 90, setting: 35, quest: 65, rule: 40, twist: 45, win: 45,
    fact: 50, challenge: 260, world: 60, place: 34, character: 24, motive: 22, causal: 65 };
  const lore = LORE_BY_ID.get(adventure.loreId);
  const cohesion = adventure.cohesion || getDreamAdventureCohesion(adventure);
  const route = Array.isArray(cohesion?.route) ? cohesion.route.filter(place => typeof place === 'string').slice(0, 4) : [];
  const cast = Array.isArray(cohesion?.supportingCast) ? cohesion.supportingCast.filter(member => member && typeof member === 'object').slice(0, 2) : [];
  const render = () => JSON.stringify({
    category: ADVENTURE_CATEGORIES.includes(adventure.category) ? adventure.category : '',
    dream: clip(adventure.primaryDream, limits.dream),
    setting: clip(adventure.setting, limits.setting),
    quest: clip(adventure.coreAdventure, limits.quest),
    rule: clip(adventure.worldRule, limits.rule),
    twist: clip(adventure.twist, limits.twist),
    win: clip(adventure.victory, limits.win),
    cohesion: cohesion ? {
      world: clip(cohesion.primaryWorld, limits.world),
      route: route.map(place => clip(place, limits.place)),
      cast: cast.map(member => [clip(member.role, 12), clip(member.character, limits.character), clip(member.motive, limits.motive)]),
      cause: clip(cohesion.causalRule, limits.causal),
    } : null,
    // Explicit connective directions survive clipping even under hostile escapes.
    journey: 'ONE connected world; cast=[role,character,motive]. Introduce each. Exact goal, reversal, earned win.',
    lore: lore ? { id: lore.id, kind: lore.kind, fact: clip(lore.fact, limits.fact), sourceUrl: lore.sourceUrl } : null,
    challenge: clip(adventure.challengeGuidance, limits.challenge),
  });
  let output = render();
  const order = ['fact', 'rule', 'setting', 'quest', 'win', 'twist', 'dream', 'character', 'motive', 'causal', 'place', 'world', 'challenge'];
  while (output.length > 1100) {
    const minimum = { dream: 50, setting: 12, quest: 35, rule: 12, twist: 25, win: 25, fact: 12, character: 18, motive: 18, causal: 50, place: 26, world: 60 };
    const expendable = order.filter(key => key !== 'challenge' && limits[key] > minimum[key]);
    const candidates = expendable.length ? expendable : order.filter(key => limits[key] > 0);
    const key = candidates.sort((a, b) => limits[b] - limits[a])[0];
    if (!key) break;
    limits[key] = Math.max(0, limits[key] - 5);
    output = render();
  }
  return output;
}

const DREAM_IDEA_STARTERS = Object.freeze([
  ['Exploring Ancient Egypt', 'inside a sunlit desert pyramid', 'to decode the pharaoh’s star-clock'],
  ['Flying with wind-wings', 'high above a floating cloud archipelago', 'to guide a lost flock of phoenixes home'],
  ['Leading a five-colour Crystal Ranger team', 'across a storm-lit mountain outpost', 'to unite five elemental badges and calm the sky'],
  ['Travelling through a pocket-watch time portal', 'into a clockwork medieval observatory', 'to fix a mixed-up timeline before sundown'],
  ['Shrinking to the size of a ladybird', 'inside a giant backyard rainforest', 'to rescue a trapped bumblebee before dusk'],
  ['Steering a Viking dragon-ship', 'through a shimmering northern-lights fjord', 'to find a hidden ice-harbour'],
  ['Running a midnight toy-shop rescue', 'among clockwork trains and teddy bears', 'to restart the shopkeeper’s star-clock before sunrise'],
  ['Piloting a glowing bubble-submarine', 'through an underwater coral palace', 'to map a sunken mermaid library'],
  ['Riding a friendly woolly mammoth', 'across a sparkling Ice Age valley', 'to reunite a lost calf with its herd'],
  ['Soaring on a starlight surfboard', 'around a ringed candy-crystal planet', 'to deliver a missing constellation key'],
  ['Opening an enchanted animal sanctuary', 'in a misty bamboo forest', 'to cure a baby dragon’s silver hiccups'],
  ['Swinging across jungle canopy bridges', 'above an emerald river valley', 'to unlock a hidden waterfall temple'],
]);

export function generateDreamIdea(random = Math.random) {
  const [role, world, mission] = DREAM_IDEA_STARTERS[chooseIndex(DREAM_IDEA_STARTERS.length, random)];
  if (chooseIndex(2, random) === 1 && ADVENTURE_BLUEPRINTS.length) {
    const blueprint = ADVENTURE_BLUEPRINTS[chooseIndex(ADVENTURE_BLUEPRINTS.length, random)];
    return `${blueprint.coreAdventure.split(';')[0]} in ${blueprint.setting}`;
  }
  return `${role} ${world} ${mission}`;
}
