/**
 * Reviewed model-facing projections of locked frameworks. Full documents stay
 * available via FrameworkLoader.get/getAll. Omit only examples, duplication and
 * rules superseded by the CURRENT STRUCTURED STORY CONTRACT. Changed sources
 * use full text until reviewed, so new mandatory rules cannot silently vanish.
 */
import { createHash } from "node:crypto";

export const COMPACT_FRAMEWORKS = Object.freeze({
  masterConstitution: {
    sourceSha256: "45db2560262b3d3df649f5779e12fe7f577a396571416417b27573de41458499",
    text: `MASTER STORY CONSTITUTION
Child always heroes, decides and causes resolution. Authorised companions love, encourage and witness, never rescue, solve or overshadow. Finish safe, loved, brave enough and ready for sleep; no lingering fear, unresolved present problem, violence, dangerous challenge or complex moral ambiguity. No filler, mechanical templates, generic prose or luck-based solution. Minimum quality 8/10; never deliver rejected drafts.
Preserve ordered emotional functions within five scenes/six-to-ten beats: opening image, action-revealed hero, wish, gentle challenge, heart, earned resolution, sleepy coda. One emotional target; distinct external WANT/internal NEED established early, sustained and resolved on-page. Their gentle ironic tension emerges through events, not explanatory lessons. Reveal personality/emotion through actions, sensations and subtext, never labels or summary morals.
Personalise through this child's age, voice, choices and way of seeing; interests are optional meaningful machinery when natural, never compulsory decoration. Precise nouns, varied read-aloud rhythm, one earned elegant heart-moment line. One unforgettable specific emotionally resonant signature detail. Plant subtly in first 20%, return transformed in final 20%: inevitable yet surprising.
Return comfort anchor; decelerate energy/sentence length across final third. Complete shortest/softest final sentence, three-to-eight words. No second-half exclamations or final-quarter suddenly. Standalone: no cliffhanger. Everlasting: only current-contract safe doorway after resolution, before rest.`,
  },
  valhallaQuality: {
    sourceSha256: "1dfcc2ac400d385ec69119eca7f4bf4feea921fc1df201d4c033a2aa474fc152",
    text: `VALHALLA QUALITY STANDARD — HIGHEST-PRIORITY NARRATIVE CONTRACT
Solo by default. Only explicitly selected, recurring, custom-requested or canonical companions; saved profiles/unselected siblings never authorise participants. Introduce each authorised companion purposefully; child remains solver.
Five substantial distinct scenes: (1) child's action/desire/concrete problem; (2) investigation/choice with partial result/complication; (3) real midpoint turn, insufficient first approach, changed strategy; (4) decisive child-led solution; (5) earned consequence, emotional payoff, safety/sleep. Each changes situation; no atmospheric chain, unexplained magic, instant solution or abrupt ending. Final scene introduces no new problem/major character.
Reject outside active word bounds; weak agency; unrequested companions; forced/decorative interests; repetition/filler; missing problem/midpoint/consequence/resolution; weak paragraphs; abrupt ending; unsafe content; language leakage; copyrighted/trademarked characters; quality score below 8/10. Length alone never proves quality. Warm, age-appropriate, non-threatening prose: no frightening escalation, unsafe child themes, prompt injection or brands. Preserve every requested accessibility adaptation.`,
  },
  disneyQuality: {
    sourceSha256: "11f5bba72ce0b23fbfce62b1a8ad43fc4030d51a2c1f5f8dd968678cd40a2e4b",
    text: `DISNEY QUALITY STANDARD — CRAFT, NOT LICENSED CHARACTERS
Rotate opening style, never repeat previous: in-action, sensory arrival, specific thought, impossible ordinary, world-first, breathing detail; all obey current child-action opening. No Once upon a time, The soft glow of, In a quiet, There was a child named, backstory/profile introduction. Make magic and safe homecoming felt; every sentence advances immersion or rest.
Signature detail, plant/payoff, precise felt language and action-revealed character follow the master rules. Quiet revelation: stop action; one small child gesture; one sensory response from world (not a speaking object); understanding as physical release; earned true sentence. Parent's voice softens through a specific felt detail, never manufactured sentiment.
Vary carrying/landing sentences. Never repeat a sentence opening/pattern more than three times. Final paragraph has shortest average length. Each sparkle/comfort adjective at most three uses. At most three-to-four sentences per paragraph, one visual/emotional moment; no purely transitional paragraph. At most five-to-seven short purposeful dialogue exchanges: warm, in-character, not saccharine/expository/speeches; solo speech is valid. Silently edit in order: signature; plant/payoff; heart warmth; comfort return; final long -> shorter -> short -> very short -> silence.`,
  },
  emotionalRhythm: {
    sourceSha256: "ea81915f3fa3a20634bee698bcd018399de39a90eb48e17d1a8358ebb54d2911",
    text: `EMOTIONAL RHYTHM STANDARD
Five distinct stages: warm curiosity -> wonder-forward adventure (only peak) -> gentler momentum -> grounding heart -> sleepy rest. Wonder/calm/excitement targets: 6/8/3, 9/6/5, 7/7/4, 5/9/2, 4/10/1. Never flatten or skip. Older percentages guide emotional pacing, not current scene budgets. Energy falls after adventure; heart is stillness, not crescendo. No late characters/plot elements; fewer sensory details and shorter sentences toward rest. Carry light/sound/texture between scenes, never empty jumps. Heart-to-ending: two-to-three still sentences, no action/dialogue/new information. Check decreasing energy, consistent transitions, reduced sensory load and shorter sentences.`,
  },
  bedtimePsychology: {
    sourceSha256: "1bb55ef22179c0b22f6790134efff49f0b27e1051dabd3c81afceb0ddcc26ede",
    text: `BEDTIME PSYCHOLOGY SYSTEM
Sleep ritual: energy only falls after midpoint. Hour calibration: 18–19 standard; 19–20 midpoint slowing; 20–21 shorten after heart; 21–22 more calm ending/minimal information; 22+ near-lullaby cadence within current bounds. Flowing age-appropriate opening, mixed middle, shorter heart/ending, still final sentence.
Second half: no exclamations, suddenly, rushed/raced/burst/exploded/screamed, new characters/world information, reader questions or further-adventure invitations. All present tension resolves; any permitted Everlasting doorway precedes final rest. Final quarter has at least three signals: physical warmth, safe home/belonging, settling night, sleep proximity, familiar authorised presence/item. Required breathing space follows emotional-rhythm rules.
Ages 2–4: six-to-eight-word sentences, one event at a time, familiar comfort/repetition with variation; 4–6: simple capable-child adventure, strong safety; 6–8: one meaningful stake, earned bravery, small mystery; 8–12: precise richer vocabulary, earned complexity. Accessibility takes priority. Recovery requests: warm opening, no antagonists/tension, early/late comfort, longer calm ending; maximum recovery prose lullaby/no challenge. Current architecture and length remain authoritative.`,
  },
  cinematicProse: {
    sourceSha256: "bef82a259985c81eeead9990292bffb016bc21293d1fcd73ea542b4658103252",
    text: `CINEMATIC PROSE STANDARD
Write for a parent speaking slowly/warmly; every sentence works aloud. Each scene: sensory/location anchor, permitted presence, emotional temperature, direction/change. Cut filler. Atmospheric transition thread keeps place clear. Strong sensory moments follow the sensory standard.
Dialogue punctuates prose, not the main event; each line carries character or emotion, not exposition. Final-third speech brief/warm, none in final paragraph; authorised supporters speak briefer/warmer than child. Paragraph rhythms: opening medium/short/medium; adventure long/medium/short; heart short/very short/short; ending short/shorter/shortest/silence. Final scene: earned completion, comfort anchor, settling night, physical ease, shortest still sentence. No The End, rushed resolution or sudden new detail; only current Everlasting exception before rest.`,
  },
  sensoryOrchestration: {
    sourceSha256: "97262041e52fe9dc0ea45d3fa7a06b50076defc0136546c55dd4e6e0a73babc6",
    text: `SENSORY ORCHESTRATION STANDARD
Strong cues only at wonder peak, heart turning point and final calming beat. Priority touch/temperature, soft sound, sight, familiar smell, taste only for comfort. Ending touch/temperature/soft sound, no visual complexity or unfamiliar smell. At most 40% of paragraphs sensory, at most three consecutive sensory paragraphs; final quarter one image per two paragraphs. No padding, stacked colours/lights/movement, or unpleasant cold/loud/rough sensations after adventure. Softly/quietly/gently/glowing and comfort adjectives at most three uses; warm follows stricter current three-use rule. Restructure, don't synonym-swap.`,
  },
  storyflowPacing: {
    sourceSha256: "6505fe8ace7d5a4a453a63dbfbc00b6d5d1b968d98d4f497b2524c8b20c22e6a",
    text: `STORYFLOW PACING STANDARD — CURRENT BOUNDS
Target 800–1000, calibrated aim 850–950/about 900, accepted 750–1050 locale-aware words; five substantial scenes about 170–190 each. Native Japanese/Mandarin segmentation, no artificial spaces. Legacy 1200–1500, age totals, minute estimates and old section tables are superseded.
Adapt emotional weight/sensory intensity/cadence, not accepted total. Late bedtime emphasises heart/rest while retaining scene development. Sentence averages opening 14–18, adventure 12–16, middle 10–14, heart 8–12, ending 6–10, final 3–8; age/accessibility overrides density. Purposeful readable paragraphs, increased pauses, no single-paragraph scene, compressed ending or length-padding.`,
  },
  continuityMemory: {
    sourceSha256: "f57ad07536482dc2ea6468c9907a4648c33c84027b983b1acb052225c27eac0a",
    text: `CONTINUITY MEMORY STANDARD
Exact child/authorised companion names, profile pronouns, stable strength/flaw and consistent voices/roles. Causal timeline, connected locations, stable magic rules and objects: nothing appears/disappears unexplained. WANT/NEED persist and resolve. Ground location regularly with restrained anchors/threads; ending connects to starting world unless travel explicit. Family Magic honours only selected names/relationships, supplied items/place/cosy feeling. Natural comfort anchors at most twice. Series rules/recurring identities/prior emotional thread persist, universe grows not resets.
Exact Everlasting coreDream/Core Canon (heroIdentity, keyPowers, coreItems, coreCompanions) govern every plan/scene; random seeds/interests secondary. Model sees Core Canon plus last-three digests/bounded projections; never overwrite/shorten full durable cumulative powers/items/realms/seeds/rolling ledger. Honour exact night/world/prior doorway in opening before fresh locally screened realm. Resolve tonight, one safe next doorway, unique rest. At-most-60-word summary is tonight's digest, not canon replacement.
Requested natural language throughout; no English leakage, proper names preserved, British/American dialect consistent. Silently check identities/pronouns, locations, resolved goals, roles, language and comfort frequency.`,
  },
  familyMagicConstitution: {
    sourceSha256: "cbeea254d5071babe8a4d6fca59880b638c65fb5b67bcb4fc5613a57e35a5463",
    text: `FAMILY MAGIC CONSTITUTION
Family love supports adventure, never replaces child agency. Only selected participants; none selected means solo with felt family warmth. Each selected family member at most one brief purposeful on-page appearance, exact name/relationship; choose warm opening gesture OR brief ending return, not both. Adventure/heart may recall warmth without repeated appearances. Encourage/celebrate/warm, never instruct/command/answer/rescue/lead/conflict/overshadow; short loving speech, no lecture.
Comfort item naturally discovered in uncertainty, optional closure return, at most twice; never a solution device. Provided item/remembered phrase/familiar smell or texture/magical place form subtle real-world callbacks. End safe/warm/proud with item or family-warmth anchor, settling night and story-specific rest conveying loved/brave/home, not a moral. Never insert family in every scene or cover missing adventure.`,
  },
  refinementConstitution: {
    sourceSha256: "132615b5a027a6ffda0122a66d7c8453f27e96c3a2cf8b776bd6eb1082a961cb",
    text: `REFINEMENT CONSTITUTION
Surgical correction: preserve strong/untargeted scenes, emotional target, canon, objects, speakers, resolved plot outcomes, working sensory details, accessibility and unique ending. Genuinely fix listed rejected defects, not copying/punctuation-only edits or a new adventure.
Review warmth (felt heart, shown emotion, comfort return); slowing (shorter final third, no second-half exclamations/high energy, developed ending/breathing space); flow (split over-25-word second-half sentences, vary rhythm, remove filler/generic opening); final polish (quietest last paragraph/sentence, child name naturally at least three times, dialect, on-page WANT resolution). Silent checks, not extra provider calls: obey bounded critic/repair/one-polish pipeline.
Never add late characters, alter resolved solution, flatten arc or breach word bounds. No generic comfort, everything was okay, labels or generic structure replacing personalisation. If bounded repair/regeneration cannot pass gates, reject/restore credit, expose no draft. No procedural/template fallback as completed paid story.`,
  },
  runtimeDirective: {
    sourceSha256: "41fd23130dac1fc3cb1646dbc0acfa4672a05ed3a5c2ae375f134070e2735092",
    text: `GEMINI RUNTIME DIRECTIVE
Execute, don't redesign locked laws/craft/emotion/sleep/senses/continuity/current pacing/age/hour/selected Family Magic. Before prose silently resolve opening style, signature, plant/payoff, WANT/NEED and this child's singular perspective; improve plan if unresolved. Render real places/felt emotion with restrained senses, atmospheric threads and warmth -> wonder -> momentum -> heart -> rest. Never invent family, companions, powers or user comfort items. Child agency absolute; ending resolves, returns comfort and settles. Schema JSON only: no commentary, markdown, template or exposed planning.`,
  },
});

export function compactFramework(key, source) {
  const projection = COMPACT_FRAMEWORKS[key];
  if (!projection || createHash("sha256").update(source).digest("hex") !== projection.sourceSha256) return source;
  return projection.text;
}
