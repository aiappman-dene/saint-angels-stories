import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const apiBaseUrl = String(process.env.VITE_API_BASE_URL || process.env.API_BASE_URL || "").trim().replace(/\/$/, "");
if (!/^https:\/\//i.test(apiBaseUrl)) {
  throw new Error("Set VITE_API_BASE_URL to the HTTPS Cloud Run service URL before configuring Android.");
}

await mkdir("public", { recursive: true });
await writeFile(
  "public/runtime-config.js",
  `// Generated for the native Android build.\nwindow.API_BASE_URL = ${JSON.stringify(apiBaseUrl)};\n`,
  "utf8",
);

execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["cap", "sync", "android"], {
  stdio: "inherit",
});
console.log(`Configured Android API base: ${apiBaseUrl}`);
