# Saint Angels Stories — final launch sign-off

**Date:** 25 December 2026  
**Branch:** `main`  
**Commit:** `e61d368` — `chore: complete final production launch preparation`

## Release decision

The committed production backend is deployed and passes the available live health and security-boundary checks. The release is not fully ready for public Google Play launch because live Play Billing/RTDN credentials and products are not enabled, the supplied legal values are still placeholders, and this ARM64 sandbox cannot produce the signed Android App Bundle because its available AAPT2 binaries are x86-64.

## Completed and verified

### Dependency remediation

`npm audit` reports:

- Critical: 0
- High: 0
- Moderate: 0
- Low: 0
- Total: 0

The fixed dependency set includes Firebase `13.5.1`, Firebase Admin `14.7.0`, and patched transitive versions for `glob`, `minimatch`, `qs`, and `tar`. Cloud Build completed `npm ci --omit=dev` with 0 vulnerabilities. Firebase 13 reports an engine warning because the project build images currently use Node 22 while Firebase 13 declares Node `>=24.12`; the image still built and started successfully, but the runtime should move to Node 24 before the next maintenance release.

### Application verification

The regression suite completed 71 tests with 0 failures. The localization suite completed 96 checks with 0 failures across 12 locales and 902 union keys. Android asset parity passed for 67 public files after `npx cap sync android`. `git diff --check` passed before commit.

### Legal and store assets

The following files now contain the exact supplied placeholders:

- `public/privacy.html`
- `public/terms.html`
- `public/delete-account.html`
- `public/trust.html`
- Embedded privacy and terms views in `public/index.html`
- `STORE-LISTING-PACK.md`

The values are still literal placeholders: `[INSERT_UK_LTD_NAME]`, `[INSERT_COMPANY_NUMBER]`, and `[INSERT_SUPPORT_EMAIL]`. They must be replaced after the UK company registration details and monitored support mailbox exist. The public production legal routes returned HTTP 200 after deployment.

### Cloud Build and Cloud Run

Cloud Build succeeded for image tag `e61d368`.

**Image digest:** `sha256:c77799c24f39056c0cabd4cc67848bc72fa01491b21422cd00f2ee14fe169a5c`

**Production API:** `https://saint-angels-stories-api-flnrvl2tnq-nw.a.run.app`  
**Revision:** `saint-angels-stories-api-00025-bwj`  
**Traffic:** 100%  
**Minimum instances:** 0

**Production worker:** `https://saint-angels-stories-worker-flnrvl2tnq-nw.a.run.app`  
**Revision:** `saint-angels-stories-worker-00004-gqs`  
**Traffic:** 100%  
**Minimum instances:** 0  
**Ingress:** private; unauthenticated request returned HTTP 403

The API is public at the Cloud Run edge so mobile Firebase ID tokens can reach Express middleware. Application-level controls remain enabled:

- `REQUIRE_AUTH_FOR_AI_ROUTES=true`
- `REQUIRE_APP_CHECK=true`
- Unauthenticated `/generate` returned HTTP 401 with an App Check failure response
- API `/health` returned HTTP 200
- API `/ready` returned HTTP 200
- Worker unauthenticated `/health` returned HTTP 403

### Android signing configuration

`android/keystore.properties` is present and its referenced `release.jks` exists. Release configuration remains fail-closed and requires a numeric `ANDROID_VERSION_CODE`, customer flavor `bundleCustomerRelease`, minification, resource shrinking, and signing configuration.

The signed AAB build reached Java compilation successfully. It stopped during Android resource packaging because the sandbox runs on ARM64 while the available AAPT2 binary is x86-64 and requires `libdl.so.2`. No signed `.aab` was produced, so no AAB download link or checksum is reported.

## Blockers requiring owner action

### Google Play Billing and RTDN

Production remains deliberately configured with:

- `GOOGLE_PLAY_BILLING_ENABLED=false`
- `GOOGLE_PLAY_RTDN_ENABLED=false`

Live enablement was not claimed because the session does not contain verified active Play Console products, Play Developer API credentials, RTDN Pub/Sub configuration, or final legal company details. Before enabling, the owner must confirm `monthly_subscription_599` (£5.99/month, 30 stories) and `starter_3_stories_099` (£0.99 one-time, 3 starter stories), grant the production service account the required Play Developer API access, configure RTDN, and register the final Play App Signing fingerprints with Firebase App Check Play Integrity.

### Legal identity

Replace all three literal placeholders with the registered UK Ltd name, Companies House number, and monitored support email. Do not submit the current placeholder text to Google Play.

### Signed Android App Bundle

Run the release build on an x86-64 Android build machine or a machine with a native ARM64-compatible Android SDK/AAPT2 toolchain. Use the production API URL, the verified Firebase configuration, `APP_ENV=production`, `OTA_ENABLED=false` unless a signed HTTPS OTA manifest is ready, and a new monotonically increasing `ANDROID_VERSION_CODE`. Verify the resulting AAB signature and calculate its SHA-256 before Play upload.

## Final status

Backend production deployment: **verified**.  
Dependency audit: **0 vulnerabilities**.  
Automated application and localization tests: **passed**.  
Production billing and RTDN: **not enabled**.  
Final legal identity: **pending owner details**.  
Signed production AAB: **not produced in this ARM64 sandbox**.  
Public Google Play launch: **blocked by the three owner/build prerequisites above**.
