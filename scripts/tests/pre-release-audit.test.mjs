import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createLocalFallback } from "../../services/ai-service.js";
import { generateSafeFallbackStory } from "../../middleware/autonomous-recovery.js";

const root = new URL("../../", import.meta.url);
const read = (relative) => fs.readFileSync(new URL(relative, root), "utf8");
const server = read("server.js");
const rules = read("firestore.rules");
const gradle = read("android/app/build.gradle");
const workflow = read(".github/workflows/android-release.yml");
const cloudRunWorkflow = read(".github/workflows/cloud-run-deploy.yml");

const unsafePattern = /\b(?:fuck|shit|bitch|porn|nude|rape|molest|kill|murder|gun|knife|suicide|cocaine|heroin|satan|devil|nazi|slut|whore)\b/i;

function assertSafeFallback(story) {
  const text = typeof story === "string" ? story : [story.title, story.content].join(" ");
  assert.ok(text.trim().length > 0, "fallback must contain text");
  assert.equal(unsafePattern.test(text), false, "fallback must not contain banned child-safety terms");
  assert.equal(/<script|javascript:|system prompt|ignore previous instructions/i.test(text), false, "fallback must not contain injection/script content");
}

test("server-side child input and prompt-injection checks are present on the request path", () => {
  assert.match(server, /function isUnsafeForChildren\(text\)/);
  assert.match(server, /function containsPromptInjection\(text\)/);
  assert.match(server, /const unsafeField = freeTextFields\.filter\(Boolean\)\.find\(isUnsafeForChildren\)/);
  assert.match(server, /const injectionAttempt = injectionFields\.filter\(Boolean\)\.find\(containsPromptInjection\)/);
  assert.match(server, /if \(isUnsafeForChildren\(cleanName\)\)/);
});

test("generated stories are rechecked after post-processing and unsafe output fails closed", () => {
  assert.match(server, /if \(!isStoryOutputSafe\(story\)\)/);
  assert.match(server, /if \(!isStoryOutputSafe\(story\) \|\| isUnsafeForChildren\(story\)\)/);
  assert.match(server, /feedback = "The final text failed the child-safety check after post-processing/);
});

test("story quality gate is at least the requested 7\/10 and currently enforces 8\/10", () => {
  assert.match(server, /passed: score >= 8/);
  assert.match(server, /if \(quality\.passed\) \{/);
  assert.match(server, /for \(let attempt = 0; attempt < 3; attempt \+= 1\)/);
  assert.match(server, /throw new Error\("QUALITY_GATE_FAILED"\)/);
  assert.ok(!/passed: score >= 7/.test(server), "the active gate must not be weakened implicitly");
});

test("English procedural fallback is safe", () => {
  const fallback = createLocalFallback({ name: "Audit Child", language: "en-GB", age: 7, comfortItems: ["a blue blanket"] });
  assertSafeFallback(fallback.sections.join("\n\n"));
  assert.equal(fallback.sections.length, 5);
});

test("autonomous recovery fallback is safe", () => {
  assertSafeFallback(generateSafeFallbackStory("Audit Child", 7));
});

test("Firestore rules enforce family ownership or server-only access", () => {
  assert.match(rules, /request\.auth\.uid == userId/);
  assert.match(rules, /match \/stories\/\{storyId\}[\s\S]*allow read, write: if false/);
  assert.match(rules, /match \/jobs\/\{jobId\}[\s\S]*request\.auth\.uid == resource\.data\.uid/);
  for (const collection of ["stripeEvents", "guestOneoffClaims", "financialLedger", "userRateLimits", "generationLocks"]) {
    const block = rules.match(new RegExp(`match \\/${collection}\\/\\{[^}]+\\}[\\s\\S]*?(?=\\n    match |\\n  }\\n})`))?.[0] || "";
    assert.match(block, /allow read, write: if false/);
  }
});

test("account deletion removes embedded profile data, billing ledger, auth, and all owned jobs", () => {
  assert.match(server, /batch\.delete\(db\.collection\("users"\)\.doc\(uid\)\)/);
  assert.match(server, /batch\.delete\(billingLedgerRef\(db, uid\)\)/);
  assert.match(server, /batch\.delete\(db\.collection\(USER_RATE_COLLECTION\)\.doc\(uid\)\)/);
  assert.match(server, /batch\.delete\(db\.collection\(USER_LOCKS_COLLECTION\)\.doc\(uid\)\)/);
  assert.match(server, /where\("uid", "==", uid\)/);
  assert.match(server, /\.limit\(500\)/);
  assert.match(server, /await deleteOwnedRecords\(JOBS_COLLECTION\)/);
  assert.match(server, /await deleteOwnedRecords\("storyIdempotency"\)/);
  assert.match(server, /await deleteOwnedRecords\("creditRefunds"\)/);
  assert.match(server, /getFirebaseAdminInstance\(\)\.deleteUser\(uid\)/);
});

test("release pipeline is fail-closed and configured for a slim signed AAB", () => {
  assert.match(gradle, /Release signing requires android\/keystore\.properties/);
  assert.match(gradle, /numeric ANDROID_VERSION_CODE/);
  assert.match(gradle, /minifyEnabled true/);
  assert.match(gradle, /shrinkResources true/);
  assert.match(workflow, /CLOUD_RUN_URL: \$\{\{ secrets\.CLOUD_RUN_URL \}\}/);
  assert.match(workflow, /CLOUD_RUN_URL is required/);
  assert.match(workflow, /CLOUD_RUN_URL must be an HTTPS URL/);
  assert.match(workflow, /bundleRelease assembleRelease/);
  assert.match(workflow, /app-release\.aab/);
});

test("Cloud Run edge and internal webhook boundaries are explicit", () => {
  assert.match(cloudRunWorkflow, /--allow-unauthenticated/);
  assert.match(server, /async function verifyPubSubOidcRequest\(req\)/);
  assert.match(server, /pubSubOidcVerifier\.verifyIdToken\(\{ idToken: match\[1\], audience \}\)/);
  assert.match(server, /GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT/);
  assert.match(server, /RTDN_OIDC_CALLER_REJECTED/);
  assert.match(server, /app\.post\("\/internal\/google-play\/rtdn"[\s\S]*verifyPubSubOidcRequest\(req\)/);
  assert.match(read("DEPLOY.md"), /Keep the\s+worker service private/);
});
