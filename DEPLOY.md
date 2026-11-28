# Saint Angels Stories deployment: Firebase Hosting + Cloud Run

This repository is configured for a static Firebase Hosting frontend and an Express API on Cloud Run. The Cloud Run service uses Application Default Credentials from its attached runtime service account; do not create, commit, mount, or configure a service-account JSON key.

## Required runtime variables

Set these in Cloud Run (use Secret Manager for secret values):

```text
NODE_ENV=production
PORT=8080
FIREBASE_PROJECT_ID=bedtalez
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-2.5-flash
STRIPE_SECRET_KEY=...
STRIPE_WEBHOOK_SECRET=...
BASE_URL=https://bedtalez.web.app
ALLOWED_ORIGINS=https://bedtalez.web.app,https://bedtalez.firebaseapp.com
REQUIRE_AUTH_FOR_AI_ROUTES=true
```

The server accepts `STRIPE_SECRET_KEY` as the canonical payment secret. Price IDs remain optional configuration for the products enabled in Stripe. Firebase App Check is always required on `/generate`, `/polish`, and `/api/guest/generate-oneoff`.

## Exact deployment commands

From the repository root, with the Firebase project selected and `gcloud` authenticated by the operator:

```bash
gcloud config set project bedtalez
gcloud services enable run.googleapis.com artifactregistry.googleapis.com
gcloud builds submit --tag europe-west1-docker.pkg.dev/bedtalez/bedtalez/bedtalez-api
gcloud run deploy bedtalez-api \
  --image europe-west1-docker.pkg.dev/bedtalez/bedtalez/bedtalez-api \
  --region europe-west1 \
  --platform managed \
  --allow-unauthenticated \
  --set-env-vars NODE_ENV=production,PORT=8080,FIREBASE_PROJECT_ID=bedtalez,GEMINI_MODEL=gemini-2.5-flash,BASE_URL=https://bedtalez.web.app,ALLOWED_ORIGINS=https://bedtalez.web.app\,https://bedtalez.firebaseapp.com,REQUIRE_AUTH_FOR_AI_ROUTES=true \
  --set-secrets GEMINI_API_KEY=GEMINI_API_KEY:latest,STRIPE_SECRET_KEY=STRIPE_SECRET_KEY:latest,STRIPE_WEBHOOK_SECRET=STRIPE_WEBHOOK_SECRET:latest
firebase use bedtalez
firebase deploy --only hosting,firestore:rules
```

Before the first deploy, create the Artifact Registry repository and Secret Manager secrets, and grant the Cloud Run runtime service account Secret Manager Secret Accessor plus Firebase/Firestore access. Register `bedtalez.web.app` with Firebase Auth and reCAPTCHA Enterprise, then update the Stripe webhook endpoint to `https://bedtalez.web.app/api/webhook`.
