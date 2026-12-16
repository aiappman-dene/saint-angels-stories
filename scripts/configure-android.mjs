import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const apiBaseUrl = String(process.env.VITE_API_BASE_URL || process.env.API_BASE_URL || "").trim().replace(/\/$/, "");
const otaManifestUrl = String(process.env.OTA_MANIFEST_URL || "").trim();
const otaChannel = String(process.env.OTA_CHANNEL || "staging").trim() || "staging";
if (!/^https:\/\//i.test(apiBaseUrl)) {
  throw new Error("Set VITE_API_BASE_URL to the HTTPS Cloud Run service URL before configuring Android.");
}

const firebaseConfig = {
  apiKey: String(process.env.FIREBASE_API_KEY || "").trim(),
  authDomain: String(process.env.FIREBASE_AUTH_DOMAIN || "").trim(),
  projectId: String(process.env.FIREBASE_PROJECT_ID || "").trim(),
  storageBucket: String(process.env.FIREBASE_STORAGE_BUCKET || "").trim(),
  messagingSenderId: String(process.env.FIREBASE_MESSAGING_SENDER_ID || "").trim(),
  appId: String(process.env.FIREBASE_APP_ID || "").trim(),
};
const missingFirebase = Object.entries(firebaseConfig).filter(([, value]) => !value).map(([key]) => key);
if (missingFirebase.length) {
  throw new Error(`Missing Firebase runtime values: ${missingFirebase.join(", ")}. Provide the final Firebase project configuration before building Android.`);
}

await mkdir("public", { recursive: true });
await writeFile(
  "public/runtime-config.js",
  `// Generated for the native Android build.\nwindow.API_BASE_URL = ${JSON.stringify(apiBaseUrl)};\nwindow.SAINT_ANGELS_OTA_MANIFEST_URL = ${JSON.stringify(otaManifestUrl)};\nwindow.SAINT_ANGELS_OTA_CHANNEL = ${JSON.stringify(otaChannel)};\nwindow.__FIREBASE_CONFIG__ = ${JSON.stringify(firebaseConfig, null, 2)};\n`,
  "utf8",
);

execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["cap", "sync", "android"], {
  stdio: "inherit",
});
console.log(`Configured Android API base: ${apiBaseUrl}`);
