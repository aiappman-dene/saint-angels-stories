import fs from 'node:fs';
import vm from 'node:vm';
import { generateStory, DREAMBRAIN_SYSTEM_PROMPT } from '../../services/ai-service.js';
import { DREAMBRAIN_POLICY_VERSION } from '../../public/modules/dreambrain.js';
import { createGlobalDreamVault } from '../../services/global-dream-vault.js';
import { assessNarrativeQuality } from '../../services/story-narrative-quality.js';
import { criticStory, buildTargetedRewriteFeedback } from '../../services/story-quality-passes.js';
import { scoreLocalizedStoryQuality, requestedStoryCompanions } from '../../services/localized-story-quality.js';
import { calculateStoryQuality } from '../../story-engine/analytics/story-quality-engine.js';
import { PremiumQualityValidator } from '../../story-engine/validation/premium-quality-validator.js';
import { applyPostProcessing } from '../../story-engine/runtime/story-runtime.js';
import { applyBedtimeSoftness } from '../../story-engine/orchestration/bedtime-softness-balancer.js';
import { frameworkLoader } from '../../story-engine/runtime/framework-loader.js';
import { normalizeStoryOutput, assertStoryQuality } from '../../story-quality.js';
import { normalizeContentLanguage, isEnglishContent, hasExpectedScript, hasEnglishLeak, countContentWords } from '../../public/modules/story-locale.js';
import { RUNTIME_LIMITS } from '../../config/runtime-limits.js';
import { createStoryBudget } from '../../services/story-cost-budget.js';
import { STORY_GEMINI_MODEL, STORY_HELPER_MODEL } from '../../services/story-quality-passes.js';
const source = fs.readFileSync(new URL('../../server.js', import.meta.url), 'utf8');
export function serverFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  if (start < 0) throw Error(`Missing production function ${name}`);
  const end = source.indexOf('\n}', start) + 2;
  return `${source.slice(Math.max(0, start - 6), start) === 'async ' ? 'async ' : ''}${source.slice(start, end)}`;
}
export function createPipelineContext(overrides = {}) {
  const logs = [];
  const context = vm.createContext({
    console, setTimeout, clearTimeout, AbortController, normalizeContentLanguage,
    isEnglishContent, hasExpectedScript, hasEnglishLeak, normalizeStoryOutput,
    assertStoryQuality, assessNarrativeQuality, calculateStoryQuality,
    PremiumQualityValidator, applyPostProcessing, applyBedtimeSoftness,
    scoreLocalizedStoryQuality, requestedStoryCompanions, countContentWords, criticStory, buildTargetedRewriteFeedback,
    generateGeminiStory: generateStory, RUNTIME_LIMITS, STORY_GEMINI_MODEL, STORY_HELPER_MODEL,
    // Quality-gate fixtures isolate literary/safety behavior. Dedicated budget
    // tests pass a REAL budget through options.costBudget and assert rejection.
    createStoryBudget: () => ({ preflightWriter() {}, preflightPipeline() {}, snapshot: () => ({ isolatedQualityFixture: true }) }),
    realStoryBudget: createStoryBudget,
    DREAMBRAIN_SYSTEM_PROMPT, DREAMBRAIN_POLICY_VERSION, createGlobalDreamVault,
    getRecentUsedSeeds: async () => [], getChildStoryMemory: async () => null,
    logEvent: value => { logs.push(value); }, ...overrides,
  });
  vm.runInContext(source.slice(source.indexOf('const CHILD_SAFETY_BANNED ='), source.indexOf('// Prompt injection patterns')), context);
  for (const name of ['normalizeLeetSpeak', 'isUnsafeForChildren', 'isStoryOutputSafe', 'countWords', 'formatStoryParagraphs', 'polishStory', 'hasRepetition', 'hasClearBeginning', 'hasClearEnding', 'readsNaturally', 'isLocalizedTitleValid', 'validateSleepyStoryContract', 'scoreFinalStoryQuality', 'finalizeStoryLocally', 'generateWithTimeout', 'runStoryPipeline']) {
    vm.runInContext(`${name} = (${serverFunction(name)});`, context);
  }
  Object.assign(context, overrides);
  return { context, logs, run: context.runStoryPipeline, score: context.scoreFinalStoryQuality };
}
