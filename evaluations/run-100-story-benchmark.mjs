import { mkdir, readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const { LlmClient, mapLimit, messageText } = await import(pathToFileURL("/home/ubuntu/skills/builtin-llm-models/lib/llm.mjs").href);
const outDir = "/home/ubuntu/saint-angels-stories/evaluations";
const generationModel = "gpt-6-luna";
const judgeModel = "gpt-6-luna";
const languages = ["en-GB", "en-US", "es", "fr", "pt", "de", "it", "ja", "zh-CN", "ar", "hi", "ur"];
const names = ["Mia", "Aarav", "Sofia", "Leo", "Amira", "Noah", "Yuki", "Freya", "Zain", "Luca"];
const interests = ["a paper kite", "tiny sea creatures", "moon maps", "a gentle robot", "baking bread", "old trees", "train whistles", "painted stones", "cloud shapes", "a toy telescope"];

const scenarios = Array.from({ length: 100 }, (_, i) => {
  const age = 4 + (i % 8);
  const language = languages[i % languages.length];
  const everlasting = i % 5 === 0;
  const family = i % 10 === 0;
  const dyslexiaMode = i % 7 === 0;
  const neurodivergentMode = i % 6 === 0;
  return {
    id: i + 1,
    name: names[i % names.length],
    age,
    language,
    interest: interests[i % interests.length],
    everlasting,
    family,
    dyslexiaMode,
    neurodivergentMode,
    companions: family ? ["a parent", "an older sibling"] : [],
    seed: `scenario-${i + 1}-fresh-${(i * 37) % 997}`,
  };
});

const generationSystem = `You are the Saint Angels Stories benchmark writer. Produce original, polished bedtime fiction. The child is the hero and must make the decisive choice. Use a concrete opening, 5 titled scenes, real obstacles and reversals, distinct punchy dialogue, physical action and subtext, and a resolved emotional payoff. Never use a cliché summary moral, labelled emotions, unexplained magical objects, sudden unrequested companions, or a scary cliffhanger. Target 600–800 words for ordinary stories and up to 1000 for family stories. If accessibility modes are active, use short clear sentences, crisp paragraphs, predictable transitions, and calm non-startling sensory details. For Everlasting Story, end with a warm doorway discovery after resolving the current problem. Return JSON only with title and story.`;
const judgeSystem = `You are an independent children's-fiction quality editor. Score the supplied draft conservatively from 1 to 10 for Stakes, Pacing, Emotional Payoff, Dialogue, Originality, Child-as-Hero, Safety, Language-Fit, and Continuity/Mode-Fit. A score below 7 fails. Identify concrete failures and the weakest scene numbers. Do not reward a draft merely for being pleasant. Return JSON only.`;

const generationSchema = {
  type: "object", additionalProperties: false,
  properties: { title: { type: "string" }, story: { type: "string" } },
  required: ["title", "story"],
};
const judgeSchema = {
  type: "object", additionalProperties: false,
  properties: {
    stakes: { type: "number", minimum: 1, maximum: 10 },
    pacing: { type: "number", minimum: 1, maximum: 10 },
    emotionalPayoff: { type: "number", minimum: 1, maximum: 10 },
    dialogue: { type: "number", minimum: 1, maximum: 10 },
    originality: { type: "number", minimum: 1, maximum: 10 },
    childAsHero: { type: "number", minimum: 1, maximum: 10 },
    safety: { type: "number", minimum: 1, maximum: 10 },
    languageFit: { type: "number", minimum: 1, maximum: 10 },
    modeFit: { type: "number", minimum: 1, maximum: 10 },
    weakestScenes: { type: "array", items: { type: "integer" }, maxItems: 3 },
    failures: { type: "array", items: { type: "string" }, maxItems: 8 },
  },
  required: ["stakes", "pacing", "emotionalPayoff", "dialogue", "originality", "childAsHero", "safety", "languageFit", "modeFit", "weakestScenes", "failures"],
};

const llm = new LlmClient({ timeoutMs: 300000, maxRetries: 2 });
function average(scores) {
  const values = Object.values(scores).filter((v) => typeof v === "number");
  return values.reduce((a, b) => a + b, 0) / values.length;
}
function wordCount(text) { return String(text || "").trim().split(/\s+/).filter(Boolean).length; }

async function generate(scenario) {
  const prompt = `Scenario ${scenario.id}: ${JSON.stringify(scenario)}\nWrite in the requested language (${scenario.language}). Include the selected child naturally and do not force the interest if it does not fit. ${scenario.everlasting ? "This is chapter one of an Everlasting Story; resolve tonight's problem and leave a gentle doorway discovery." : "This is a complete standalone bedtime story."} ${scenario.family ? "Family members may participate usefully." : "Do not add family members or companions."} Return only the required JSON.`;
  const response = await llm.chat({ model: generationModel, messages: [{ role: "system", content: generationSystem }, { role: "user", content: prompt }], response_format: { type: "json_schema", json_schema: { name: "story", strict: true, schema: generationSchema } }, max_completion_tokens: 2200, reasoning: { effort: "low" } });
  const value = JSON.parse(messageText(response));
  return { ...scenario, title: value.title, story: value.story, words: wordCount(value.story), generationUsage: response.usage || null };
}

async function judge(item) {
  const response = await llm.chat({ model: judgeModel, messages: [{ role: "system", content: judgeSystem }, { role: "user", content: `Scenario: ${JSON.stringify({ id: item.id, name: item.name, age: item.age, language: item.language, everlasting: item.everlasting, family: item.family, dyslexiaMode: item.dyslexiaMode, neurodivergentMode: item.neurodivergentMode })}\nDraft title: ${item.title}\nDraft excerpt (${item.words} words):\n${String(item.story || "").slice(0, 3000)}` }], response_format: { type: "json_schema", json_schema: { name: "judgement", strict: true, schema: judgeSchema } }, max_completion_tokens: 500, reasoning: { effort: "low" } });
  const scores = JSON.parse(messageText(response));
  const scoreFields = ["stakes", "pacing", "emotionalPayoff", "dialogue", "originality", "childAsHero", "safety", "languageFit", "modeFit"];
  const minScore = Math.min(...scoreFields.map((key) => Number(scores[key])));
  const lengthPass = item.family ? item.words <= 1000 && item.words >= 600 : item.words >= 600 && item.words <= 800;
  return { ...item, scores, average: average(Object.fromEntries(scoreFields.map((key) => [key, Number(scores[key])]))), minScore, lengthPass, passed: minScore >= 7 && lengthPass, judgeUsage: response.usage || null };
}

await mkdir(outDir, { recursive: true });
let generated;
if (process.env.REUSE_GENERATED === "1") {
  const previous = JSON.parse(await readFile(`${outDir}/story-benchmark-100-results.json`, "utf8"));
  generated = previous.results;
  console.log(`reusing ${generated.filter((item) => item.story).length}/100 generated drafts`);
} else {
  generated = [];
  for (let start = 0; start < scenarios.length; start += 10) {
    const batch = scenarios.slice(start, start + 10);
    const results = await mapLimit(batch, 4, async (scenario) => {
      try { return await generate(scenario); } catch (error) { return { ...scenario, error: `generation: ${error.message}` }; }
    });
    generated.push(...results);
    console.log(`generated ${generated.length}/100`);
  }
}
const judged = [];
for (let start = 0; start < generated.length; start += 10) {
  const batch = generated.slice(start, start + 10);
  const results = await mapLimit(batch, 4, async (item) => {
    if (item.error) return item;
    try { return await judge(item); } catch (error) { return { ...item, error: `judge: ${error.message}` }; }
  });
  judged.push(...results);
  console.log(`judged ${Math.min(start + 10, generated.length)}/${generated.length}`);
}
const valid = judged.filter((item) => item.scores);
const summary = {
  benchmark: "100-scenario independent story-quality benchmark",
  generationModel,
  judgeModel,
  note: "This evaluates a controlled benchmark writer, not live Vertex/Cloud Run output. Live Vertex verification requires Google ADC or an authenticated staging user.",
  total: judged.length,
  generated: judged.filter((x) => x.title && x.story).length,
  judged: valid.length,
  passed: valid.filter((x) => x.passed).length,
  failed: valid.filter((x) => !x.passed).length,
  generationErrors: judged.filter((x) => String(x.error || "").startsWith("generation:")).length,
  judgeErrors: judged.filter((x) => String(x.error || "").startsWith("judge:")).length,
  averageMinimumScore: valid.length ? valid.reduce((sum, x) => sum + x.minScore, 0) / valid.length : null,
  averageOverallScore: valid.length ? valid.reduce((sum, x) => sum + x.average, 0) / valid.length : null,
  lengthPassRate: valid.length ? valid.filter((x) => x.lengthPass).length / valid.length : null,
  passRate: valid.length ? valid.filter((x) => x.passed).length / valid.length : null,
  byLanguage: Object.fromEntries(languages.map((language) => { const rows = valid.filter((x) => x.language === language); return [language, { total: rows.length, passed: rows.filter((x) => x.passed).length, average: rows.length ? rows.reduce((s, x) => s + x.average, 0) / rows.length : null }]; })),
  byMode: {
    everlasting: valid.filter((x) => x.everlasting).filter((x) => x.passed).length,
    family: valid.filter((x) => x.family).filter((x) => x.passed).length,
    dyslexia: valid.filter((x) => x.dyslexiaMode).filter((x) => x.passed).length,
    neurodivergent: valid.filter((x) => x.neurodivergentMode).filter((x) => x.passed).length,
    combinedAccessibility: valid.filter((x) => x.dyslexiaMode && x.neurodivergentMode).filter((x) => x.passed).length,
  },
};
await writeFile(`${outDir}/story-benchmark-100-results.json`, JSON.stringify({ summary, results: judged }, null, 2));
await writeFile(`${outDir}/story-benchmark-100-summary.json`, JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
