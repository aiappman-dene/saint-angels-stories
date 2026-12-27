# Saint Angels Stories — Staging Verification Report

Date: 27 December 2026

## Executive result

The backend saga, seed-bank, compact-memory, native Gemini schema, quality scoring, readiness endpoint, deployment, and live three-night Dimitrie continuity proof are operational. The complete three-night proof passed the active server gate at 8/10 on every night and persisted through Firestore.

This is **not a complete six-item sign-off** yet because Firebase Phone Auth has not been implemented in the current frontend, and the live proof did not meet the stricter attached 800–1,000-word reporting target on any night. The active runtime gate remains 750–1,050 words, so all three jobs were accepted correctly under the deployed contract.

## Live saga proof

| Night | Title | Seed/category | Measured words | Quality | Realm / continuity |
|---|---|---|---:|---:|---|
| 1 | Dimitrie and the Sky-Garden Symphony | Seed metadata was not returned in the Night 1 result artifact; persisted chapter uses the rooftop-allotment setting | 783 | 8/10 | Rooftop Allotment; discovered the Orion keyhole |
| 2 | Dimitrie and the Sunstone Sea | `ancient-07` / `ancient` | 797 | 8/10 | Sunstone Sea; opened from the Orion keyhole and left a silver-glowing keyhole |
| 3 | Dimitrie and the Beacon of Whispers | `ancient-16` / `ancient` | 782 | 8/10 | Lost island lighthouse; opened from the silver keyhole and left an indigo feather |

Night 3 opened with Dimitrie holding the glowing silver keyhole charm from Night 2 and entering a new lighthouse realm. It resolved the lighthouse beacon problem through patient listening and ended with a peaceful violet sky and a new indigo-feather doorway discovery.

## Firestore continuity verification

The live user’s `users/{uid}/children/dimitrie/everlastingThread/current` document was read through the authenticated Firestore REST API. Verified values:

- `chapterCount: 3`.
- Three chapter records persisted with chapter numbers 1, 2, and 3.
- Cumulative seed IDs include `ancient-07` and `ancient-16`.
- Realm history includes the Rooftop Allotment, Sunstone Sea, and lost island lighthouse, with the bounded recent-realm list retained.
- Hero state preserves Dimitrie, age 7, the glowing silver keyhole charm, visited realms, active cliffhangers, and continuity summaries.
- Each chapter has a quality score of 8 and a gentle unresolved curiosity for the next night.

## Deployment verification

Health and readiness both returned success on staging and production:

- `/health`: `status: ok`, `aiEnabled: true`.
- `/readiness`: `status: ready`.

Latest ready revisions observed:

- Staging API: `story-api-staging-00041-h7f`.
- Staging worker: `story-worker-staging-00040-2jq`.
- Production API: `saint-angels-stories-api-00035-5jk`.
- Production worker: `saint-angels-stories-worker-00015-79x`.

Verified runtime protections:

- `GEMINI_MODEL=gemini-3.5-flash`.
- `GOOGLE_CLOUD_LOCATION=global`.
- `GOOGLE_PLAY_BILLING_ENABLED=false`.
- `GOOGLE_PLAY_RTDN_ENABLED=false`.
- API is public at the edge for Firebase ID-token requests.
- Workers remain private and OIDC-protected.

## Automated verification

- Story-engine suite: 74 passed.
- Locale regression: 96 passed, 0 failed.
- Localization coverage: 902 union keys across 12 locales.
- Android asset parity: 67 public files checked and passed.
- `git diff --check`: passed.
- Seed bank validation: 160 stable categorized seeds.

## Remaining blockers

1. **Firebase Phone Auth:** current `public/firebase-init.js`, `public/modules/auth.js`, `public/app.js`, and `public/index.html` contain no `RecaptchaVerifier`, `signInWithPhoneNumber`, OTP controls, or phone-auth actions. Therefore Phone Auth cannot be marked implemented or verified.
2. **Word-target discrepancy:** Night 1, 2, and 3 measured 783, 797, and 782 words. They passed the active 750–1,050 gate, but do not satisfy the attached 800–1,000-word target. No claim of strict 800–1,000 compliance is made.
3. **Working tree:** the backend/deployment changes remain uncommitted in the current checkout. They are present and deployed, but should be committed after the Phone Auth decision/fix.

## Evidence artifacts

- [Night 1 result](/tmp/dimitrie-night1-result.json)
- [Night 2 result](/tmp/dimitrie-night2-result.json)
- [Night 3 result](/tmp/dimitrie-night3-result.json)
- [Full Night 3 terminal capture](/home/ubuntu/terminal_full_output/2026-12-27_04-29-01_878921_245108.txt)
- [Full Firestore verification capture](/home/ubuntu/terminal_full_output/2026-12-27_04-30-13_158647_245108.txt)
