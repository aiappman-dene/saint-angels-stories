const CATEGORIES = Object.freeze({
  ancient: {
    label: "Ancient Worlds & Lost Civilizations",
    themes: ["Atlantis bell gardens", "an Egyptian star map", "a jungle temple of echoes", "a castle kitchen", "a Roman road of mosaics", "a vanished desert city", "a Viking sunstone", "a Mayan cloud observatory", "a medieval clock tower", "a library beneath a palace", "a Silk Road lantern market", "a stone circle of friendly riddles", "a buried garden of statues", "a floating Byzantine workshop", "a Celtic story well", "a lost island lighthouse", "a palace of paper bridges", "a bronze-age boatyard", "a canyon of painted footprints", "a museum of ancient inventions"]
  },
  prehistoric: {
    label: "Dinosaurs & Prehistoric Wonders",
    themes: ["a gentle dinosaur nursery", "a volcano valley", "a fossil cave", "a fern forest railway", "a woolly mammoth picnic", "a pterosaur post office", "a dinosaur footprint garden", "a prehistoric lake of lantern fish", "a fossil restoration room", "a friendly herbivore parade", "a meteorite meadow", "a cave of singing crystals", "a tiny dinosaur village", "a warm egg observatory", "a lost amber trail", "a dinosaur gardener's greenhouse", "a stone-age music circle", "a cloud above the ancient sea", "a valley of changing footprints", "a museum where fossils wake kindly"]
  },
  space: {
    label: "Space, Stars & Time Travel",
    themes: ["a comet train", "a friendly alien bazaar", "a star observatory", "a moon base garden", "a time-travelling library", "a planet of slow rivers", "a constellation repair shop", "a pocket-sized galaxy", "a space station bakery", "a telescope on a cloud", "a clockwork asteroid", "a planet that remembers songs", "a rocket made of recycled toys", "a quiet meteor shower", "a satellite for lost wishes", "a moonlit time portal", "a star map inside a lunchbox", "a solar sail boat", "a planet of floating gardens", "a cosmic postbox"]
  },
  ocean: {
    label: "Ocean & Pirate Adventures",
    themes: ["a coral kingdom", "a submarine voyage", "a sky-pirate ship", "a treasure map of tides", "an underwater library", "a lighthouse on a whale", "a pearl music hall", "a harbour of paper boats", "a kelp forest tram", "a friendly sea dragon's dock", "a ship made of driftwood", "a tidepool puzzle room", "a moonlit ocean railway", "a floating island of shells", "a quiet captain's cabin", "a reef that sorts lost objects", "a cloud above the deep", "a mermaid cartography school", "a sea-glass marketplace", "a boat that sails through dreams"]
  },
  nature: {
    label: "Animals & Enchanted Nature",
    themes: ["a midnight forest bakery", "a talking owl observatory", "an arctic aurora journey", "a secret treehouse", "a meadow of musical flowers", "a hedgehog's weather station", "a garden of tiny doors", "a fox's question trail", "a river that carries memories", "a cloud-shaped woodland", "a beaver invention pond", "a robin's rhythm workshop", "a moonlit animal school", "a mossy map room", "a squirrel's lost-and-found", "a rain-fed hill of lanterns", "a forest post office", "a badger's underground theatre", "a quiet meadow of wishes", "a greenhouse for wild seeds"]
  },
  invention: {
    label: "Sports, Music, Inventions & Small Worlds",
    themes: ["a starlit championship", "a giant toyshop", "an ant-sized garden", "a runaway music train", "a football made of moonlight", "a machine that folds rain", "a piano bridge", "a bicycle for clouds", "a miniature city under a rug", "a workshop of helpful robots", "a kitchen of impossible recipes", "a shrinking-world museum", "a drum that measures kindness", "a toolbox of tiny weather", "a dance floor on a turntable", "a cardboard castle laboratory", "a violin that draws maps", "a garden-sized sports stadium", "a clockwork kite race", "a workshop beneath the stairs"]
  },
  magic: {
    label: "Heroic Powers & Magic",
    themes: ["a weather-shaping garden", "an invisible bridge", "a flight school for scarves", "a compass that finds courage", "a pocket kingdom", "a lantern that reveals patterns", "a spellbook of ordinary tools", "a door that opens by listening", "a raincloud in a jar", "a cloak that remembers kindness", "a staircase of moonbeams", "a map that grows with questions", "a power that pauses time gently", "a castle of friendly riddles", "a box of borrowed colours", "a magic pebble workshop", "a wind-powered playground", "a crown that grants patience", "a room of helpful shadows", "a key made from a promise"]
  },
  heritage: {
    label: "Public-Domain Moral & Heritage Tales",
    themes: ["a kindness fable in a village", "a wise traveller's riddle", "a folklore animal friendship", "a shared harvest tale", "a courage story beside a river", "a gratitude lantern tradition", "a helpful stranger's journey", "a village that learns to listen", "a fable about careful choices", "a story of returning what was borrowed", "a friendship tested by weather", "a tale of patience and seeds", "a gentle parable of sharing", "a market of honest measures", "a bridge built by many hands", "a story of welcoming a guest", "a humble invention that helps neighbours", "a lesson discovered through action", "a journey guided by generosity", "a family tale about repairing trust"]
  },
  dreamIdeas: {
    label: "Children's Dream Ideas",
    themes: [
      "an astronaut's first moonwalk", "a rocketship to a friendly galaxy", "a starlight cloud-surfing race", "a stargazing night of wishes", "a zero-gravity playground", "a rainbow bridge above the clouds", "a hot-air balloon adventure", "a wizardry workshop", "a trail of fairy dust", "a dragon-rider's castle", "a secret passage behind a portrait", "a time-travelling bedtime train", "an enchanted forest picnic", "a potion-making kitchen", "a Neverland-style island", "a treasure-map mystery", "a super-strength challenge", "an invisibility puzzle", "a flying lesson", "a young superhero rescue", "a safari of gentle surprises", "a pirate ship of friendly explorers", "a deep-sea discovery", "a jetpack test flight", "a treehouse command centre", "a ninja practice garden", "a dinosaur valley", "a unicorn meadow", "a village of talking animals", "a helpful robot workshop", "a mermaid music reef", "a puppy-pile sleepover", "a monster who needs a friend", "a giant's tiny garden", "a best-friends mission", "a loyal sidekick's secret map", "a candy-land railway", "a room of giant toys", "a moonlit rollercoaster", "a kindness carnival", "a hide-and-seek kingdom", "a birthday party in the clouds", "a magical playground", "a shrink-ray adventure", "an underwater city", "a bedtime story that opens a door", "a rocketship stargazing camp", "a castle with a rainbow drawbridge", "a talking-animal safari train", "a mermaid and robot treasure team"
    ]
  }
});

export const DREAM_SEED_BANK = Object.freeze(Object.entries(CATEGORIES).flatMap(([category, value]) => value.themes.map((theme, index) => Object.freeze({
  seedId: `${category}-${String(index + 1).padStart(2, "0")}`,
  category,
  categoryLabel: value.label,
  theme,
}))));

export const DREAM_SEED_CATEGORIES = Object.freeze(CATEGORIES);

if (DREAM_SEED_BANK.length < 150) throw new Error("Dream seed bank must contain at least 150 seeds");
