/**
 * Offline-reviewed standard global text prices, USD per million tokens.
 * Source: https://cloud.google.com/model-garden/pricing (2026-12-29).
 * GBP conversion is a conservative CONFIGURATION ASSUMPTION, not a live FX quote
 * or a Google GBP SKU/invoice guarantee. No discounts/caching/free tiers assumed.
 */
export const STORY_BUDGET_ENV = Object.freeze({
  GEMINI_MODEL: "gemini-3.5-flash",
  GEMINI_HELPER_MODEL: "gemini-3.5-flash-lite",
  // Monitoring target, never an admission ceiling or provider-price guarantee.
  AI_STORY_MAX_GBP: "0.10",
  AI_STORY_BUDGET_POLICY: "warning_only",
  AI_GBP_PER_USD: "0.85",
  AI_PRICE_VALID_UNTIL: "2027-01-26",
});
export const STORY_MODEL_PRICES = Object.freeze({
  "gemini-3.5-flash": Object.freeze({ input: 1.50, output: 9, tier: "flash", thinkingLevel: "LOW" }),
  "gemini-3.1-pro-preview": Object.freeze({ input: 2, output: 12, tier: "pro", thinkingLevel: "LOW" }),
  "gemini-4-neon": Object.freeze({ input: 3.75, output: 15, tier: "pro", thinkingLevel: "LOW" }),
  // Neon input reserves the published 1.25x cache-write rate, not a cache discount.
  "gemini-3.5-flash-lite": Object.freeze({ input: 0.30, output: 2.50, tier: "helper", thinkingLevel: "MINIMAL" }),
});
export const STORY_CALL_LIMITS = Object.freeze({
  planning: Object.freeze({ maxOutputTokens: 4096 }),
  writer: Object.freeze({ maxOutputTokens: 4096 }),
  critic: Object.freeze({ maxOutputTokens: 900 }),
  repair: Object.freeze({ maxOutputTokens: 4096 }),
  polish: Object.freeze({ maxOutputTokens: 4096 }),
});
export const STORY_INPUT_TOKEN_CEILING = 32768;
export const STORY_MAX_GBP = 0.10;
export const MONTHLY_STORY_TARGET_GBP = 30 * STORY_MAX_GBP;
export const MONTHLY_STORY_MAX_NANO_GBP = Math.round(MONTHLY_STORY_TARGET_GBP * 1e9);
export function storyModelConfig(model) {
  const price = typeof model === "string" && Object.hasOwn(STORY_MODEL_PRICES, model) ? STORY_MODEL_PRICES[model] : null;
  if (!price) throw Object.assign(new Error("STORY_MODEL_UNPRICED"), { code: "STORY_MODEL_UNPRICED" });
  // Gemini 3+ requires thinkingLevel; thinkingBudget is deprecated/invalid.
  // maxOutputTokens is the HARD combined thinking + visible-output cap.
  return { thinkingConfig: { thinkingLevel: price.thinkingLevel }, candidateCount: 1 };
}
