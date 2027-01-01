/**
 * Framework Loader
 *
 * Preloads all production framework documents and locked-config
 * JSON files at server startup. Zero disk I/O at request time.
 *
 * Frameworks are the locked storytelling constitution used by the Gemini 2.5
 * Flash runtime. Editing a framework file and restarting the server is the
 * only correct way to upgrade storytelling quality.
 *
 * Usage:
 *   import { frameworkLoader } from "./story-engine/runtime/framework-loader.js";
 *   frameworkLoader.preload();              // call once at server boot
 *   frameworkLoader.get("masterConstitution")  // O(1) at request time
 *   frameworkLoader.buildGeminiSystemPrompt()  // assembles full system prompt
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { compactFramework } from "./compact-framework-prompt.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FRAMEWORKS_DIR   = path.join(__dirname, "..", "production-frameworks");
const LOCKED_CONFIG_DIR = path.join(__dirname, "..", "locked-config");
// Production framework files, loaded in display order
const FRAMEWORK_FILES = {
  masterConstitution:      "MASTER_STORY_CONSTITUTION.md",
  valhallaQuality:         "VALHALLA_QUALITY_STANDARD.md",
  disneyQuality:           "DISNEY_QUALITY_STANDARD.md",
  familyMagicConstitution: "FAMILY_MAGIC_CONSTITUTION.md",
  bedtimePsychology:       "BEDTIME_PSYCHOLOGY_SYSTEM.md",
  emotionalRhythm:         "EMOTIONAL_RHYTHM_STANDARD.md",
  cinematicProse:          "CINEMATIC_PROSE_STANDARD.md",
  sensoryOrchestration:    "SENSORY_ORCHESTRATION_STANDARD.md",
  continuityMemory:        "CONTINUITY_MEMORY_STANDARD.md",
  storyflowPacing:         "STORYFLOW_PACING_STANDARD.md",
  validationConstitution:  "VALIDATION_CONSTITUTION.md",
  refinementConstitution:  "REFINEMENT_CONSTITUTION.md",
  runtimeDirective:        "GEMINI_RUNTIME_DIRECTIVE.md",
};

// Locked config JSON files
const CONFIG_FILES = {
  bedtimeRules:    "bedtime-rules.json",
  emotionalRules:  "emotional-rules.json",
  senoryRules:     "sensory-rules.json",
  proseRules:      "prose-rules.json",
  pacingRules:     "pacing-rules.json",
  continuityRules: "continuity-rules.json",
  validatorRules:  "validator-rules.json",
};

const FRAMEWORK_PATHS = Object.fromEntries(
  Object.entries(FRAMEWORK_FILES).map(([key, filename]) => [key, path.join(FRAMEWORKS_DIR, filename)]),
);
const CONFIG_PATHS = Object.fromEntries(
  Object.entries(CONFIG_FILES).map(([key, filename]) => [key, path.join(LOCKED_CONFIG_DIR, filename)]),
);

// Ordered list of frameworks to include in the Gemini system prompt
const SYSTEM_PROMPT_ORDER = [
  "masterConstitution",
  "valhallaQuality",
  "disneyQuality",
  "emotionalRhythm",
  "bedtimePsychology",
  "cinematicProse",
  "sensoryOrchestration",
  "storyflowPacing",
  "continuityMemory",
  "familyMagicConstitution",
  "refinementConstitution",
  "runtimeDirective",
];

export class FrameworkLoader {
  constructor() {
    this.frameworks = {};
    this.config     = {};
    this._loaded    = false;
  }

  _readFile(filePath) {
    try {
      return fs.readFileSync(filePath, "utf8");
    } catch {
      return null;
    }
  }

  _readJson(filePath) {
    try {
      return JSON.parse(fs.readFileSync(filePath, "utf8"));
    } catch {
      return null;
    }
  }

  _normalizeRuntimeTerminology(content) {
    return String(content || "")
      .replace(/Gemini\s+Opus/gi, "Gemini 2.5 Flash")
      .replace(/\bSonnet\b/gi, "Gemini 2.5 Flash")
      .replace(/\bOpus\b/gi, "Gemini 2.5 Flash");
  }

  preload() {
    let loaded = 0;
    let missing = 0;

    // Load production frameworks
    for (const [key, filePath] of Object.entries(FRAMEWORK_PATHS)) {
      const content = this._readFile(filePath);
      if (content) {
        this.frameworks[key] = this._normalizeRuntimeTerminology(content);
        loaded++;
      } else {
        this.frameworks[key] = "";
        missing++;
        console.warn(`[FrameworkLoader] Missing production framework: ${FRAMEWORK_FILES[key]}`);
      }
    }

    // Load locked config
    for (const [key, filePath] of Object.entries(CONFIG_PATHS)) {
      const data = this._readJson(filePath);
      if (data) this.config[key] = data;
    }

    this._loaded = true;

    const configCount = Object.keys(this.config).length;
    console.log(`[FrameworkLoader] Loaded ${loaded} frameworks, ${configCount} config files${missing > 0 ? ` (${missing} missing)` : ""}`);
    return this;
  }

  /**
   * Get a single framework by key.
   */
  get(key) {
    if (!this._loaded) this.preload();
    return this.frameworks[key] || "";
  }

  /**
   * Get a locked config object by key.
   */
  getConfig(key) {
    if (!this._loaded) this.preload();
    return this.config[key] || null;
  }

  getAll() {
    if (!this._loaded) this.preload();
    return { ...this.frameworks };
  }

  getAllConfig() {
    if (!this._loaded) this.preload();
    return { ...this.config };
  }

  /**
   * Assembles reviewed model-facing rules, not repeated framework examples.
   * Full source documents remain available via get/getAll. Changed sources use
   * full text until reviewed, preserving new rules rather than dropping them.
   * Falls back gracefully if frameworks are incomplete.
   *
   * @returns {string|null} Assembled system prompt, or null if < 4 frameworks loaded
   */
  buildGeminiSystemPrompt() {
    if (!this._loaded) this.preload();

    const parts = SYSTEM_PROMPT_ORDER
      .map((key) => this.frameworks[key] && compactFramework(key, this.frameworks[key]))
      .filter((content) => content && content.trim().length > 100);

    if (parts.length < 4) {
      // Not enough frameworks — caller should fall back to static STORY_SYSTEM_PROMPT
      return null;
    }

    return `SAINT ANGELS STORIES LOCKED PRODUCTION FRAMEWORK\nVersion: 1.1.0 | Runtime: Gemini 2.5 Flash\nReviewed compact model projection. CURRENT STRUCTURED STORY CONTRACT resolves legacy length, scene, companion and Everlasting examples; safety, child agency, canon, accessibility and quality gates remain mandatory.\n\n${parts.join("\n\n")}`;
  }

  isLoaded() {
    return this._loaded;
  }

  hasProductionFrameworks() {
    if (!this._loaded) return false;
    return SYSTEM_PROMPT_ORDER.filter((k) => this.frameworks[k]?.length > 100).length >= 6;
  }
}

// Singleton — imported once, shared across all requests
export const frameworkLoader = new FrameworkLoader();
export default frameworkLoader;
