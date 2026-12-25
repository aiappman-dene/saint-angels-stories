# Saint Angels Stories — Staging Sign-off

**Date:** 23 December 2026  
**Branch:** `staging/warm-gold-everlasting-20261216`  
**Commit:** `bd0ab29`  
**Production/main:** untouched.

## Result

The remaining bottom-half directive work is implemented and deployed to staging only. The parent-level classic-tale preference is now available in Settings, the existing server-side story selection remains approximately 80% original imaginative adventures and 20% shared public-domain moral/classic faith-inspired inspiration when enabled, and all 12 supported locales contain the new labels and status messages.

## Critical Issues 1–3 and Deliverables 1–4

### 1. Story variety and parent control

- `services/ai-service.js`: retained and verified the server-side `Math.random() < 0.2` classic-tale selection, with inclusive Muslim, Christian, Jewish, Buddhist, and secular framing and public-domain/moral/faith-inspired wording.
- `public/modules/app-state.js`: added the account-level `includeClassicTales` default (`true`).
- `public/modules/children.js`: hydrates the preference from the user profile, defaulting safely to enabled unless explicitly false.
- `public/index.html`: added the parent Settings card and toggle.
- `public/app.js`: persists the parent preference, uses it together with the per-child preference in story requests, and shows localized enabled/disabled/save-failed feedback.
- `public/modules/i18n.js` and `public/modules/runtime-catalog.js`: added six native labels/messages for all 12 locales.

### 2. Google Play adult verification

- `public/parental-gate.js`: existing localized arithmetic adult gate remains the purchase gate.
- `public/app.js`: `handleSubscribe()` invokes `requireParentalGate("make a purchase")` before both native Google Play Billing and web checkout execution.
- `scripts/tests/purchase-gate-order.test.mjs`: regression test now fails if either purchase path moves before adult verification.
- The gate is in front of subscription and one-off/top-up flows; no live billing was enabled.

### 3. Store preview screenshots

Replaced the four preview PNGs with current dark/warm-gold Android-framed 1080×1920 assets using current product labels and layout language. No Read Aloud icon or text is present:

- `marketing/store-graphics/preview-01-languages-1080x1920.png`
- `marketing/store-graphics/preview-02-everlasting-1080x1920.png`
- `marketing/store-graphics/preview-03-accessibility-1080x1920.png`
- `marketing/store-graphics/preview-04-family-library-1080x1920.png`

The existing 1024×500 feature graphic was left unchanged.

### 4. Staging test credits

Authorized staging account `aiappman@gmail.com` received exactly 30 credits through the protected staging admin route.

- Grant response: `ok: true`, `credits: 30`, target UID `X5CbzSMciec1wYqp2RzyZPG1dDJ3`.
- Authenticated balance response: `staging_test_credits: 30`.
- No production billing or production credit balance was changed.

## Verification

- `npm test`: **71 tests passed, 0 failed**.
- Locale regression: **96 passed, 0 failed; 902 union keys across 12 locales**.
- Android asset parity: **67 public files passed**, including `runtime-config.js`.
- `node --check public/app.js`: passed.
- `node --check server.js`: passed.
- `git diff --check`: passed.
- Purchase gate regression: passed.
- Existing automated coverage also verifies the 8/10 quality gate, safety filtering, accessibility prompt adaptation, payment idempotency/race protection, and 950–1,250-word story contract.

## Staging Cloud Run

Image built and pushed:

`europe-west2-docker.pkg.dev/saint-angels-stories/saint-angels-stories/story-api:bd0ab29`

Digest: `sha256:8acc74b0467c8fbbc5fb7ecd06f2f6e72f939e94281d5ba087f75aab961c954d`

- API revision: `story-api-staging-00021-sj5`
- Worker revision: `story-worker-staging-00014-bj8`
- API URL: https://story-api-staging-243378344172.europe-west2.run.app
- API `/health`: `{"status":"ok","aiEnabled":true}`
- API `/ready`: `{"status":"ready"}`
- Worker unauthenticated request: HTTP `403`.

The API remains public at the Cloud Run edge so mobile Firebase ID tokens reach Express; application authentication/App Check controls remain in the app/API. The worker remains private.

## APK

Fresh customer staging APK, signed with the local debug keystore and verified with APK Signature Scheme v2 and v3:

- SHA-256: `f0f51e806359a4648f0d113a1977f5557072edc7506f8f75cbe893887cb168f5`
- Download: [Download the staging APK](https://private-us-east-1.manuscdn.com/user_upload_by_module/session_file/310519663687914561/DqgaBYnUKrrjIglN.apk?Expires=1798591133&Signature=rDXJzYZm~cElYc8MFEgEoPeFNrqXaxanPlal40UzCMSx-65APzqEKhfn13MBDGjTXpijwGM5UEAvrMN8LItw7LA3CqCogf~l7QfkAku0jkhqbH3sRcTg2LQqrxWrG3-4CEfzoDuk5RjVApWggjRRacA1fl8bv7p5wIZdY1WboMJYcTxL-EZ27jro8EnDV5USznWzt5WzoXfez3s42WHiqE3lci4u5GiaZ7h2N-oGiUdlAzpnCT~iK8Dicm61EPdqIgAOH2xmuR7xI20ACTpwZV859CDtqTVBQ~YBGxBnJY2ScVfzmE-R9t~n7uehpd6UO1jEf53FAnNGxhUR5R~12A__&Key-Pair-Id=K10M74EMLURLMC)

## End-to-end qualification note

Staging health, authenticated credit grant/readback, worker privacy, Android packaging, and automated story-mode/quality/safety contracts are verified. I have not claimed a fresh live Vertex generation for all three modes in this final batch because that requires a live App Check-bearing mobile request and would be a separate credit-consuming integration run; the automated suite covers the request pipeline and all three mode contracts. Production remains untouched.
