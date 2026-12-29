# Guarded staging and production infrastructure

These files stage future cloud work. No cloud resources have been created, authenticated to, deployed or verified by this change. All operational entrypoints default to local planning. Apply checks the actual clock and refuses cloud work before **26 January 2027 UTC**, even if environment variables claim a future date. Exact `ALLOW_BILLABLE_CLOUD_OPERATIONS=true` and owner approvals are also required.

## Local review

```bash
bash scripts/deploy-shelf-ready.sh --output /tmp/shelf-plan
node --test scripts/tests/shelf-proof-runner.test.mjs
node --test scripts/tests/shelf-infrastructure.test.mjs
SHELF_READY_CONFIG=infra/shelf/environments.json \
  MONITORING_OUTPUT_DIR=/tmp/shelf-monitoring \
  bash scripts/stage-production-monitoring.sh
```

The proof-runner suite uses temporary files, fake HTTP responses and injected authorization; it never contacts cloud services. The infrastructure suite includes a temporary-repository Git commit in its `strict source preflight` test. Where all Git commits are prohibited, run it with `node --test --test-skip-pattern='^strict source preflight' scripts/tests/shelf-infrastructure.test.mjs` and report that exclusion.

`environments.json` is an intentionally incomplete owner-input template. Copy it outside the checkout and supply exact Cloud Run origins, separate environment-specific Scheduler and operator replay accounts, notification email channel, registered Firebase Android app, Play app-signing certificate fingerprints, native/browser key resource IDs, referrers and approval records. The template does not contain guessed owner fingerprints or quota allocations. Its small deployment bounds are review limits, not proven capacity. Total concurrency across the configured queue pool cannot exceed configured worker generation slots.

Each environment accepts `queueShardCount` from1 through64, default1, passed to the application as `STORY_QUEUE_SHARD_COUNT`. Queue bounds are per queue: positive dispatch rate at most500/s and concurrency at most5000. `queueBounds.maxConcurrentDispatches * queueShardCount` must not exceed `workerBounds.maxInstances * workerBounds.concurrency`. Service `maxInstances` accepts1..10000 as an administrative validation ceiling, with minimums still0. These ceilings grant neither cloud/model quota nor throughput. Expansion requires approved budget, actual provider quota/capacity review and fresh external `measuredCapacity` and `modelCapacityApproved` evidence. Keep queue routing stable while tasks are outstanding; review a drain/migration plan before changing the pool.

## Private-worker integration

The image serves the API and private worker. Both environments set `NODE_ENV=production`; `APP_ENV` and `STORY_ENVIRONMENT` distinguish their data and queues. API role is `staging` or `api`; workers always use `SERVICE_ROLE=worker`. Strict Auth/App Check remains enabled. The model and estimated-budget settings below apply to both roles. Worker Cloud Run HTTP concurrency is3 with a180-second timeout. API concurrency is40 with a195-second timeout. CPU is request-throttled and both service/revision minimums are0.

The parent integrates `POST /internal/recovery/run` and `/internal/recovery/replay` on the private worker. Tokens must match `RECOVERY_OIDC_AUDIENCE` exactly, with a trusted Google issuer and verified service-account email. Run requires `RECOVERY_OIDC_SERVICE_ACCOUNT`. Replay instead requires the distinct `RECOVERY_REPLAY_SERVICE_ACCOUNT`, so Scheduler cannot replay archives. Outer Cloud Run IAM remains enforced.

Scheduler request JSON is `{environment, executor, recoveryShard, limit:20}`. `executor` is `story-recovery` or `billing-outbox`; `recoveryShard` is an integer0..63. A separate snapshot job sends `{environment, executor:'queue-snapshot', limit:20}` without `recoveryShard`. One additional job sends `{environment, executor:'billing-voided', limit:100}`, also without a shard. Each environment has130 planned jobs, every five minutes. The private route rejects other limits or fields. This stages future recurring Scheduler, Run, logging and database costs; no live schedule was created or changed. Billing executors no-op while disabled. No in-process interval is relied on at min0.

The voided executor runs one bounded Play API page under a private environment/package cursor lease. It starts with a29-day lookback, freezes paginated windows, and overlaps completed windows by one day. Any per-record error repeats the page without advancing. Unknown products receive a durable unresolved-order barrier for review. Expired unfinished windows fail explicitly because Play exposes only the last30 days; older financial history requires provider reports. `googlePlayVoidedCursors` is private and contains no customer identities. Both server billing and RTDN flags must be true before database/provider work. The default100-record page is a reviewed bound, not measured global capacity.

Cloud Tasks has no native dead-letter queue. No `*-dlq` queue is created. Terminal handling is the application's durable archive, refund/finalization reconciliation and operator-only replay. Default single-queue IDs remain `story-generation-staging` and `story-generation-production`. With multiple shards the environment pool is named `story-generation-<environment>-00` through its zero-padded last index, with task-level worker URLs and configured OIDC identity. Queue-pool sharding is separate from the64 durable recovery shards and does not change the snapshot completeness contract. Existing paused/disabled queues or Scheduler jobs fail apply rather than being resumed silently.

## Model defaults and estimated story budget

`serviceEnvironment` spreads `STORY_BUDGET_ENV` from `config/story-budget.js` into both API and worker plans. The required writer is `gemini-3.5-flash`, selected through `GEMINI_MODEL` at the `global` location, with calibrated `LOW` thinking. Writer preflight accepts only the `flash` tier and otherwise fails with `STORY_WRITER_FLASH_REQUIRED`; Pro is not required or an automatic fallback. `GEMINI_HELPER_MODEL` remains `gemini-3.5-flash-lite` with `MINIMAL` thinking for planning, critic, repair and polish. The hard 4,096-token output cap and all planning, story-length, security and quality gates remain unchanged.

The current official global standard Flash rate is USD $1.50 input and $9 output, including reasoning tokens, per million tokens. The helper rate is USD $0.30 input and $2.50 output per million tokens. No discount, cache saving, batch rate or free allowance is assumed. Model availability and prices require a fresh official review before any future approved use.

The planning values are `AI_STORY_MAX_GBP=0.10`, `AI_STORY_BUDGET_POLICY=warning_only`, `AI_GBP_PER_USD=0.85` and `AI_PRICE_VALID_UNTIL=2027-01-26`. The shared per-user UTC-month warning target is £3 for30 stories. Both targets are monitoring thresholds, never admission ceilings. GBP-per-USD is a configuration assumption, not market FX or a provider invoice rate. The validity date is a review deadline, not spending approval; actual-date, owner-budget, exact-source and genuine-proof gates remain required.

The writer4096 output-only allowance costs £0.0313344. Planning4096/writer4096/critic900 outputs cost £0.0419509; selected polish4096/recritic900 raise this to £0.0525674. With full32768-input reservations for each selected call, that chain reserves £0.12776996. Three transport attempts for every selected stage reserve £0.38330988. Thus 10p does **not** cover the worst case numerically. The approved warning-only policy lets these cost overruns continue without shortening stories or weakening safety/quality. Cost-only historical blocked flags and usage-over-envelope observations do not veto a story; lease, ownership, provider configuration and integrity failures remain enforced.

Structured `story.cost_warning` events have severity `WARNING` and exclude child data, user identities, prompts and credentials. The owner-only monitoring policy does not shut down services or mutate finances. The process-local legacy emergency threshold also warns and continues, with actual UTC calendar resets. Failed, unknown and retried calls retain allocation in durable ledgers; refunds do not erase provider cost. Model-input projection keeps Core Canon and the last3 digests while full durable history remains intact.

Keep the strict £0 live-spend lock: no deployment, live Vertex/GCP calls, SMS, payments or backup/PITR changes. Source publication, local mocked/emulator verification and Android builds are authorized. Real story quality, invoice cost, provider lifecycle and global throughput remain future proof gates. Zero cost-target rejection is not a guarantee against provider failures or safety/quality rejections. [SHELF-READY-HANDOVER.md](../../SHELF-READY-HANDOVER.md) is the current release record; older hard-cap handovers are historical.

## Queue age and freshness

`queue-observer.mjs` exports `collectPendingJobSnapshot` and `publishPendingJobSnapshot`. The caller supplies a database adapter: `queryOldestPending({environment,recoveryShard,limit:1})`. It must query pending jobs in that exact environment and shard, ordered by `createdAt ASC`, returning `null` or `{environment,recoveryShard,status:'pending',createdAt:epochMilliseconds}`. All64 shards must succeed. Complete snapshots emit safe `queue.snapshot` records with `environment`, `snapshotComplete:true`, `sampledShards:64`, `oldestPendingJobAgeSeconds`, `observedAt` and `timestamp`. Empty scans emit age0. Failed reads must produce `queue.snapshot_failed` ERROR, never a success heartbeat.

This measures **durable pending-job age**, not native Cloud Tasks task age. No sampled task-list response is called true oldest age. Monitoring uses native queue depth, a log-based age distribution, a complete-scan heartbeat counter and a15-minute absence alarm. Scheduler failure, incomplete snapshot, recovery, terminal archive, billing outbox, refund, API/worker5xx and role-specific latency alerts supplement it. Initial emission and a real delivered/acknowledged incident must be proved; an absence policy alone may not detect a series that has never existed.

## Firebase enforcement and restricted keys

Guarded apply first verifies the Firebase Android registration and requires both SHA-1 and SHA-256 **Play app-signing** certificates already registered. The upload certificate alone is insufficient. It sets Auth (`identitytoolkit.googleapis.com`) and Firestore (`firestore.googleapis.com`) App Check `enforcementMode=ENFORCED`. Play Integrity requires recognized versions and at least `MEETS_DEVICE_INTEGRITY`; existing stronger integrity is preserved. Licensing settings are preserved.

Native Android and WebView/browser use different key resources. Android restrictions use the package and owner SHA-1 fingerprints. Browser restrictions require explicit HTTPS referrers; wildcard-all is rejected. Only the reviewed Firebase API targets are allowed, never client Gemini/Generative Language. Native/WebView restricted-key compatibility must be proved before rollout; configuration shape validation cannot establish that a provider has accepted a real attestation. This change never disables App Check, supplies a debug token, or replaces a signing key.

## Future approved cutover

Use a clean checkout at the approved commit. Owner config and proof output live outside it. Build the container on an approved GitHub standard public runner or locally, push it only after date/budget approval, and record its immutable Artifact Registry digest in the config. No Cloud Build operation exists in this sequence. GitHub runner allowance eligibility, Artifact Registry storage, image egress and future runtime costs need separate confirmation; "free runner" is not a whole-project zero-cost promise.

Install the exact reviewed `firebaseCliVersion` locally. The template selects `proofRunner:{builtin:true}`, which resolves the executable checked-in `infra/shelf/proof-runner.mjs` and calculates its SHA256 from the approved checkout. A reviewed alternative is `proofRunner:{path:'/absolute/reviewed/runner',sha256:'<64 lowercase hexadecimal characters>'}`. `validateProofRunner` requires executable bytes and checks their digest. The executable receives `(environment, approvedCommit, proofFile)`; cutover supplies the owner-config filename in `SHELF_CONFIG_FILE` and also sets `SHELF_ENVIRONMENT`, `SHELF_EXPECTED_COMMIT`, `SHELF_API_URL` and `SHELF_WORKER_URL`. The builtin reads the config, checks source/environment, and enforces the actual date/budget lock before inputs or network. It rechecks authorization before each request.

For the builtin, set each `environments.<environment>.proofInputsFile` to an absolute JSON filename outside the checkout. Set `proofFile` to the separate absolute output filename. Input JSON has these exact fields; substitute provisioned paths and the digest of the external proof file's exact bytes:

```json
{
  "externalProofFile": "/secure/staging-external-proof.json",
  "externalProofSha256": "<64 lowercase hexadecimal characters>",
  "firebaseIdTokenFile": "/secure/staging-firebase-id-token.txt",
  "appCheckTokenFile": "/secure/staging-app-check-token.txt",
  "workerIdTokenFile": "/secure/staging-task-worker-id-token.txt",
  "schedulerIdTokenFile": "/secure/staging-scheduler-id-token.txt"
}
```

All input paths must be absolute regular files, not symbolic links. JSON inputs are bounded to1MiB; token files to16KiB. Tokens are trimmed and must be nonempty with no internal whitespace. Provision genuine Firebase Auth/App Check tokens, a task-invoker OIDC token for the private worker audience, and a separate Scheduler-invoker OIDC token for recovery. Keep owner config, inputs and credentials protected and available only in the approved execution environment. The workflow writes `SHELF_READY_CONFIG_JSON` to `/tmp/shelf-owner.json`; it does not create these input/token files or obtain these proof identities automatically.

The builtin records API health/readiness200, unauthenticated generation rejection, each missing Auth/App Check credential rejection, and Auth plus App Check200 on read-only `GET /api/teddy-topup`. It requires worker rejection without OIDC, then400 for the deliberately invalid `{}` task with valid task OIDC. This positive identity probe must stop at payload validation, before story generation or accounting. Scheduler OIDC requests only a queue snapshot with `limit:20`. Success requires the same environment, `snapshotComplete:true`, exactly64 shards, finite nonnegative pending age, and a parseable timestamp within60 seconds of the runner clock. Missing/invalid timestamps and NaN values fail closed.

Only `authAppCheck`, `workerOidc` and `queueSnapshotFreshness` are produced by the builtin. The external file must use the proof envelope below and supply the other eight checks: `terminalArchiveReplay`, `recoveryExecutors`, `monitoringDelivery`, `restoreIntegrity`, `quality8Critic7`, `twelveLocales`, `measuredCapacity` and `modelCapacityApproved`. It must match commit/environment, be non-synthetic, and have an observation in the previous24 hours. Its exact SHA256 must match the input. Failed or missing checks stop before HTTP. Real archive/replay, all-executor recovery, delivered/acknowledged monitoring, restore, story quality/locales, measured capacity and approved model-capacity evidence remain future approved gates. The runner does not perform or invent these drills.

The builtin writes `proofFile` and `proofFile.observations.json` with owner-only0600 permissions, including when replacing an existing file. Output symlinks and multiply linked files are refused. Observations contain route/status/time, a field-limited snapshot and the external digest, never raw response bodies or request headers. Known token values in retained evidence are rejected. External check metadata and unexpected snapshot fields are discarded. The three builtin check references include the observations file's SHA256; retain those files with the external immutable artifacts. No test fixture establishes live four-million-user capacity.

```bash
node scripts/shelf-preflight.mjs --strict \
  --config /secure/shelf-owner.json --expected-commit "$APPROVED_SHA"
# FUTURE ONLY, after actual UTC date and explicit cost approval:
ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh \
  --apply --config /secure/shelf-owner.json --expected-commit "$APPROVED_SHA" \
  --output /tmp/shelf-cutover
```

Sequence: deploy reviewed Firestore Rules/indexes; verify Android registration and apply strict Firebase security; provision staging queue/services/alerts/executors; require fresh staging proof; deploy production using the same immutable image; require fresh production proof. Index deployment is not index readiness. The proof runner must exercise ready indexes and private routes. Partial failures stop progression and can leave already applied resources; inspect and rerun the same approved config rather than pretending the operation is atomic. Existing backup schedules, retained backups and PITR are never touched. Owner deletion decisions remain outstanding.

The proof JSON is `{commit,environment,synthetic:false,observedAt,checks}`. `observedAt` must be no earlier than the current environment deployment start and in the previous24 hours; future/invalid values are rejected. Every required check is `{passed:true,evidence:'immutable artifact reference'}`. Required checks: `authAppCheck`, `workerOidc`, `terminalArchiveReplay`, `recoveryExecutors`, `queueSnapshotFreshness`, `monitoringDelivery`, `restoreIntegrity`, `quality8Critic7`, `twelveLocales`, `measuredCapacity`, `modelCapacityApproved`. A local fixture or manually edited boolean is not provider evidence. The gate validates artifact contracts, not their truth; retain and review the referenced artifacts. Small configured bounds and approved model quotas are not live4M proof.

The deployment workflow is `.github/workflows/shelf-ready-cutover.yml`, with manual inputs `apply` (defaultfalse), `expected_commit` (the approved full SHA), and `enable_billing` (defaultfalse). Apply also requires `ALLOW_BILLABLE_CLOUD_OPERATIONS` set to the exact string `true`, the actual unlock date, approved source and complete `SHELF_READY_CONFIG_JSON`. That config includes owner approvals `budget`, `iamReviewed`, `securityEnforcement`, `registryStorageCosts`, `schedulerCosts` and `monitoringCosts`. `enable_billing=true` maps to CLI `--commerce`; it is not a native Android release input passed to this deployment.

## Optional commerce

Billing and RTDN remainfalse after normal deploy. `--commerce` is a separate opt-in after fresh environment proofs. It requires registered company name/number, support email, published legal proof, Play developer ID, app-signing/provider proof, exact products (`monthly_subscription_599=30`, `starter_3_stories_099=3`), an existing RTDN topic/subscription with exact API URL, exact RTDN audience and verified caller account, and owner approval. Commerce proof checks: `legalPublished`, `playProductsActive`, `playIntegrity`, `purchaseRenewCancelRestore`, `providerCrashRecovery`, `rtdnOidc`, `accountDeletionRetention`, `commerceOnSignedBuild`. They are source-bound and non-synthetic. The code validates actual existing Pub/Sub routing before updating production server flags and enforces account binding.

Exact `commerce` fields are `enabled:true`, `ownerApproved:true`, `companyName`, `companiesHouseNumber`, `supportEmail`, `legalPublicationProof`, `playDeveloperAccountId`, `playAppSigningProof`, `providerAccessProof`, `rtdnTopic`, `rtdnSubscription`, `rtdnServiceAccount`, `rtdnAudience`, `products` and `proofFile`. `rtdnAudience` must equal the production API origin; the existing subscription must push to `${production.apiUrl}/internal/google-play/rtdn` with that audience and `rtdnServiceAccount`. The proof envelope uses `environment:'commerce'`, the approved commit and a fresh non-synthetic timestamp. Cutover validates commerce inputs/proof before its Rules/index deployment, but the workflow authentication step currently precedes that validation. Production flags change only after both fresh environment deployment proofs.

The Android workflow separately supports manual inputs `enable_billing=true` and `expected_commit=$APPROVED_SHA`, after its date/budget/source gates. It sets `APP_ENV=production`, `GOOGLE_PLAY_BILLING_ENABLED=true` and `SHELF_COMMERCE_APPROVED=true` for that opt-in. **Android `GOOGLE_PLAY_RTDN_ENABLED` remains `false`**; RTDN is enabled only in the production server commerce step. The native workflow requires `ALLOW_BILLABLE_CLOUD_OPERATIONS=true`, production `CLOUD_RUN_URL`, genuine `GOOGLE_SERVICES_JSON`, `KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD` and `PLAY_UPLOAD_CERT_SHA256`. Upload signing and Play app-signing certificates are different inputs. Version inputs are allocated `ANDROID_VERSION_CODE` and `ANDROID_VERSION_NAME`, not manual dispatch fields.

For the separate `scripts/configure-android.mjs` local entrypoint, the commerce opt-in requires `GOOGLE_PLAY_BILLING_ENABLED=true` plus `SHELF_COMMERCE_APPROVED=true` and the date/budget lock. Supply `APP_ENV=production`, HTTPS `VITE_API_BASE_URL` (or `API_BASE_URL`), and all six Firebase runtime values: `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_MESSAGING_SENDER_ID` and `FIREBASE_APP_ID`. OTA must be explicit: use `OTA_ENABLED=false` with an empty `OTA_MANIFEST_URL`, or separately approve `OTA_ENABLED=true` with an HTTPS manifest and matching `OTA_CHANNEL`. The release workflow defaults OTA tofalse unless separately configured. Dispatch/build success is not Play acceptance or a completed provider lifecycle. The cutover does not auto-upload to Play or charge a customer.

## Legacy billing recovery migration

`node scripts/migrate-google-play-recovery.mjs` prints a fully local plan. The CLI neither authenticates nor reads cloud data without `--apply`. Future apply checks the actual date and budget lock before loading cloud clients. It requires a clean checkout at the exact approved commit, explicit migration enablement, matching project/package/environment and enabled billing. Legacy RTDN migration additionally requires RTDN enabled. It never enables those flags itself.

After the approved commerce cutover, process one page at a time. Sources are `provider-actions`, `legacy-rtdn` and `known-order-refunds`; the limit is1..100. The known-order source validates existing owner/order associations and stages due-check fields without a provider call or balance mutation. Supply `--after` only from the preceding page's safe cursor. An unsafe legacy ID stays private rather than being printed in logs.

```bash
# FUTURE ONLY: actual UTC>=26 January2027, reviewed budget and commerce enabled.
ALLOW_BILLABLE_CLOUD_OPERATIONS=true GOOGLE_PLAY_RECOVERY_MIGRATION_ENABLED=true \
  GOOGLE_PLAY_BILLING_ENABLED=true GOOGLE_PLAY_RTDN_ENABLED=true \
  STORY_ENVIRONMENT=production GOOGLE_PLAY_PACKAGE_NAME=com.saintangelsstories.app \
  node scripts/migrate-google-play-recovery.mjs --apply --enable \
    --source legacy-rtdn --environment production --project saint-angels-stories \
    --package com.saintangelsstories.app --expected-commit "$APPROVED_SHA" --limit 100
```

Missing UID/environment provenance is never guessed. Durable owner/grant evidence must match package and product. Attempts, leases, backoff and existing retries are preserved. Source markers and new RTDN retries commit atomically; original private evidence is retained. Validated legacy void/canceled financial events become automatic durable retries. Financial-policy-only terminal records resume without resetting attempts; integrity and max-attempt failures remain distinct. Migration makes no provider call, credit change or deletion.

## Commercial financial policy

Current confirmed full subscription voids revoke only the matching paid order's unused monthly or parked credits. Reused tokens do not let an old refunded order remove a newer paid renewal. Durable order barriers are read within grant transactions. Hold/paused parks unused credits; same-period recovery restores that balance without minting30. Grace preserves the paid balance without a renewal grant. Expired/revoked orders and privacy-minimized deleted-account barriers cannot be redeemed again.

Confirmed monetary partial/prorated refunds use official Orders history, matching currency and exact integer units/nanos. Only `PROCESSED_SUCCESSFULLY` partial events count. The unused balance is frozen at the first confirmed partial; the cumulative target is `floor(unusedBasis * cumulativeRefund / originalOrderTotal)`. Each transaction applies only the new delta, clamps at0 and writes a private idempotent audit. Duplicate/stale snapshots cannot restore credits. Full-after-partial removes the matching remaining balance, including parked credits.

Starter packs grant3 credits per purchased quantity. `refundableQuantity` is a cumulative remaining snapshot; voided `voidedQuantity` is an event delta. Monetary partial refunds also reconcile when product quantity is unchanged. Historic pooled starter credits use deterministic largest-remainder allocation over known paid receipts. The migration preserves known newer allocations, unrelated excess, bonus and test credits, and records `historicalUsageInferred:false`. New story debits carry order/token allocation receipts; failed stories cannot resurrect proportionally/full-revoked units.

The existing disabled-default maintenance pass checks at most20 due known orders in addition to its bounded voided page. This covers monetary refunds without revoke that the Voided Purchases API omits. The staged `googlePlayOrders` index is environment/package/refundCheckState/refundCheckAt ascending. No new live scheduler or private collection is introduced. Historic allocation reads are bounded at101 receipts and100 allocations; larger or identity/currency-invalid records remain explicit integrity/unresolved states, never guessed balances.

Each maintenance invocation also runs one ordered legacy due-field migration page of at most20 known receipts, using the actual validated migration export. A null/64-hex cursor and completion marker are stored in the existing private environment/package cursor. The global90-second lease fences migration, due polling and final cursor updates. Failures retry the same page; completed migration is not rescanned. Exact-full pages complete only after a later empty page. Validated old receipts join automatic refund checking without a founder-run command. No personal identities or raw order IDs enter global cursor records or logs.

Pending refund review remains token-independent and order-bound. Its leased outbox submits `NEUTRAL` with `sampleContentProvided:false`; it does not invent consumption or disclose child data. Pending review is not a confirmed refund. Supported financial cases no longer require a discretionary financial-policy queue; malformed/provider/integrity failures retain bounded retries and safe failure handling.

Official contracts reviewed29 December2026: [Orders](https://developers.google.com/android-publisher/api-ref/rest/v3/orders), [ProductPurchase](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.products) and [Voided Purchases](https://developers.google.com/android-publisher/voided-purchases). Live Play interoperability remains an approved future proof.

## IAM prerequisites and no silent privilege expansion

The owner/deployer must pre-provision dedicated Scheduler and operator accounts. The future deployer needs permissions for reviewed Run services, queues, Scheduler jobs, Firebase service enforcement, restricted-key updates, notification policy/metric operations, Rules/index deployment and `iam.serviceAccounts.actAs` on selected invoker accounts. Task enqueuer and task-service-account-user bindings are queue/account scoped. Cloud Tasks and Cloud Scheduler service agents must retain their provider service-agent roles. Existing project-level grants must be reviewed; this script does not grant broad project admin, remove unknown IAM, enable APIs blindly or create billing links. Unexpected worker invokers fail the check and require owner review.

## Verified schema references

Official pages fetched on29 December2026:

- [Cloud Scheduler Job, HttpTarget and OidcToken](https://docs.cloud.google.com/scheduler/docs/reference/rest/v1/projects.locations.jobs): base64 body, exact explicit audience and180s attempt deadline.
- [Scheduler HTTP authentication and service-agent prerequisites](https://docs.cloud.google.com/scheduler/docs/http-target-auth).
- [Cloud Tasks queue REST schema](https://docs.cloud.google.com/tasks/docs/reference/rest/v2/projects.locations.queues): queue retry/rate fields; burst is output-only; no native DLQ.
- [Cloud Run deploy flags](https://docs.cloud.google.com/sdk/gcloud/reference/run/deploy): service/revision min/max, timeout, CPU throttling, IAM checking.
- [App Check service patch](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.services/patch): Auth and Firestore identifiers and enforcement update mask.
- [Play Integrity resource](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.playIntegrityConfig): recognition and minimum integrity fields.
- [Firebase registered SHA certificate list](https://firebase.google.com/docs/projects/api/reference/rest/v1beta1/projects.androidApps.sha/list).
- [API-key client/API restrictions](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys) and [PATCH contract](https://docs.cloud.google.com/api-keys/docs/reference/rest/v2/projects.locations.keys/patch): Android SHA-1/package and etag, restrictions update and long-running operation.
- [API-key operation polling](https://docs.cloud.google.com/api-keys/docs/polling-operations): `v2/operations/{id}`.
- [Cloud Logging log metric schema](https://docs.cloud.google.com/logging/docs/reference/v2/rest/v2/projects.metrics): heartbeat counter and DELTA/DISTRIBUTION age extraction.
- [Cloud Tasks quotas](https://docs.cloud.google.com/tasks/docs/quotas):500 dispatches/second per queue; higher rates require multiple queues.
- [Cloud Run maximum instances](https://docs.cloud.google.com/run/docs/configuring/max-instances-limits): actual capacity depends on regional resource quota and availability, not just a configured maximum.
