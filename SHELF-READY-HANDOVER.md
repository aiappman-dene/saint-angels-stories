# Saint Angels Stories — shelf-ready handover

29 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`. This is the **private Android Debug App Check trust and exact-error-code repair**, preserving the preceding phone-generation repair at `90b0799172211e6ee8df28a13f0fda16ba68597d` and the 10p warning-only/proportional-refund policy. Exact-source build receipts accompany the private USB package.

## Current scope and launch status

The requested policy changes are implemented in source. Final integrated verification and exact-source Android packaging are recorded below and in the delivered receipt. Commercial operation still requires an approved future cloud cutover and genuine provider proofs. No claim of live literary quality, Google Play acceptance or four-million-user throughput is made.

The strict £0 live-GCP lock remains. The owner explicitly authorized the dedicated Firebase App Check debug registration and account/credit verification. Those Firebase operations were performed; Cloud Run was not called or deployed, Vertex/Play were not called, no SMS/payment was sent and backups/PITR were not changed. Billing and RTDN remain false; planned minimum instances remain 0. No additional credits were granted.

Existing screens, spacing, layout, CSS and customer icons are preserved. The authorized persistent error notice uses existing toast/button styles; actual navigation dismisses it. Generation-only authentication and error handling are repaired without redesign. Six new message/action keys are translated in all 12 locales. The Android asset copy is synchronized locally.

## Dedicated private Debug trust

A dedicated UUID4 was registered and read back for project `saint-angels-stories`, Android app `1:243378344172:android:976c091cff800095b155c9` / package `com.saintangelsstories.app`. Its real Firebase exchange returned HTTP 200. A real email/password Firebase sign-in also returned HTTP 200; local Firebase Admin verification confirmed both the Auth project/UID and the App Check Android app. Strict header tests cover both tokens. This is not a live phone or story-generation proof.

The requested test-account Auth record is active and matches its Firestore profile. Production profile and ledger still contain 3 bonus test credits; the separate 27 staging credits are unchanged. Only the password provider is linked. No phone identifier is linked to this record/profile, so a separate phone-number Auth UID cannot be identified or assumed. Sign in on the phone with the requested email account to use its existing credits.

Debug and release provider installers are separated at compile time. Only an explicit customerDebug task reads `SAINT_ANGELS_APP_CHECK_DEBUG_TOKEN`; the official Firebase debug SDK receives it through its supported debug-only resource. Customer release uses Play Integrity, does not depend on the debug SDK and ignores that environment variable. Ordinary debug builds without the private token retain Play Integrity. The native bridge reports only fixed provider labels; no token value is displayed in diagnostics.

The Debug APK is an extractable credential: keep it and the USB archive private. Firebase's debug SDK logs its UUID, so CI encrypts both the APK and all native diagnostics with authenticated AES-256-GCM before public GitHub artifact upload. UUID and encryption key are encrypted environment secrets, never committed or included as standalone USB members. Only the private sandbox decrypts the delivered APK. Customer release artifacts remain token/provider-free and use the existing registered upload certificate.

The existing persistent localized error notice now includes an allowlisted exact reason code such as `AUTH_MISSING`, `AUTH_REJECTED`, `APP_CHECK_MISSING` or `APP_CHECK_REJECTED`, without rendering raw SDK/server errors, tokens or account identifiers. Valid tokens do not prevent every possible future 401: expiry, sign-out, revocation and network failure remain actionable retry states.

The final integrated local suite passed **1,446/1,446**, with zero failures, cancellations, skips or TODOs. All 21 operations-emulator cases and two additional accounting/security cases ran on loopback. Locale checks passed 98/98 with 944 keys across 12 locales; Android parity passed 75/75. Full/production audits reported zero vulnerabilities; actionlint, diff checks and 25 native release gates passed. Focused actual-handler tests passed 51/51 and native Firebase-init tests passed 31/31. SDK-dependent Gradle compilation/isolation has its own evidence and is not counted as a default-suite pass.

Read-only inspection of deployed Firestore rules confirmed authenticated owners can read their own `users/{uid}` profile and owned jobs; client billing writes remain forbidden. Those deployed rules are older than the current tested source, not byte-identical. No rules were deployed or changed as part of this debug-only repair.

## Phone generation repair

The old header builder swallowed failed Auth/App Check acquisition and could send `/generate` without both required headers. The generation catch displayed a transient toast before the loading overlay closed. A zero-credit gate also navigated Home without explaining the failure. These paths explain the silent return; the exact SDK attestation failure on the phone has not been captured.

Generation waits for Auth persistence/restoration, checks the current account and requires nonempty Firebase ID/App Check tokens before requesting inspiration or generation. Native refresh calls pass their own `forceRefresh` directly to the bridge without a shared mutable flag. One HTTP 401 triggers one forced token refresh and one retry with the identical request body/idempotency key. Failed refresh cannot send another request. Production Auth/App Check enforcement is unchanged; the newly authorized private Debug provider is described above.

Offline attempts display “Offline — connect to internet to generate new stories” before loading or network calls. Auth, App Check, network and timeout failures display a persistent localized alert with Retry and Dismiss after loader/busy cleanup. Security 403s no longer imply a purchase is needed. Uncertain network/timeout/server outcomes retain the captured request and idempotency key for same-session retries. Confirmed rejections or completed stories clear it; changed input and account changes cannot reuse another request.

The previous Debug APK used temporary certificate `FBC5AADC8218724AE645F7B8B35DAA57CFCC432C067FF9A1641640D42FDD8D0B`, unlike the registered upload certificate. Downloadable Debug CI builds now require and validate the existing upload key. Ordinary local debug builds remain unchanged. Native Play Integrity still decides whether a device/build can attest; matching the certificate is not proof that a sideloaded APK is accepted.

Focused local tests passed: 44 actual-handler/header/poll/error regressions, 29 actual Firebase-init VM tests and three error-localization tests. The existing locale suite passed 98/98 with 944 union keys. Registered Debug signing and the other native release gates passed 25/25 using disposable local certificates. The new full-suite, exact-source CI and package receipts are recorded separately in the private bundle; the historic three-round results below belong to `37b7276`.

The preceding `90b0799` repair's stable-source `npm test` passed 1,430/1,430 with zero failures, cancellations, skips or TODOs. All 21 current operations-emulator checks and the two additional accounting/security emulator checks executed on loopback. Locale verification passed 98/98, and Android parity passed 75/75 public files. Actionlint, `git diff --check`, and all 25 native release gates passed. Full and production dependency audits each reported zero vulnerabilities.

The audit identified newly reported build-time node-tar vulnerabilities in the old `8.0.2` override. Only that override and its locked package resolution were updated to `8.1.6`; other dependency versions were preserved. The full suite and audits were rerun successfully after this patch. No backend deployment, live attestation/story-generation test or additional credit grant was performed.

## 10p and £3 are warning targets

`AI_STORY_MAX_GBP=0.10` and `AI_STORY_BUDGET_POLICY=warning_only` apply across all five story modes. The shared per-user UTC calendar-month warning target is £3 for 30 stories. Neither threshold rejects a story before generation, during retries or after usage reconciliation. Historical cost-only blocked flags no longer poison future admission.

The writer remains `gemini-3.5-flash`, with structured LOW thinking and native response schemas. Planning, critic, repair and the conditional polish use `gemini-3.5-flash-lite` with MINIMAL thinking. Output caps remain 4,096 for planning/writer/repair/polish and 900 for each critic. Thinking and visible output share those caps. Critic mean 8.0–8.9 selects one eligible literary polish and recritic; mean 9 or more skips it. Local quality 8 and critic-dimension 7 gates remain enforced.

At reviewed Standard global rates, Flash input/output cost $1.50/$9 per million tokens; Lite costs $0.30/$2.50. `AI_GBP_PER_USD=0.85` is a configuration assumption. It is not a market FX quote or provider invoice promise. [Google pricing](https://cloud.google.com/model-garden/pricing).

| Selected chain | Estimated GBP at configured FX |
| --- | ---: |
| Writer 4,096 output only | £0.0313344 |
| Planning + writer + critic, output only | £0.0419509 |
| Including selected polish + recritic, output only | £0.0525674 |
| Selected chain with 32,768 input reservation for every call | £0.12776996 |
| Three transport attempts for every selected stage | £0.38330988 |
| Thirty selected full-input successful chains | £3.8330988 |
| Thirty selected three-attempt chains | £11.4992964 |

**10p does not numerically cover the worst case.** Warning-only operation permits those overruns rather than rejecting bedtime stories. Zero cost-target rejection does not remove safety, quality, authentication, credit eligibility, input integrity, provider availability or model-configuration failures.

Durable private ledgers retain integer nanoGBP allocations, known actual estimates, unknown/failed attempts and uncapped overrun liability. Each attempt reserves before dispatch. Idempotent receipts survive retries, cancellation and worker replacement. A failed-story credit refund does not erase provider allocation. Ownership, environment, active leases, compare-and-set checks and account-deletion tombstones remain enforced.

Warnings use structured `story.cost_warning` events with severity `WARNING`. Cost warnings exclude user identities, child data, prompts, credentials and provider prose. Logging failures cannot discard a successful provider result. The owner-only staged alert has no automatic shutdown, deletion or financial mutation. The legacy process emergency threshold also warns and continues, with actual UTC calendar resets.

`AI_PRICE_VALID_UNTIL=2027-01-26` remains a fail-closed model/price review deadline. Renew the review before future generation on or after that date. A warning policy is not spending authorization. Translation/profile calls, infrastructure, payment fees, tax and FX differences are outside the story estimate.

## Story contract and durable continuity

Stories target 800–1,000 locale-aware units and accept complete 750–1,050-unit stories. Child-hero identity, selected companions, exact Everlasting dream/role, age and accessibility adaptation, short spaced paragraphs and unique story-specific sleepy endings remain required. No unsafe/truncated/procedural delivery fallback is added.

Model input keeps permanent Core Canon, the last 3 digests, an 800-character summary and bounded array projections. The authoritative five-chapter history, 1,200-character summary, powers, inventory, visited realms and seed history remain durable through Night 30+. Model-facing projection must not truncate permanent canon or reset the thread.

The old production prompt concatenated twelve full framework documents and duplicated current writer mandates. Its actual writer request exceeded the retained input ceiling. Reviewed compact model-facing projections now retain active rules while full original frameworks remain available. Each projection is bound to its exact source SHA-256; changed/unreviewed source stays full rather than silently losing rules. Duplicate writer contracts are removed.

The actual production system prompt is 12,837 UTF-8 bytes. Unpadded writer requests range 26,549–29,350 across five modes and 29,743–32,125 through Everlasting Nights 1–30. Full charged tests use the real production prompt, then pad each actual request to 32,768 before reservation and mocked dispatch. The conservative 32,768 software ceiling, schema/framing allowance, complete output caps and active gates remain unchanged; no provider-tokenizer equivalence is claimed.

## Automated refunds and failed-story recovery

Confirmed full refunds and chargebacks remove only unused credits attributable to the refunded purchase. A reused subscription token cannot let an old renewal remove a newer paid order. Full revocation includes matching parked credits. Ordinary cancellation keeps paid-period access. Grace/hold recovery cannot mint a second 30-credit grant.

Partial/prorated monetary refunds use the official Orders resource. Only `PROCESSED_SUCCESSFULLY` partial events count. Currency and original monetary denominator are validated with exact BigInt units/nanos arithmetic. At the first confirmed partial, the matching unused basis is frozen. The cumulative target is `floor(unusedBasis * cumulativeRefund / originalOrderTotal)`. Later transactions apply only the new delta and clamp at 0. Duplicate/stale evidence cannot restore credit. Full-after-partial removes the matching remainder.

Starter packs grant 3 credits per purchased quantity. Product `refundableQuantity` is a cumulative remaining snapshot; voided `voidedQuantity` is an event delta. Monetary partial refunds also work when product quantity is unchanged. Private per-order audits record adjustments idempotently without buyer address or child data.

Historic pooled starter credits are allocated deterministically over validated paid receipts using largest remainders and stable order sorting. Known newer allocations, unrelated excess, bonus and test balances are protected. The migration records `historicalUsageInferred:false`; it does not fabricate which old stories were used. New starter debits carry actual order/token allocation receipts. Failed-story refunds cannot resurrect proportionally or fully revoked units.

The existing disabled-default finite maintenance executor combines a bounded voided-purchase page with at most 20 due known-order checks. Orders history covers monetary refunds without revoke that the Voided Purchases API omits. Legacy due-field migration is bounded and idempotent. The required environment/package/refundCheckState/refundCheckAt composite index is staged in `firestore.indexes.json`, not deployed.

Each existing maintenance invocation also migrates one ordered page of at most 20 legacy known orders before due polling. A hash-only cursor and completion marker live in the existing private environment/package cursor. The global lease fences migration and refunds; failures retry the same page, and completed migration is not rescanned. Validated legacy orders join monitoring automatically without a founder-run migration command or a new Scheduler job.

Supported validated financial cases no longer need a discretionary financial-policy review queue. Missing identity/currency, tampered ownership, provider failures and exhausted integrity retries remain explicit safe failure states. Historic allocation is bounded at 101 receipt reads and 100 allocations. Invalid or irrecoverable records are not assigned guessed owners or balances.

Pending Google refund review is a separate provider process. Its leased outbox submits `NEUTRAL` and `sampleContentProvided:false`; a pending review is not a confirmed refund. Deleted accounts retain only minimal private anti-replay barriers and cannot regain personal records or credits.

Official contracts reviewed 29 December 2026: [Orders](https://developers.google.com/android-publisher/api-ref/rest/v3/orders), [ProductPurchase](https://developers.google.com/android-publisher/api-ref/rest/v3/purchases.products), [Voided Purchases](https://developers.google.com/android-publisher/voided-purchases).

## Previous warning-policy release verification

The final stable `npm test` suite passed **1,368/1,368 in each of three rounds**. Failures, cancellations, skips and TODOs were zero. All 19 original operations-emulator checks plus two new financial transaction checks ran in every round. The actual Firestore emulator proved concurrent cumulative partial/full refunds and deterministic historic starter-credit allocation without unrelated-credit clawback.

The local concurrency case ran 512 simultaneous submissions, producing 256 unique debits/jobs/intents, then 128 completions and 128 refunds in each round. Charged mocked-provider tests executed all five modes and Everlasting Nights 1–30 with the actual production prompt, full 32,768 input reservations and three transport attempts per selected stage. Real local safety/length/narrative gates and critic parsing ran. Durable Core Canon/history stayed intact; zero cost-target admission rejections occurred. Mocked prose and critic responses are not live literary-quality evidence.

Locale verification passed 98/98 each round, with 938 union keys across 12 locales. Android parity passed 74/74 current public files. Local Capacitor sync passed. Full and production dependency audits each had **zero vulnerabilities in all three rounds**. Actionlint, 23/23 native release gates and `git diff --check` passed every round. The publication patch scan found zero credential leaks using only the reviewed narrow synthetic-fixture exception.

Evidence belongs to `/home/ubuntu/shelf-ready/evidence/warning-policy/`. Earlier evidence and private archives are preserved. Android exact-commit CI/signature/native receipts are appended to the delivered handover after verification. All current story-generation proof uses explicit offline providers; no live Night 1–30 prose is claimed.

## Future one-command deployment and billing flip

This command is **not authorized during the current lock**. After 26 January 2027 UTC, renewed model/price review, explicit live-spend authorization and complete reviewed owner configuration, run from the clean approved checkout:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"; ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh --apply --commerce --config /secure/shelf-owner.json --expected-commit "$APPROVED_SHA" --output /tmp/shelf-cutover
```

Without `--apply`, the script only writes a local plan. Without `--commerce`, server billing/RTDN remain false. This sequence uses a reviewed immutable prebuilt image, not Cloud Build. It validates Rules/indexes and Firebase security, provisions staging, requires fresh staging proof, deploys the same image to production, requires fresh production proof, validates RTDN routing and only then flips server billing/RTDN true. Failures stop progression; already-applied changes are not guaranteed to roll back atomically. Backups/PITR are not touched.

A separate dry source check is available now:

```bash
node scripts/shelf-preflight.mjs --strict --config /secure/shelf-owner.json --expected-commit "$(git rev-parse HEAD)"
```

The owner file must contain the exact approved commit, immutable image, environment URLs, dedicated IAM identities, Firebase registration/Play app-signing fingerprints, restricted-key resources, operator email channel and all six budget/IAM/security/registry/Scheduler/monitoring approvals. Use the complete schema in [infra/shelf/README.md](infra/shelf/README.md). Do not replace missing values with test fixtures.

## Founder inputs and genuine launch proofs

Complete UK Ltd incorporation, Companies House number, D-U-N-S, Revolut Business and Google Play Console. Supply registered legal/support details. Activate `monthly_subscription_599` (£5.99/month, 30 stories) and `starter_3_stories_099` (£0.99, 3 stories). Configure Play App Signing fingerprints, Play Integrity and developer API/financial-report permissions for the reviewed backend account. Preserve the upload-key passwords and alias separately.

The guarded launch also requires genuine exact-source evidence for Auth/App Check/OIDC, archive/replay and all recovery executors, monitoring delivery, restore integrity, story quality/locales, measured capacity and approved model capacity. Commerce requires real purchase/renewal/cancel/restore/refund and crash-recovery proof, account-deletion retention, legal publication, RTDN routing and a signed commerce-enabled build.

The built-in runner verifies health/readiness, Auth/App Check rejection/acceptance, worker OIDC and a 64-shard queue snapshot. It does not generate real stories or invent the other proof files. Local mocks are not substitutes for those launch artifacts. These operational proofs remain outstanding under the lock; readiness is not reduced to business registration and a flag.

Current APKs deliberately have billing/RTDN/OTA disabled. Before the commerce cutover, create and verify a separate source-bound commerce-enabled signed customer build using the guarded manual Android workflow. Its `enable_billing=true` and `expected_commit` inputs remain date/budget/source gated; Android RTDN stays false because RTDN belongs to the server. Source-bound commerce proof must exist before the `--commerce` command starts. The script does not upload to Play or charge a customer.

Future authorized commerce-build dispatch, after the date and live-spend gates and reviewed repository secrets are ready:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"; gh workflow run android-release.yml --repo aiappman-dene/saint-angels-stories --ref main -f enable_billing=true -f expected_commit="$APPROVED_SHA"
```

Verify that run's exact commit, signing certificate, production URL and enabled client billing flag. Obtain the genuine signed-build commerce proof before running the separate one-command deployment above. Dispatch success alone is not purchase or Play acceptance proof.

The optional migration CLI supports `provider-actions`, `legacy-rtdn` and `known-order-refunds`. It defaults to a local plan. Future authorized apply requires explicit enablement, clean exact source, matching environment/package, enabled billing and one 1–100-record page. It never enables billing itself.

## Android packages and private USB restore

The private archive contains the exact tracked source ZIP, fresh customer release APK/AAB and debug APK, unchanged encrypted upload key, this handover, `FINAL-USB-BACKUP-LIST.md`, verification receipt and SHA-256 checksums. The delivered handover adds exact commit/run IDs, versions, sizes and hashes after inspection.

**Installing the new APK does not deploy the backend or activate the new source policy on the existing service.** Packages retain their configured service URLs. No new live revision is claimed.

Archive inspection checks package identity, version freshness, release certificate, APK/AAB integrity, billing/OTA flags, current public assets and generated asset hashes. Debug native evidence must contain six actual signed-out offline cold-start/restart phases across three independent rounds, with IPv4/IPv6 egress denied and a tested APK hash matching delivery.

The unchanged encrypted upload key is kept private with the archive. Signing passwords, cloud credentials, excluded Firebase configuration, Git history, dependencies and live database exports are excluded. GitHub signing secrets are not exported. Do not replace the existing upload key. No physical USB drive is written from this sandbox; copy the downloaded archive yourself.

Existing PITR/backups and other cloud resources may already incur charges. Minimum instances 0 does not guarantee a whole-project £0 invoice. This task makes no recovery-data deletion or configuration change.
