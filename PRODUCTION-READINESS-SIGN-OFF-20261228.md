# Saint Angels Stories — Production Readiness Sign-Off

**Verification date:** 2026-12-28  
**Repository:** `saint-angels-stories`  
**Release image:** `europe-west2-docker.pkg.dev/saint-angels-stories/saint-angels-stories/saint-angels-stories-api:readiness-20261228-v3`  
**Image digest:** `sha256:7f3b5a586572e53be8cd0a29dc9ef5ea2ebd704b064f01f929947dc77722b77b`

## Executive result

The code, security posture, localization suite, Cloud Run health, cost guardrails, dependency audit, and signed Android release build passed. **Commercial sign-off remains BLOCKED** because the fresh three-night live Dimitrie proof could not be completed under strict App Check: the sandbox cannot mint a valid project-issued App Check token, and Google rejected a temporary service-account JWT with `invalid_grant`. App Check was not weakened in the final deployment.

## Pass/fail matrix

| Area | Result | Evidence |
|---|---:|---|
| Full automated suite | PASS | `npm test`: exit 0; 96 locale checks, 913 union keys, 12 locales, 67 Android assets |
| Dependency security | PASS | `npm audit --omit=dev --audit-level=high`: 0 vulnerabilities |
| Prompt contract | PASS | Focused backend/story-memory suite: 9 passed, 0 failed; target 850–950, accepted 750–1,050 |
| Cloud Run health/readiness | PASS | Staging and production `/health` and `/readiness`: HTTP 200 |
| API edge rejection | PASS | Unauthenticated `/generate`: HTTP 401 App integrity failure on staging and production |
| Private worker | PASS | Unauthenticated worker `/health`: HTTP 403 on staging and production |
| Runtime guardrails | PASS | Gemini 3.5 Flash; Auth/App Check enabled; Billing/RTDN false; min scale zero |
| Firestore isolation | PASS | Owner-scoped rules and per-child Everlasting paths audited |
| Android release build | PASS | Signed customer AAB; SDK 36; min SDK 24; R8/resource shrinking; minimal permissions |
| Legal pages | PASS | Existing production HTTP 200 checks recorded for privacy, terms, and delete-account pages |
| Three-night live saga | BLOCKED | Night 1 reached generation but strict App Check token was unavailable for a clean rerun after the prompt fix |
| Final commercial sign-off | BLOCKED | Must rerun the three-night proof with a valid Firebase App Check token |

## Cloud Run revisions

- Staging API: `story-api-staging-00047-v5s`
- Staging worker: `story-worker-staging-00043-ckd`
- Production API: `saint-angels-stories-api-00038-9lj`
- Production worker: `saint-angels-stories-worker-00018-tzb`

Both API services use the public mobile edge with application-level Firebase Auth/App Check. Both workers remain private and require Cloud Run invocation authorization. Billing and RTDN remain disabled.

## Live saga evidence

The fresh proof account was synthetic and staging-only. It received 30 staging test credits. The first live request reached the deployed pipeline and consumed a staging credit, proving Auth, credit consumption, queue dispatch, and worker processing. The raw result was:

```json
{"status":"failed","story":null,"title":null,"error":"story_failed","consumed":"stagingTestCredits","language":"en-GB","childName":"Dimitrie","mode":"random","usedSeed":null,"continuitySummary":null,"qualityScore":null}
```

The exact staging log evidence for Night 1 was:

```text
[QUALITY_GATE] attempt=1 score=7/10 passed=false child=Dimitrie
Final story for Dimitrie local quality warning: Final story for Dimitrie failed quality checks: The story mixes dialects and still contains center.
[QUALITY_GATE_FAILED] bestScore=0/10 child=Dimitrie
[JOBS] failed job=e3f777a2-fead-4cd3-b089-270a534c7839: QUALITY_GATE_FAILED
[REFUND] job=e3f777a2-fead-4cd3-b089-270a534c7839 uid=... bucket=stagingTestCredits
```

The prompt was corrected to explicitly require British spellings and forbid `center`, `color`, `favorite`, `cozy`, `mom`, `traveling`, `realized`, `recognized`, and `organized`. The corrected image was deployed, but the final clean three-night proof is still blocked by the inability to obtain a valid App Check token in this execution environment. No Night 2 or Night 3 result is claimed for the corrected revision.

## Android AAB

- Artifact: [customer release AAB](/home/ubuntu/saint-angels-stories/android/app/build/outputs/bundle/customerRelease/app-customer-release.aab)
- Size: 38 MB
- SHA-256: `17635e84da6e701655585227a36d08c4ba7860eefe8524673313a12be00d9ece`
- `compileSdk`: 36
- `targetSdk`: 36
- `minSdk`: 24
- Release R8: enabled
- Resource shrinking: enabled
- Manifest permissions: `INTERNET`, `ACCESS_NETWORK_STATE`

## Reusable verification skill

- Draft: `/home/ubuntu/saint-angels-production-verification`
- Packaged archive: [Saint Angels production verification skill](/home/ubuntu/saint-angels-production-verification.skill)
- Skill SHA-256: `efd63ada94447e95d3021f27474b39555cfee9896bcb0e59bd77126e5d239613`

The skill is ready for the user to save to My Skills; it is not automatically installed into the library.

## Remaining release blocker

Run the three-night Dimitrie proof from a device or CI runner capable of obtaining a valid Firebase App Check token for the registered Android/Web app. Keep `REQUIRE_APP_CHECK=true` throughout that proof. Once Nights 1–3 each meet the 8/10 score, 850–950 target (750–1,050 accepted), continuity, distinct-realm, and summary limits, update this report from BLOCKED to PASS and perform the final commit/sign-off.
