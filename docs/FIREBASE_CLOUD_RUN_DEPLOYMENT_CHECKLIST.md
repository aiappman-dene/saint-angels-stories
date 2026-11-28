# Firebase Hosting/Cloud Run Deployment — Checklist (operational)

1) Pre-deploy (copy these env vars into Firebase Hosting/Cloud Run secrets)

- `NODE_ENV=production`
- `PORT=3001`
- `BASE_URL=https://bedtalez.web.app`
- `BASE_URL=https://bedtalez.web.app`
- `ALLOWED_ORIGINS=https://bedtalez.web.app,https://www.bedtalez.com`
- `Google Gemini_API_KEY` or `Gemini_API_KEY` (your AI provider key)
- `FIREBASE_PROJECT_ID`
- `FIREBASE_PROJECT_ID`
- `Application Default Credentials` (with newlines escaped; see `deploy.env.example`)
- `STRIPE_SECRET` (live)
- `STRIPE_WEBHOOK_SECRET` (from Stripe dashboard)
- `ANDROID_SHA256_FINGERPRINT` (from your release keystore)
- `Application Default Credentials` (optional if using a mounted runtime credentials)

2) Webhook setup

- Set Stripe webhook endpoint to: `https://<BASE_URL>/stripe/webhook`
- In Stripe, add the webhook and copy the signing secret into `STRIPE_WEBHOOK_SECRET` in Firebase Hosting/Cloud Run.

3) Health & readiness

- Ensure Firebase Hosting/Cloud Run `healthCheckPath` is `/health`.
- After deploy, verify:

```bash
curl -sSf https://bedtalez.web.app/health | jq .
```

- Expected response (example): `{"status":"ok","aiEnabled":true}` — AI-enabled will be `true` only when the AI key is set and validated by the server.

4) Deploy flow

- Push `main` branch to GitHub.
- Create or update Firebase Hosting/Cloud Run service (connect GitHub repo, branch `main`).
- Fill all env secrets above. Save and deploy.
- Tail logs (`Firebase Hosting/Cloud Run dashboard` or `deploymentctl logs`) and watch for server boot lines: CORS origins, AI configured, and successful health binding.

5) Post-deploy verification

- Check `/health` (see above).
- Test a real user flow: sign in (if auth required) and run a single story generation to ensure AI and Firebase work.
- Verify Stripe webhooks are received (use `stripe events list` or monitor logs).

6) Rollback & safety

- If deploy fails, roll back via Firebase Hosting/Cloud Run dashboard to the previous revision.
- Keep a checklist of env values used; rotate any compromised keys immediately.
