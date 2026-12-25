/**
 * Ending Descent Refiner
 *
 * Called when CompletionValidator detects a weak or truncated ending.
 * The model must supply a story-specific ending; this pass must never append
 * a reusable closing sentence that makes different stories sound identical.
 * Applied POST-generation — never sent to the LLM.
 */

/**
 * @param {string} ending   - The current ending section text
 * @param {string} childName
 * @returns {string}
 */
export function applyEndingDescent(ending = "", _childName = "The child") {
  return String(ending || "").trim();
}

export default applyEndingDescent;
