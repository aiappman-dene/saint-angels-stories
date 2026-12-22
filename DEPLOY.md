# Saint Angels Stories: Cloud Run backend and Android release

This repository ships a native Android application built with Capacitor and an Express API deployed to Google Cloud Run. Firebase Auth and Firestore remain backend services. Do not create, commit, mount, or configure a service-account JSON key. Cloud Run uses Application Default Credentials from its attached runtime service account.

## Cloud Run runtime variables

Set these on the Cloud Run service, using Secret Manager for secret values:

```text
NODE_ENV=production
APP_ENV=production
PORT=8080
FIREBASE_PROJECT_ID=<your-real-firebase-project-id>
GCP_PROJECT_ID=<your-real-gcp-project-id>
GOOGLE_CLOUD_PROJECT=<your-real-gcp-project-id>
GOOGLE_CLOUD_LOCATION=global
GEMINI_MODEL=gemini-2.5-flash
BASE_URL=https://<cloud-run-service-url-from-deploy>
ALLOWED_ORIGINS=https://localhost,capacitor://localhost
ADMIN_ORIGINS=https://<cloud-run-service-url>
REQUIRE_AUTH_FOR_AI_ROUTES=true
REQUIRE_APP_CHECK=true
ADMIN_EMAILS=<comma-separated Firebase admin email addresses>
ADMIN_UIDS=<optional comma-separated Firebase admin UIDs>
ADMIN_DIAGNOSTICS_ENABLED=false
GOOGLE_PLAY_PACKAGE_NAME=com.saintangelsstories.app
GOOGLE_PLAY_BILLING_ENABLED=false
STORY_QUEUE_ENABLED=false
OTA_ENABLED=true|false
```

Vertex AI uses Cloud Run Application Default Credentials and the attached runtime service account with `roles/aiplatform.user`; no Gemini consumer API key is accepted by the server. `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` remain Secret Manager values. Stripe Checkout is retained only as a server-side legacy compatibility route; the Android client never redirects to it. Android purchases use the `/api/google-play/verify` contract and must remain fail-closed until Google Play Developer API verification is configured with Cloud Run ADC.

The unapplied staging contracts are documented in `infra/staging-cloud-tasks.json` and `infra/staging-resilience.json`. Production uses `story-generation-production` and `story-generation-production-dlq`; a production configuration containing staging names fails closed.

The canonical subscription price is **£5.99 per month** (`599` minor GBP units). If Stripe is enabled, set `STRIPE_PRICE_SUBSCRIPTION` to a Stripe Price object whose amount is 599 GBP and whose recurring interval is monthly. The server checks those values before creating subscription checkout and returns an error instead of charging a mismatched Price object. One-off and pack Price IDs remain separate products. Google Play must have a matching monthly subscription product configured in Play Console before `GOOGLE_PLAY_BILLING_ENABLED` is changed from `false`; this repository does not invent or enable that external product ID.

Firebase App Check remains required on `/generate`, `/polish`, and `/api/guest/generate-oneoff`. Native requests must supply a valid App Check token from the Android-compatible App Check configuration.

## Exact Cloud Run API deployment command

From the repository root, with the operator already authenticated to Google Cloud and the project selected:

```bash
gcloud config set project "$GCP_PROJECT_ID"
gcloud services enable run.googleapis.com artifactregistry.googleapis.com
gcloud builds submit --tag europe-west2-docker.pkg.dev/$GCP_PROJECT_ID/saint-angels-stories/saint-angels-stories-api
gcloud run deploy saint-angels-stories-api \
  --image europe-west2-docker.pkg.dev/$GCP_PROJECT_ID/saint-angels-stories/saint-angels-stories-api \
  --region europe-west2 \
  --platform managed \
  --allow-unauthenticated \
  --no-invoker-iam-check \
  --set-env-vars NODE_ENV=production,PORT=8080,FIREBASE_PROJECT_ID=$FIREBASE_PROJECT_ID,GCP_PROJECT_ID=$GCP_PROJECT_ID,GOOGLE_CLOUD_PROJECT=$GCP_PROJECT_ID,GOOGLE_CLOUD_LOCATION=global,GEMINI_MODEL=gemini-2.5-flash,BASE_URL=https://<cloud-run-service-url-from-deploy>,ALLOWED_ORIGINS=https://localhost\,capacitor://localhost,REQUIRE_AUTH_FOR_AI_ROUTES=true,REQUIRE_APP_CHECK=true,GOOGLE_PLAY_PACKAGE_NAME=com.saintangelsstories.app,GOOGLE_PLAY_BILLING_ENABLED=false \
  --set-secrets STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest
```

The API service intentionally uses `--allow-unauthenticated`: Android sends a
Firebase ID token in the HTTP `Authorization` header, so Cloud Run IAM must not
consume that header at the edge. Express still requires Firebase Auth for
protected routes and Firebase App Check for story-generation routes. Keep the
worker service private and grant `roles/run.invoker` only to its Cloud Tasks or
other dedicated OIDC service account; never add `allUsers` to the worker.

For Google Play RTDN, set `GOOGLE_PLAY_RTDN_ENABLED=true`,
`GOOGLE_PLAY_RTDN_AUDIENCE` to the API HTTPS URL, and
`GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT` to the Pub/Sub push service account. The
`/internal/google-play/rtdn` handler verifies that OIDC token and rejects
missing, invalid, or unexpected callers with `401`.

Replace `<cloud-run-service-url-from-deploy>` with the HTTPS URL returned by `gcloud run deploy`. Use that same URL as `VITE_API_BASE_URL` when building Android.

## Private admin console

The same Cloud Run service serves the private operations console at `/admin`. It uses the existing Firebase Authentication project, but access is denied unless the verified Firebase ID token has the `admin` custom claim or its email/UID is listed in `ADMIN_EMAILS` or `ADMIN_UIDS`. Keep `ADMIN_DIAGNOSTICS_ENABLED=false` until the diagnostic event flow has been reviewed; the console remains available for health, user-count, and job summaries without it.

## Android development and debug APK

Install dependencies, configure the runtime API URL, sync Capacitor, and build the debug APK:

```bash
npm ci
export VITE_API_BASE_URL="https://<cloud-run-service-url-from-deploy>"
npm run android:apk
```

The APK is written to:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

## Signed Google Play AAB

Create `android/keystore.properties` locally from `android/keystore.properties.example`. Keep the keystore and properties file out of source control. Then run:

```bash
export VITE_API_BASE_URL="https://<cloud-run-service-url-from-deploy>"
export APP_ENV=production
export OTA_ENABLED=false # or true with an HTTPS OTA_MANIFEST_URL
npm run android:aab
```

The signed bundle is written to:

```text
android/app/build/outputs/bundle/customerRelease/app-customer-release.aab
```

Upload that AAB to Google Play Console. Configure the Play Billing product IDs to match the product IDs sent to `/api/google-play/verify`, and only set `GOOGLE_PLAY_BILLING_ENABLED=true` after server-side purchase-token verification through the Google Play Developer API has been implemented and tested.

## Required release configuration

Do not replace the Firebase/GCP placeholders with guessed values. Set `FIREBASE_PROJECT_ID` and `GCP_PROJECT_ID` to the verified project ID, provide the six Firebase web-runtime values required by `scripts/configure-android.mjs`, and replace the Cloud Run URL only after deployment returns the real `europe-west2` HTTPS service URL. Configure and monitor `SUPPORT_EMAIL` and `PRIVACY_EMAIL` before Play submission.

The Android configuration command requires all of these values. It also requires `APP_ENV` and an explicit OTA policy.

```bash
export VITE_API_BASE_URL="https://<cloud-run-service-url-from-deploy>"
export APP_ENV=production
export OTA_ENABLED=false
export FIREBASE_API_KEY="<firebase-web-api-key>"
export FIREBASE_AUTH_DOMAIN="<firebase-project>.firebaseapp.com"
export FIREBASE_PROJECT_ID="<verified-firebase-project-id>"
export FIREBASE_STORAGE_BUCKET="<firebase-storage-bucket>"
export FIREBASE_MESSAGING_SENDER_ID="<firebase-sender-id>"
export FIREBASE_APP_ID="<firebase-web-app-id>"
npm run android:configure
```
