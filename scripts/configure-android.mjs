import { mkdir, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";

const apiBaseUrl = String(process.env.VITE_API_BASE_URL || process.env.API_BASE_URL || "").trim().replace(/\/$/, "");
const environment = String(process.env.APP_ENV || process.env.NODE_ENV || "staging").trim().toLowerCase();
if (environment !== "staging" && environment !== "production") throw new Error("APP_ENV must be staging or production.");
const otaManifestUrl = String(process.env.OTA_MANIFEST_URL || "").trim();
const otaChannel = String(process.env.OTA_CHANNEL || environment).trim() || environment;
const otaEnabled = String(process.env.OTA_ENABLED || "").trim().toLowerCase();
const billingEnabled = String(process.env.GOOGLE_PLAY_BILLING_ENABLED || "false").trim().toLowerCase();
if (!["true", "false"].includes(billingEnabled)) throw new Error("GOOGLE_PLAY_BILLING_ENABLED must be true or false.");
if (billingEnabled === "true") {
  if (process.env.SHELF_COMMERCE_APPROVED !== "true") throw new Error("Commerce build approval is required.");
  const { assertCloudSpendingAuthorized } = await import("./assert-cloud-spend-authorized.mjs");
  assertCloudSpendingAuthorized();
}
if (otaEnabled !== "true" && otaEnabled !== "false") throw new Error("Set OTA_ENABLED=true with OTA_MANIFEST_URL, or OTA_ENABLED=false to disable OTA explicitly.");
if (otaEnabled === "true" && !/^https:\/\//i.test(otaManifestUrl)) throw new Error("OTA_ENABLED=true requires OTA_MANIFEST_URL to be an HTTPS URL.");
if (otaEnabled === "false" && otaManifestUrl) throw new Error("OTA_ENABLED=false requires OTA_MANIFEST_URL to be empty.");
if (otaChannel !== environment) throw new Error(`OTA_CHANNEL (${otaChannel}) must match APP_ENV (${environment}).`);
if (!/^https:\/\//i.test(apiBaseUrl)) {
  throw new Error("Set VITE_API_BASE_URL to the HTTPS Cloud Run service URL before configuring Android.");
}
if (environment === "production" && /staging|localhost|127\.0\.0\.1/i.test(apiBaseUrl)) throw new Error("Production Android configuration cannot use a staging or localhost API URL.");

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
  `// Generated for the ${environment} native Android build.\nwindow.SAINT_ANGELS_APP_VERSION = ${JSON.stringify(process.env.ANDROID_VERSION_NAME || "2026.12.29")};\nwindow.SAINT_ANGELS_ENVIRONMENT = ${JSON.stringify(environment)};\nwindow.API_BASE_URL = ${JSON.stringify(apiBaseUrl)};\nwindow.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED = ${billingEnabled};\nwindow.SAINT_ANGELS_OTA_ENABLED = ${otaEnabled};\nwindow.SAINT_ANGELS_OTA_MANIFEST_URL = ${JSON.stringify(otaManifestUrl)};\nwindow.SAINT_ANGELS_OTA_CHANNEL = ${JSON.stringify(otaChannel)};\nwindow.__FIREBASE_CONFIG__ = ${JSON.stringify(firebaseConfig, null, 2)};\n`,
  "utf8",
);

execFileSync(process.platform === "win32" ? "npx.cmd" : "npx", ["cap", "sync", "android"], {
  stdio: "inherit",
});
console.log(`Configured Android API base: ${apiBaseUrl}`);
