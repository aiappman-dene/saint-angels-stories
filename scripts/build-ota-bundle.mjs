import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { validateOtaManifest } from "./ota-manifest.mjs";

const execFileAsync = promisify(execFile);
const root = path.resolve(process.cwd());
const outputDir = path.resolve(process.env.OTA_OUTPUT_DIR || "dist/ota");
const channel = process.env.OTA_CHANNEL || "staging";
const version = process.env.OTA_VERSION || `2026.12.15-${process.env.GITHUB_SHA?.slice(0, 12) || "local"}`;
const publicDir = path.join(root, "public");
const zipPath = path.join(outputDir, `saint-angels-stories-${channel}-${version}.zip`);

await fs.rm(outputDir, { recursive: true, force: true });
await fs.mkdir(outputDir, { recursive: true });
await execFileAsync("zip", ["-qr", zipPath, "."], { cwd: publicDir });
const bytes = await fs.readFile(zipPath);
const manifest = validateOtaManifest({
  version,
  url: `${process.env.OTA_PUBLIC_BASE_URL || "https://updates.example.invalid/updates"}/${path.basename(zipPath)}`,
  sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
  size: bytes.length,
  appId: "com.saintangelsstories.app",
  channel,
});
await fs.writeFile(path.join(outputDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`OTA bundle created: ${zipPath}`);
console.log(`OTA manifest created: ${path.join(outputDir, "manifest.json")}`);
