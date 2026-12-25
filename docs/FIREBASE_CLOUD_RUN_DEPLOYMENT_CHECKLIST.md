# Cloud Run Deployment — Checklist (operational)

1) Pre-deploy (copy these env vars into Cloud Run secrets)

- `NODE_ENV=production`
- Cloud Run supplies the runtime `PORT`; do not hard-code `PORT=3001`.
- `BASE_URL=https://<cloud-run-service-url>`
- `BASE_URL=https://<cloud-run-service-url>`
- `ALLOWED_ORIGINS=https://<cloud-run-service-url>,https://localhost`
- Vertex AI uses Cloud Run Application Default Credentials; do not configure `GEMINI_API_KEY` in the client or deployment checklist.
- `FIREBASE_PROJECT_ID`
- `Application Default Credentials` (with newlines escaped; see `deploy.env.example`)
- `STRIPE_SECRET` (live)
- `STRIPE_WEBHOOK_SECRET` (from Stripe dashboard)
- `ANDROID_SHA256_FINGERPRINT` (from your release keystore)
- `Application Default Credentials` (optional if using a mounted runtime credentials)

2) Webhook setup

- Set Stripe webhook endpoint to: `https://<BASE_URL>/stripe/webhook`
- In Stripe, add the webhook and copy the signing secret into `STRIPE_WEBHOOK_SECRET` in Cloud Run.

3) Health & readiness

- Ensure Cloud Run `healthCheckPath` is `/health`.
- After deploy, verify:

```bash
curl -sSf https://<cloud-run-service-url>/health | jq .
```

- Expected response (example): `{"status":"ok","aiEnabled":true}` — AI-enabled will be `true` only when the AI key is set and validated by the server.

4) Deploy flow

- Push `main` branch to GitHub.
- Create or update Cloud Run service (connect GitHub repo, branch `main`).
- Fill all env secrets above. Save and deploy.
- Tail logs (`Cloud Run dashboard` or `deploymentctl logs`) and watch for server boot lines: CORS origins, AI configured, and successful health binding.

5) Post-deploy verification

- Check `/health` (see above).
- Test a real user flow: sign in (if auth required) and run a single story generation to ensure AI and Firebase work.
- Verify Stripe webhooks are received (use `stripe events list` or monitor logs).

6) Rollback & safety

- If deploy fails, roll back via Cloud Run dashboard to the previous revision.
- Keep a checklist of env values used; rotate any compromised keys immediately.
