# Saint Angels Stories — owner go-live checklist

Saint Angels Stories is **not cleared for a professional worldwide launch**. The December 2026 audit found software defects and infrastructure gaps beyond the business-registration steps. Source repairs and local tests do not replace the remaining live checks.

Updated: 29 December 2026. This guide supersedes the old Phase 2 checklist. The owner has authorized verified source publication and Android packaging. The newer strict £0 spending lock takes precedence over earlier deployment authorization.

## Rules through 25 January 2027

Keep `GOOGLE_PLAY_BILLING_ENABLED=false`, `GOOGLE_PLAY_RTDN_ENABLED=false`, native billing disabled, and Cloud Run effective minimum instances at zero. Keep Firebase Auth, App Check, private-worker OIDC, Gemini `gemini-3.5-flash`, quality >=8/10 and every independent critic dimension >=7/10. Do not run paid AI, SMS, payment tests, cloud writes, deployments, load tests, queue creation, backup/export/restore or billable monitoring changes during the lock.

The new deployment and operational-script gates require both actual UTC date >=26 January 2027 and explicit budget authorization. A date alone is not approval. GitHub public standard-runner builds and isolated local/demo-emulator tests do not deploy the cloud backend.

**Existing recovery cost exception needs an owner decision:** seven-day Firestore PITR and a daily thirty-day backup schedule were already enabled. Sixteen READY backups were observed. These features have no free usage. No disabling or deletion was performed; deleting recovery data requires a precise impact review and explicit approval. Min-instances zero does not make Firestore recovery, active requests or AI free.

## Correct application and service identities

| Item | Exact value |
| --- | --- |
| Google Cloud project / number | `saint-angels-stories` / `243378344172` |
| Cloud Run region | `europe-west2` |
| Android customer package | `com.saintangelsstories.app` |
| Production API | `saint-angels-stories-api` |
| Production worker | `saint-angels-stories-worker` |
| Production runtime / worker caller service account | `saint-angels-stories-api@saint-angels-stories.iam.gserviceaccount.com` |
| Staging API / worker | `story-api-staging` / `story-worker-staging` |
| Staging worker caller | `story-worker-staging@saint-angels-stories.iam.gserviceaccount.com` |
| Monthly subscription | `monthly_subscription_599`: exactly 30 stories per paid cycle |
| Starter consumable | `starter_3_stories_099`: exactly 3 stories per verified purchase |
| Intended UK prices | £5.99 monthly / £0.99 starter; confirm actual Play base-plan/product prices and regional taxes in Play Console |
| Removed product | Do not configure or grant the obsolete `topup_10_stories_099` |

APIs have public HTTPS edge ingress so Firebase ID tokens reach application middleware. They are not anonymous application APIs: protected routes require Auth and App Check. Workers stay private with designated service-account OIDC invocation. RTDN is `/internal/google-play/rtdn` on the production API URL and validates its configured Pub/Sub OIDC caller/audience inside the handler; it must not become an unauthenticated webhook.

Use the URLs returned by `gcloud run services describe ... --format=value(status.url)`. The audited production worker OIDC audience was `https://saint-angels-stories-worker-flnrvl2tnq-nw.a.run.app`; the staging audience was `https://story-worker-staging-243378344172.europe-west2.run.app`. Caller, task audience and verifier must match the intended environment exactly.

## Business, legal and Google Play steps

- [ ] Supply the registered UK Ltd name, Companies House number and monitored support email. Replace every `INSERT_*` placeholder in Privacy, Terms, account deletion, Settings and the store listing pack. Confirm the legal wording and deletion/retention policies. No invented company identity or compliance certification is permitted.
- [ ] Complete the organization developer-account verification and any requested D-U-N-S verification. Complete the business banking/payments profile and identity checks. Registration and payout approval alone do not establish technical readiness.
- [ ] Create the app with package `com.saintangelsstories.app`. Configure the exact monthly subscription and starter consumable above, including an active subscription base plan, offer eligibility where needed, availability and tax/pricing settings.
- [ ] Enable the Android Publisher API and grant the production runtime service account the minimum app-scoped permissions required for purchase verification and order/subscription management. Confirm access using genuine license-test purchases after the lock.
- [ ] Retain the existing upload key. The genuine prior CI bundle's certificate fingerprint was `99C036A46DBF41F3FE64CEAE1461A046A546E80DDABCCF74ECDDF61E2CE6CD5A`, valid until 27 April 2054. Do not replace it with the expired local dry-run key. Confirm the new release artifact uses this same certificate and that Play Console accepts it.
- [ ] Register Play App Signing SHA-1/SHA-256 fingerprints in Firebase. Configure and exercise Play Integrity. Audit Android package/fingerprint API-key restrictions and browser application restrictions; both current keys have API restrictions, but their application-restriction objects were empty at audit time. Neither current key allowed the Generative Language API.
- [ ] Complete Data Safety, Families, target-age, content-rating and web account-deletion declarations against actual behavior. Use only accurate store graphics; the app has no read-aloud feature.

## Infrastructure and reliability gates

| Required gate | Current finding / acceptance |
| --- | --- |
| Backend deployment | Repaired source is not yet deployed under the £0 lock. Audit observed production API `00046-vbx`, worker `00026-28h`; staging API `00055-rb9`, worker `00050-5gk`. Re-check image SHA and deploy the verified commit after authorization. |
| Production queue | Only `story-generation-staging` existed. All four runtime queue-enable/routing flags were absent. Provision and verify environment-specific production routing, authenticated dispatch and terminal archive/replay; a DLQ name constant is not an implementation. |
| Refund/finalization recovery | Durable credit intents, accepted-result checkpoints and idempotent recovery are repaired locally. Install and exercise an independent recovery executor. Request-based CPU with min0 cannot guarantee unattended timers. |
| Billing provider actions | Grant-before-ack/consume outbox and bounded retry helper are implemented. Install an authenticated, billing-flag-gated retry executor; test crash recovery and pending review. Decide refund/clawback, unknown legacy-unbound token recovery and retention policy. |
| Firestore indexes | Stage and review the environment/status/createdAt recovery indexes and provider-outbox index. Deploy and verify READY status and actual queries. Design/test a sharded sequential-write path before claiming bedtime-burst capacity; do not blindly remove indexes used by recovery. |
| Capacity | Four million monthly subscribers at thirty stories require 120M stories/month, averaging 46.2963 stories/sec. A one-hour full daily-demand scenario is 1,111.1111/sec. The observed staging queue's 25 dispatches/sec is below even average demand. Max3 instances per service and HTTP concurrency80 are not measured story throughput. |
| Vertex capacity | Gemini 3.5 Flash uses organization Standard PayGo adjusted-token tiers. No assured project tier/TPM was established. Do not submit an invented fixed RPM quota request. Obtain the actual tier, token measurements and an approved capacity plan. |
| Monitoring | Revised eight-policy dry-run manifests and structured redacted event contracts are staged, not applied. Install the queue snapshot producer/oldest-task contract and verify worker, refund and billing signals. Deliver real incident notifications; do not add automatic subscriber shutoffs. |
| Backup and restore | Resolve the existing billable recovery decision. Record recovery-point/recovery-time objectives and run an approved restore/integrity drill. READY metadata is not a restored-data proof. |
| Firebase enforcement | Application middleware is enabled, but Firebase-service Auth/Firestore App Check enforcement was unconfigured/OFF and native recognition minimum was NO_INTEGRITY. Assess compatibility, enforce the approved settings, then test valid and invalid real devices. |

## Required live and native evidence before launch

- [ ] Run all five story modes and all twelve locales through actual authenticated API -> Cloud Tasks -> private worker -> Gemini 3.5 -> quality/critic -> durable Firestore -> reader. Verify real prose and token costs, not synthetic fixtures.
- [ ] Run real Everlasting Night1 -> Night30+ with exact dream identity, authorized companions, permanent Core Canon, recent digests, anti-repeat history and complete non-truncated prose. Local 36-night state tests do not replace this requirement.
- [ ] Verify actual SMS/+44 OTP, login/session/logout, Play Integrity/App Check token exchange, and account deletion including nested child/thread/entitlement data and in-flight resurrection protection.
- [ ] Verify genuine Play license-test purchase, renewal, canceled-but-unexpired access, grace, expiry, revoke, pending, duplicate direct/RTDN races, offline verified-token retry, restore and provider-outbox recovery. New claims require `GOOGLE_PLAY_ACCOUNT_BINDING_REQUIRED=true`; bind SHA-256 of the exact authenticated UID, never an email or client-chosen account.
- [ ] Check the delivered APK's native cold start, splash/icon, local WebView, loaded fonts, signed-out Auth boot and process-restart persistence. Preserve all per-round evidence. Offline device tests do not exercise provider attestation or live payments.
- [ ] Execute measured regional/cold-start/p50/p95/load tests within an approved budget. Include Firestore contention, retry exhaustion, zero lost credits, queue lag and recovery at scale zero.
- [ ] Complete blocked conditional overlays, whole-app accessibility/focus/overlap, installed-service-worker cold start, real Android fonts/OEM masks and native share/notification behavior.
- [ ] Triple-run final unit/integration/localization/assets and live staging/production smoke checks against the exact release source. Keep every failed or blocked required check open.

## One-command post-25-January deployment entry point

Only after the date gate, explicit cloud budget approval, repository/environment variable `ALLOW_BILLABLE_CLOUD_OPERATIONS=true`, required credentials and prerequisite reviews:

```bash
gh workflow run cloud-run-deploy.yml --repo aiappman-dene/saint-angels-stories --ref main -f verify_only=false
```

This starts the existing **production deployment workflow**, not a worldwide go-live procedure. It keeps billing and RTDN false and min0; it does not provision all missing queues, install recovery executors, approve capacity, insert legal facts, enable Play products or execute the full checklist. Stage and verify the same commit in staging first using the reviewed staging deployment procedure. Do not use `verify_only=true` during the lock to bypass the spend gate: live wakeups can trigger writes.

After every prerequisite and live test passes, perform a separately reviewed billing cutover covering server, native and frontend flags, RTDN topic/push OIDC, account binding, safe recovery and final signed release. There is no honest one-command claim of four-million-subscriber readiness while these gates remain open.
