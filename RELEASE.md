# RELEASE — Saint Angels Stories Cutover & Launch Runbook

Scope: concise, sequential operational checklist to launch Saint Angels Stories without code changes. Follow steps in order.

1) Preflight — required before any build
- Confirm `.env` local secrets are NOT committed and `deploy.env.example` is copied to your host secrets store.
- Confirm `android/.gitignore` excludes keystore and `google-services.json`.
- Confirm the customer package ID is `com.saintangelsstories.app`; the admin flavor is `com.saintangelsstories.app.admin`.

2) Android signing (create & secure keystore)
- Generate release keystore (example):

```bash
keytool -genkeypair -v \
  -keystore saint-angels-stories-release.jks \
  -alias saint-angels-stories \
  -keyalg RSA -keysize 2048 -validity 10000
```

- Move the JKS to a secure vault (e.g., `~/secrets/saint-angels-stories/`), never commit.
- Create `android/keystore.properties` with `storeFile`, `storePassword`, `keyAlias`, `keyPassword`.
- Backup the JKS and `keystore.properties` in an encrypted backup (1Password/Bitwarden/secure S3 with KMS).

3) Compute SHA256 fingerprint (for Firebase & assetlinks)
- Use provided helpers or keytool directly:

```bash
./scripts/compute_sha256.sh path/to/saint-angels-stories-release.jks saint-angels-stories
# or on Windows PowerShell
./scripts/compute_sha256.ps1 -KeystorePath path\to\saint-angels-stories-release.jks -Alias saint-angels-stories
```

- Place the resulting colon-separated SHA256 string into your deploy secrets as `ANDROID_SHA256_FINGERPRINT`.

4) Firebase Android setup
- In Firebase Console, add an Android app with package `com.saintangelsstories.app`.
- Upload `google-services.json` to `android/app/google-services.json` (do not commit).
- Register the SHA-256 fingerprint in Firebase project settings for that Android app.

5) Cloud Run deployment — secrets & env vars
- Required secrets (copy into Cloud Run / host):

```
NODE_ENV=production
APP_ENV=production
PORT=8080
BASE_URL=https://<cloud-run-service-url>
ALLOWED_ORIGINS=https://<cloud-run-service-url>,https://localhost
FIREBASE_PROJECT_ID
GCP_PROJECT_ID
Application Default Credentials
STRIPE_SECRET_KEY
STRIPE_WEBHOOK_SECRET
GOOGLE_PLAY_PACKAGE_NAME=com.saintangelsstories.app
OTA_ENABLED=true|false
ANDROID_SHA256_FINGERPRINT
```

- Set Cloud Run `build` to `npm install --omit=dev` and `start` to `node server.js` (already in `firebase.json`).
- Set the Cloud Run health check to `/health`.

6) Stripe webhook setup
- Add webhook in Stripe: `https://<cloud-run-service-url>/api/webhook` and copy the signing secret to `STRIPE_WEBHOOK_SECRET`.

7) Deploy flow
- Push `main` to GitHub, trigger Cloud Run deploy.
- Monitor logs from Cloud Run for startup lines: CORS origins, AI configured, Firebase credentials present.

8) Post-deploy verification
- Check health endpoint:

```bash
curl -sS https://<cloud-run-service-url>/health | jq .
```

- Expected: `{"status":"ok", ...}` and `aiEnabled` `true` if AI key present.
- Run a smoke test: generate one story end-to-end from an internal test account.
- Confirm Stripe webhook events are received (check logs for `/api/webhook` handling).

9) Crashlytics validation (privacy-safe)
- Ensure `android/app/google-services.json` is present during release build.
- Build the customer-only signed release artifacts: `./gradlew :app:bundleCustomerRelease :app:assembleCustomerRelease`.
- Install to internal test device / internal test track.
- Trigger synthetic native crash (see `docs/CRASHLYTICS_VALIDATION.md`) on a test device.
- Verify crash appears in Firebase Console → Crashlytics within a few minutes.

10) Play Console prep & internal testing
- Create Play Console listing (title, description, assets). Use `scripts/generate-icons.html` for Play assets.
- Complete Data Safety & Content rating forms.
- Upload AAB to internal testing track; invite testers.
- Run internal test checklist: install, sign in, generate story, make purchase flow (if applicable), verify logs and crash reports.

11) Release verification & cutover checks
- Confirm production logs show healthy requests and AI responses.
- Confirm no PII sent to Crashlytics (check sampling logs & error-boundary behaviour).
- Verify analytics, retention events, and billing flows (Stripe) for a sample action.

12) Rollout & monitoring
- Promote from internal to open testing / staged rollout.
- Monitor Crashlytics, logs, and Stripe for 24–72 hours.
- Keep rollback plan ready (Cloud Run rollback or Play Console deactivation).

Appendix — quick command references
- Build release (Android): `./gradlew :app:bundleCustomerRelease :app:assembleCustomerRelease`
- Compute SHA256: `./scripts/compute_sha256.sh path/to/jks alias`
- Health check: `curl -sS https://<cloud-run-service-url>/health`

Keep this runbook as the canonical cutover checklist. Avoid making app code changes during the cutover; perform configuration and secret updates only.
