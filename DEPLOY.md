# Saint Angels Stories: Cloud Run backend and Android release

This repository ships a native Android application built with Capacitor and an Express API deployed to Google Cloud Run. Firebase Auth and Firestore remain backend services. Do not create, commit, mount, or configure a service-account JSON key. Cloud Run uses Application Default Credentials from its attached runtime service account.

## Cloud Run runtime variables

Set these on the Cloud Run service, using Secret Manager for secret values:

```text
NODE_ENV=production
PORT=8080
FIREBASE_PROJECT_ID=bedtalez
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-2.5-flash
BASE_URL=https://<cloud-run-service-url>
ALLOWED_ORIGINS=https://localhost,capacitor://localhost
REQUIRE_AUTH_FOR_AI_ROUTES=true
GOOGLE_PLAY_PACKAGE_NAME=com.bedtalez.app
GOOGLE_PLAY_BILLING_ENABLED=false
```

`GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, and `STRIPE_WEBHOOK_SECRET` are accepted as Secret Manager values. Stripe Checkout is retained only as a server-side legacy compatibility route; the Android client never redirects to it. Android purchases use the `/api/google-play/verify` contract and must remain fail-closed until Google Play Developer API verification is configured with Cloud Run ADC.

Firebase App Check remains required on `/generate`, `/polish`, and `/api/guest/generate-oneoff`. Native requests must supply a valid App Check token from the Android-compatible App Check configuration.

## Exact Cloud Run API deployment command

From the repository root, with the operator already authenticated to Google Cloud and the project selected:

```bash
gcloud config set project bedtalez
gcloud services enable run.googleapis.com artifactregistry.googleapis.com
gcloud builds submit --tag europe-west1-docker.pkg.dev/bedtalez/bedtalez/bedtalez-api
gcloud run deploy bedtalez-api \
  --image europe-west1-docker.pkg.dev/bedtalez/bedtalez/bedtalez-api \
  --region europe-west1 \
  --platform managed \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production,PORT=8080,FIREBASE_PROJECT_ID=bedtalez,GEMINI_MODEL=gemini-2.5-flash,BASE_URL=https://<cloud-run-service-url>,ALLOWED_ORIGINS=https://localhost\,capacitor://localhost,REQUIRE_AUTH_FOR_AI_ROUTES=true,GOOGLE_PLAY_PACKAGE_NAME=com.bedtalez.app,GOOGLE_PLAY_BILLING_ENABLED=false \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest,STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest
```

Replace `<cloud-run-service-url>` with the HTTPS URL returned by `gcloud run deploy`. Use that same URL as `VITE_API_BASE_URL` when building Android.

## Android development and debug APK

Install dependencies, configure the runtime API URL, sync Capacitor, and build the debug APK:

```bash
npm ci
export VITE_API_BASE_URL="https://<cloud-run-service-url>"
npm run android:apk
```

The APK is written to:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

## Signed Google Play AAB

Create `android/keystore.properties` locally from `android/keystore.properties.example`. Keep the keystore and properties file out of source control. Then run:

```bash
export VITE_API_BASE_URL="https://<cloud-run-service-url>"
npm run android:aab
```

The signed bundle is written to:

```text
android/app/build/outputs/bundle/release/app-release.aab
```

Upload that AAB to Google Play Console. Configure the Play Billing product IDs to match the product IDs sent to `/api/google-play/verify`, and only set `GOOGLE_PLAY_BILLING_ENABLED=true` after server-side purchase-token verification through the Google Play Developer API has been implemented and tested.
