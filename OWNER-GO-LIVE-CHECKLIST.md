# Saint Angels Stories — Owner Go-Live Checklist

**Phase 2 status:** staging implementation and controlled verification complete. **Production status:** intentionally untouched and not approved for launch.

## Staging evidence

- Project: `saint-angels-stories`
- Region: `europe-west2`
- API service: `story-api-staging`
- API endpoint: `https://story-api-staging-flnrvl2tnq-nw.a.run.app`
- Worker service: `story-worker-staging`
- Worker endpoint: `https://story-worker-staging-flnrvl2tnq-nw.a.run.app`
- Exact staging RTDN endpoint: `https://story-api-staging-flnrvl2tnq-nw.a.run.app/internal/google-play/rtdn`
- Cloud Tasks queue: `projects/saint-angels-stories/locations/europe-west2/queues/story-generation-staging`
- Queue limits: 25 dispatches/sec, 100 concurrent dispatches, 5 attempts, 1,800-second retry duration, 300-second max backoff.
- Services are private, use staging service accounts, min instances 0, and concurrency 80.
- Daily Firestore backup applied to the default database with 30-day retention: `projects/saint-angels-stories/databases/(default)/backupSchedules/48eae28b-b51e-4ef9-9394-62ffbc6d2bd6`.
- Automated checks: full test suite passed; 85 locale checks passed across 12 locales; JavaScript syntax and diff checks passed; E2E billing/ledger simulation passed; 250 mocked-Vertex requests at 50 requests/sec passed.

## Production identity and Play Console setup

- Production API service account: `story-api@saint-angels-stories.iam.gserviceaccount.com`
- Required Google Play Console permissions for the owner/operator:
  - **View financial data**
  - **Manage orders and subscriptions**
- Android package: `com.saintangelsstories.app`
- Subscription SKU: `monthly_subscription_599` — £5.99/$5.99 monthly subscription, grants exactly 30 monthly text stories.
- 99p 3-story starter SKU: `starter_3_stories_099` — £0.99/$0.99 legacy Play Console product ID; staging entitlement grants exactly 3 starter stories (`3 → 2 → 1 → 0`). Review/rename the Play Console product ID before live billing so the ID matches the customer-facing 3-story offer.

## Everlasting Story and OTA gates

- [ ] Confirm every child has an owner-scoped `users/{uid}/children/{childId}/everlastingThread/current` document and that the parent can pause, resume, reset, or delete it.
- [ ] Confirm each chapter records its setting, recurring characters, discoveries, gentle doorway curiosity, emotional tone, child preferences, quality score, and bounded chapter history.
- [ ] Confirm staging OTA uses `OTA_CHANNEL=staging`, an HTTPS `OTA_MANIFEST_URL`, SHA-256 validation, and `com.saintangelsstories.app`; never point a staging APK at the production channel.
- [ ] Upload the generated OTA ZIP with immutable caching, then upload `updates/manifest.json` with no-cache headers. The updater downloads silently and activates only on the next launch.
- [ ] Before production, set the release workflow channel to `production`, verify the Cloud Storage/CDN bucket IAM, test rollback/previous-bundle cleanup, and complete a staged percentage rollout.

## Billing and RTDN launch gates

- [ ] Create/verify the production Play subscription and top-up SKUs in the correct Play application.
- [ ] Grant the production service account only the required Play Developer API access.
- [ ] Configure the Google Play Developer API verifier using Cloud Run ADC; never trust client purchase state.
- [ ] Implement server-side subscription verification for activation, renewal, grace period, cancellation, expiration, and revocation.
- [ ] Implement server-side top-up token verification plus acknowledgement/consumption and purchase-token deduplication.
- [ ] Configure the RTDN Pub/Sub topic and authenticated push subscription.
- [ ] **Production RTDN endpoint:** not created or enabled in Phase 2. It must be a private authenticated Cloud Run route, for example `https://<production-story-api-url>/internal/google-play/rtdn`, after the production service URL is approved.
- [ ] Configure a production Pub/Sub dead-letter topic and replay procedure.
- [ ] Set `GOOGLE_PLAY_BILLING_ENABLED=true` only after all preceding checks pass. It is currently `false` on staging.
- [ ] Set `GOOGLE_PLAY_RTDN_ENABLED=true` only after authenticated Pub/Sub push-token verification is deployed. It is currently `false` on staging.

## Production infrastructure gates

- [ ] Review and apply production Cloud Run configuration separately from staging.
- [ ] Confirm production API and worker identities, IAM, Cloud Tasks queue, DLQ, OIDC invocation, and service-account impersonation bindings.
- [ ] Confirm Vertex regional failover policy for `europe-west1` and `us-central1` and obtain the required quota increases.
- [ ] Configure production daily Firestore backups and test a restore.
- [ ] Configure monitoring and budget notifications to owners. Alerts must notify owners only and must not automatically shut down Cloud Run, Vertex AI, billing, or paying-user access.
- [ ] Perform a small authenticated production smoke test only after billing and rollback plans are approved.
- [ ] Keep production data migration, Play Console changes, production IAM escalation, and production deployment as an explicit owner-approved change window.

## Stop condition

Do not commit or push the current Phase 2 working tree, deploy a live production service, enable live Play Billing, attach production RTDN, or run a high-volume production Vertex test until every production checkbox above is complete and explicitly approved by the owner.
