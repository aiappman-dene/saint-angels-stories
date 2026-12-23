// =============================================================================
// Shared utilities — imported by app.js and story-engine.js
// =============================================================================

export function pick(arr) {
  return arr[Math.floor(Math.random() * arr.length)];
}

/** Unicode-aware display casing for child names. Preserves the user's name while
 * uppercasing the first grapheme/letter in every whitespace-separated part. */
export function formatChildName(name) {
  if (!name) return "A little one";
  return String(name).trim().split(/(\s+)/u).map((part) => {
    if (/^\s+$/u.test(part)) return part;
    const first = part.match(/^\p{L}/u)?.[0];
    return first ? first.toLocaleUpperCase() + part.slice(first.length) : part;
  }).join("");
}

export function formatName(name) {
  return formatChildName(name);
}
