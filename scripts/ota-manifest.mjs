import crypto from "node:crypto";

const SHA256 = /^[a-f0-9]{64}$/i;

export function validateOtaManifest(manifest, { requireHttps = true } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("OTA manifest must be an object");
  if (typeof manifest.version !== "string" || !/^\d{4}\.\d{2}\.\d{2}(?:[-+][A-Za-z0-9.-]+)?$/.test(manifest.version)) {
    throw new Error("OTA manifest version must be a date-based version such as 2026.12.15");
  }
  if (typeof manifest.url !== "string" || !manifest.url.trim()) throw new Error("OTA manifest url is required");
  const parsed = new URL(manifest.url);
  if (requireHttps && parsed.protocol !== "https:") throw new Error("OTA manifest url must use HTTPS");
  if (!parsed.pathname.endsWith(".zip")) throw new Error("OTA bundle url must point to a .zip file");
  if (!SHA256.test(manifest.sha256 || "")) throw new Error("OTA manifest sha256 must be a 64-character hexadecimal SHA-256 digest");
  if (!Number.isInteger(manifest.size) || manifest.size <= 0) throw new Error("OTA manifest size must be a positive integer");
  if (manifest.appId !== "com.saintangelsstories.app") throw new Error("OTA manifest appId does not match Saint Angels Stories");
  if (manifest.channel !== "production" && manifest.channel !== "staging") throw new Error("OTA manifest channel must be production or staging");
  return {
    version: manifest.version,
    url: manifest.url,
    sha256: manifest.sha256.toLowerCase(),
    size: manifest.size,
    appId: manifest.appId,
    channel: manifest.channel,
  };
}

export function sha256File(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const fs = await import("node:fs/promises");
  const file = process.argv[2];
  if (!file) throw new Error("Usage: node scripts/ota-manifest.mjs <manifest.json>");
  const manifest = JSON.parse(await fs.readFile(file, "utf8"));
  console.log(JSON.stringify(validateOtaManifest(manifest), null, 2));
}
