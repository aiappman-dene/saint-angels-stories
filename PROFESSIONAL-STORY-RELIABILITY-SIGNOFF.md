# Saint Angels Stories — Story Reliability Sign-Off

**Date:** 2027-01-01  
**Commit:** `b4e77fa61a436c381979edd88c99dbdf612e15c1`  
**Branch:** `main`  
**Repository push:** Confirmed; local `HEAD` matches `origin/main`.

## Executive result

The code-level reliability work for Magic Adventure, Sleepy Story, Family Stories, and Everlasting Story is complete and validated offline. The main production failure was a frontend payload contamination bug: the shared finalizer in `public/app.js` treated every `mode === "hero"` request as an Everlasting request by setting `everlastingStory=true`. Ordinary Magic Adventure/Hero requests were therefore routed into the Everlasting chapter pipeline, which could fail quality/continuity validation and refund the job instead of opening a story. The finalizer now sets the flag only when it is explicitly present in the request input.

A second improvement adds bounded, allowlisted diagnostics. Failed jobs can retain and return only safe failure codes, bounded categories, attempt/score/word-count fields, pass state, and critic minimum. Provider errors, story text, tokens, private input, credentials, and App Check tokens are not exposed.

## Code-level failures fixed

- Corrected Hero/Magic Adventure to Everlasting flag contamination in `public/app.js`.
- Added a regression test proving an ordinary Hero request submits `mode: "hero"` with `everlastingStory: false`.
- Preserved explicit Everlasting Night 1+ routing through the canonical `long-surprise` branch and retained continuity fields.
- Hardened safe failure serialization and persistent frontend failure notices so failed generation does not silently appear to return to Home.
- Preserved canonical mode mapping, quality gates, refunds, idempotency, world-canon validation, and 12-locale behavior.
- Synchronized corrected public assets into the Android Capacitor bundle.
- Added/retained world-canon regression coverage, including rejection of disconnected cross-world mechanics.
- Added a package override for transitive `ws` to remove the reported high-severity dependency vulnerability.

## Validation evidence

The final full `npm test` run after the dependency repair reported:

- **1,542 tests total**
- **1,521 passed**
- **0 failed**
- **21 skipped**
- **0 cancelled**

Additional checks:

- `npm audit --omit=dev --audit-level=high`: **0 vulnerabilities**.
- Localization regression: **98 passed, 0 failed**, across **12 locales** and **944 union keys**.
- Android asset parity: **76 public files checked, passed**, including `runtime-config.js`.
- `node --check public/app.js`: passed.
- `node --check server.js`: passed.
- `git diff --check`: passed.
- Everlasting mocked pipeline: Nights **1–30** passed with no simulated request-length failure or memory-loss failure.
- Mocked concurrency/retry coverage includes **600 simultaneous requests**, bounded in-flight provider calls, duplicate/idempotency protection, refund behavior, and retry deadline handling.

## Git result

The complete validated worktree was committed without discarding existing project changes:

```text
b4e77fa Fix story generation reliability and safe diagnostics
```

The commit was pushed successfully to `origin/main`.

## Current production verification

The currently deployed production services were checked read-only:

| Check | Result |
|---|---|
| API `/health` | HTTP 200 |
| API `/readiness` | HTTP 200 |
| API `/ready` | HTTP 200 |
| Unauthenticated API `/generate` | HTTP 401; App Check enforcement active |
| Unauthenticated worker `/health` | HTTP 403; worker remains private |
| API traffic | 100% to `saint-angels-stories-api-00050-cnr` |
| Worker traffic | 100% to `saint-angels-stories-worker-00030-2kj` |

The currently deployed environment inspection confirmed:

- `GEMINI_MODEL=gemini-3.5-flash`.
- `REQUIRE_AUTH_FOR_AI_ROUTES=true`.
- `REQUIRE_APP_CHECK=true`.
- `GOOGLE_PLAY_BILLING_ENABLED=false`.
- `GOOGLE_PLAY_RTDN_ENABLED=false`.
- API and worker use the production project and Europe-west2 service URLs.
- Worker OIDC audience remains the private worker URL.
- The API edge is public at Cloud Run IAM level but protected in application middleware, as required for Firebase Auth/App Check headers.

## Deployment status and limitation

The corrected commit was **not redeployed** in this pass. The repository’s approved shelf-ready deployment workflow is fail-closed until **2027-01-26** and requires explicit owner configuration/proof and budget approvals. I did not bypass that guardrail, did not enable billing or RTDN, and did not make live Vertex AI calls.

Therefore, the exact corrected production revision IDs do not yet exist. The revision IDs above are the currently live, previously deployed revisions and must not be mistaken for the repaired revision. Once the deployment gate is legitimately open and the required owner configuration is supplied, deploy `b4e77fa` through the approved shelf-ready workflow, then repeat health/readiness, 401/403, revision-traffic, environment, and authenticated story checks.

A real authenticated Firebase phone/App Check story-generation test also remains outstanding. Offline and mocked validation is comprehensive, but it cannot prove a real phone’s Firebase ID token, Play Integrity/App Check token, Firestore credit state, Cloud Tasks dispatch, private worker OIDC call, Vertex response, and Story Reader display as one live chain. No live story-generation proof is claimed here.

## Safeguards preserved

The £0-spend safeguards remain in force: billing and RTDN are disabled, Cloud Run deployment configuration requires `min-instances=0`, the worker remains private, Auth and App Check remain required, and no backups or PITR settings were changed.

## Final assessment

**Code-level audit:** PASS.  
**Offline quality, continuity, security-contract, localization, Android-parity, and concurrency validation:** PASS.  
**GitHub main synchronization:** PASS.  
**Current production health/security posture:** PASS for existing revisions.  
**Corrected production deployment:** BLOCKED by the repository’s mandatory date/owner-proof deployment gate.  
**Live authenticated story proof:** NOT CLAIMED; requires a valid Firebase Auth plus App Check phone session after deployment.
