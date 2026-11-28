/**
 * Model Configuration
 * Defines LLM model choices and capabilities
 * 
 * ARCHITECTURE RULE:
 * - Gemini: Framework creation, narrative design, orchestration planning
 * - Gemini: Runtime story generation, refinement execution
 * - All model calls are injected through this config
 */

export const MODELS = {
  // Framework Design & Orchestration (expensive, high-quality)
  GEMINI: {
    id: "gemini-2.5-flash",
    type: "framework",
    capabilities: [
      "narrative-framework-design",
      "emotional-architecture",
      "character-philosophy",
      "scene-structure-planning",
      "refinement-rules"
    ],
    costTier: "premium",
    latency: "high"
  },

  // Runtime Production (efficient, consistent)
  GEMINI_RUNTIME: {
    id: "gemini-2.5-flash",
    type: "runtime",
    capabilities: [
      "story-generation",
      "scene-writing",
      "prose-refinement",
      "sensory-injection",
      "final-polish"
    ],
    costTier: "standard",
    latency: "low"
  }
};

/**
 * Model selection strategy
 */
export const MODEL_STRATEGY = {
  // Use Gemini for framework-building phases
  frameworkDesign: MODELS.GEMINI,
  narrativeArchitecture: MODELS.GEMINI,
  orchestrationPlanning: MODELS.GEMINI,

  // Use Gemini for all runtime operations
  storyGeneration: MODELS.GEMINI_RUNTIME,
  sceneRefinement: MODELS.GEMINI_RUNTIME,
  proofReading: MODELS.GEMINI_RUNTIME
};

/**
 * Model context windows and token limits
 */
export const TOKEN_LIMITS = {
  [MODELS.GEMINI.id]: {
    contextWindow: 200000,
    maxOutput: 4096,
    safetyMargin: 0.85
  },
  [MODELS.GEMINI_RUNTIME.id]: {
    contextWindow: 200000,
    maxOutput: 4096,
    safetyMargin: 0.85
  }
};

export default {
  MODELS,
  MODEL_STRATEGY,
  TOKEN_LIMITS
};
