# Saint Angels Stories — commercial shelf-ready handover

> Historical 5.5p release at commit `13e52ac84efd16b001856fcc91dbbaefb7faabfc`. The current 10p warning-only policy and automated-refund release are documented in [SHELF-READY-HANDOVER.md](SHELF-READY-HANDOVER.md). The costs, test totals and artifacts below belong to that previous release.

29 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`.

The commercial engineering update sets the ceiling to **5.5p per story and £1.65 per shared UTC month**. Confirmed subscription refund/revocation handling, order-aware failed-story refunds, private anti-replay records and corrected legal messages are implemented. **Commercial launch remains blocked:** the complete conservative story envelope exceeds 5.5p, some historic/partial consumable refunds lack provable credit provenance, and real provider/deployment proofs remain outstanding.

No staging or production deployment, live Vertex/Play/Firebase/ADC request, SMS or payment operation was performed in this update. Existing backups, PITR and live schedules were not changed. Billing and RTDN remain false; planned minimum instances remain zero. Existing screens, layout, CSS, icons and navigation design are preserved. Frontend changes are limited to legal text/bindings and fail-closed parental-gate checks.

## 5.5p budget and story quality

The writer remains `gemini-3.5-flash` with structured LOW thinking. Planning, critic, repair and the conditional literary polish use `gemini-3.5-flash-lite` with MINIMAL thinking. Native response schemas and the 4,096 combined reasoning/visible-output cap remain intact. A critic mean of 8.0–8.9 receives one eligible polish and recritic; a mean of 9 or more skips it. Existing safety, narrative and critic-dimension gates are not weakened.

Stories still target 800–1,000 locale-aware units and accept complete 750–1,050-unit stories. Child-hero identity, the exact Everlasting dream, short spaced paragraphs, accessibility adaptations and unique bedtime endings remain required. Durable Core Canon and chapter memory are retained through Night 30+; only model-facing recent context is bounded.

At the reviewed global Standard prices, Flash input/output cost $1.50/$9 per million tokens. Flash-Lite costs $0.30/$2.50. The configured conversion is £0.85 per USD, an assumption rather than market FX or an invoice guarantee. [Google pricing](https://cloud.google.com/model-garden/pricing) and [combined thinking/output caps](https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking) were reviewed on 29 December 2026.

| Selected envelope | Estimated GBP |
| --- | ---: |
| Writer 4096 output only | £0.0313344 |
| Planning 4096 + writer 4096 + critic 900 outputs | £0.0419509 |
| Those outputs + polish 4096 + recritic 900 | £0.0525674 |
| Remaining input headroom under 5.5p, before retries | £0.0024326 |
| Thirty selected output-only chains | £1.577022 |
| Selected chain with 32768 input tokens per call | £0.12776996 |
| Thirty selected full-input chains | £3.8330988 |
| Three transport attempts for every selected full-input call | £0.38330988 per story |
| Thirty such three-attempt chains | £11.4992964 |

These are selected-chain envelopes, not measured generated-story charges or every possible repair path. Output-only affordability now passes. Full worst-case input/retry affordability does not. `preflightPipeline(writerModel, helperModel)` rejects the infeasible complete envelope before its memory/provider work. Dedicated tests exercise actual five-mode and Everlasting Night 1–30 pipeline declarations with real budgets and denied provider boundaries; expected rejection is not labelled successful story generation.

The durable allocation is exactly 55,000,000 nanoGBP per story and 1,650,000,000 nanoGBP for the shared month. Modes, children and replacement workers cannot reset it. Failed, unknown, canceled and retried calls retain allocation. Receipt/lease/environment/UTC-month fencing and overage reconciliation remain enforced. Profile/story translations, infrastructure, payment fees, tax and FX differences are outside this story-token cap. A fresh official model/price review is required before 26 January 2027; that review deadline grants no spending permission.

## Refunds, disputes and entitlement continuity

Confirmed full subscription refunds and chargebacks revoke only the matching paid order's remaining unused monthly or parked credits. Balances never become negative, and unrelated starter/bonus credits are not subtracted. Each renewal has an order-level barrier; an older refunded order cannot remove a newer paid renewal on the same token. Grant transactions read that barrier before writing credits. Refund-before-first-grant, duplicate RTDN/direct verification, provider-action races and deleted-account redemption are covered by the implementation.

Grace keeps existing paid-period access without granting another 30 credits. Hold/paused parks unused monthly credits. Same-period recovery restores only that parked balance. Expired/revoked orders cannot be restored by a stale active snapshot. Failed-story refunds retain consumed order/token provenance. Suppression for a confirmed revoked/expired source is recorded distinctly from credit restoration, including terminal recovery archives. Suspended-period failed-story credits return to the parked bucket, not a spendable monthly/bonus bucket.

Pending refund review is not a confirmed refund. The order-bound durable leased outbox submits only the official `pendingRefundToken`, `sampleContentProvided:false` and `refundPreference:NEUTRAL`. It omits unverified consumption and child/IP/location information. Retry attempts, deadlines, lease ownership and backoff remain finite. An ambiguous lost provider response may require a retry; success is never fabricated.

One future private `billing-voided` maintenance execution processes at most 100 provider records. An environment/package cursor lease freezes pagination and repeats a page after any per-record error. Completed windows overlap one day; initial lookback is 29 days. Unresolved products receive a private order barrier and review audit. An unfinished expired window fails rather than silently losing financial history. Play exposes only the last 30 days; older reconciliation requires provider reports.

**Remaining financial limitation:** partial quantities and historic pooled starter-pack credits are quarantined when unused-credit provenance is unknown. The code prevents redemption and avoids clawing back unrelated packs; it does not claim complete automatic adjustment for those cases. Legacy failed financial-event migration remains review-required. This needs verified provenance and an approved benefit-adjustment policy, not invented accounting.

Official contracts: [RTDN notifications](https://developer.android.com/google/play/billing/rtdn-reference), [voided purchases](https://developers.google.com/android-publisher/voided-purchases), [pending refund review](https://developers.google.com/android-publisher/api-ref/rest/v3/orders/reviewrefund), and [subscription lifecycle](https://developer.android.com/google/play/billing/lifecycle/subscriptions).

## Privacy, legal text and private records

A commercial override layer supplies 48 corrected messages per locale across all 12 locales. The merged catalogue has 938 keys. Standalone and embedded privacy/terms text describes Google Play, technical diagnostics, authorised provider access, flagged-prompt retention and restricted recovery copies accurately. It removes promises of zero provider retention, no diagnostics, immediate deletion from every copy, guaranteed outage fallback stories and an obsolete 10-story pack. The monthly product is 30 stories; the starter product is 3 stories for 99p. Company name, Companies House number and support email remain explicit owner placeholders.

The absent, non-callable, false or merely truthy parental-gate cases now fail closed for deletion and in-app legal navigation. Server deletion still requires recent Firebase authentication and App Check. Public standalone legal/deletion pages remain hosted through a narrow literal allowlist, including their stylesheet and new catalogue dependencies.

Account deletion removes active profiles, stories, personal financial outboxes/retries and authentication records. It replaces purchase-token/order records with private minimal anti-replay barriers: no UID, raw purchase token, raw order, account identifier or child data. Those barriers cannot be claimed by a new account. Explicit Rules tests deny client read/write/delete access to orders, reconciliation, retries, provider actions and the non-personal global cursor. Deleted/missing accounts cannot be resurrected through credit recovery.

Google may retain flagged non-frontier prompts for up to 90 days under applicable terms; no project exemption was verified. [Google abuse monitoring](https://docs.cloud.google.com/gemini/platform/models/safety/abuse-monitoring). Restricted backups remain subject to their retention policies; [Firestore PITR](https://firebase.google.com/docs/firestore/pitr) can retain historical versions for 7 days. This update neither erases recovery protection nor certifies legal compliance. Published legal/business details and the final Data Safety answers need owner review before commerce.

## File-by-file engineering changes

| Files | Change |
| --- | --- |
| `config/story-budget.js`; `.env.example`, `deploy.env.example`, `local.env.example` | Uniform 5.5p writer/helper policy and shared £1.65 month |
| `services/story-cost-budget.js`; `server.js`; `scripts/test-helpers/active-story-pipeline.mjs` | Complete conservative preflight and actual pipeline/fixture bindings |
| `services/google-play-entitlements.js`, `google-play-billing.js`, `billing-recovery.js` | Confirmed order barriers, revocation, holds/recovery, pending-review retry and one-page voided API |
| `server.js`; `services/story-recovery.js` | Consumed-credit provenance, suppression/parked refunds, truthful job/archive dispositions and minimal deletion barriers |
| `services/commercial-billing-maintenance.js`; `services/internal-operations.js`; `infra/shelf/config.mjs`, `monitoring.mjs`; `scripts/shelf-preflight.mjs` | Private leased cursor, bounded executor, derived dry-run totals and future plan/alert; 130 planned jobs per environment, none applied |
| `public/privacy.html`, `terms.html`, `index.html`; `public/modules/commercial-legal-catalog.js`, `i18n.js` | Corrected 12-locale legal copy and 21 text-only embedded fallback nodes; HTML structure/attributes preserved |
| `public/modules/auth.js`; `public/app.js` | Exact-true parental gate, no redesign |
| `scripts/test-locales.mjs`; commercial, budget, billing, recovery, operations, security and CI tests | Actual-layer/source/transaction regression coverage, per-process demo database isolation with all original checks retained, and updated exact plan counts |
| `android/app/src/main/assets/public/` | Capacitor-synced exact public files and refreshed builtin hashes |
| `infra/shelf/README.md`; `SHELF-READY-HANDOVER.md`; this file | Current launch contract; previous 1p handover explicitly historical |

## Future guarded launch command and its real prerequisites

**Do not run this during the current lock.** The actual clock must be 26 January 2027 UTC or later. Resolve the story-budget conflict first, then obtain fresh official pricing, explicit reviewed cloud-cost approval and complete owner configuration outside the checkout.

Founder inputs are UK Ltd registration/company number, D-U-N-S, Revolut Business, Play developer registration, published support/legal details, active `monthly_subscription_599` and `starter_3_stories_099`, Play app-signing fingerprints and provider API permissions. Retain the existing encrypted upload key and its passwords separately; do not replace it.

The approved source must be a clean checkout. Supply an immutable reviewed container digest, reviewed Firebase CLI version, exact service/invoker/key configuration and genuine source-bound proof inputs. Then the repository command is:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"
node scripts/shelf-preflight.mjs --strict \
  --config /secure/shelf-owner.json --expected-commit "$APPROVED_SHA"

ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh \
  --apply --commerce --config /secure/shelf-owner.json \
  --expected-commit "$APPROVED_SHA" --output /tmp/shelf-cutover
```

The apply command validates source/config/commerce proofs; deploys Rules/indexes; applies Firebase security; provisions staging; runs its reviewed proof runner; deploys the same immutable image to production only after staging passes; runs production proof; then enables production server billing/RTDN after commerce validation. API edge is public with strict application Auth/App Check; worker remains private OIDC. Minimums stay 0. Partial failures stop progression and may leave already-applied resources. Backups/PITR are never modified.

The builtin proof runner checks health/readiness, Auth/App Check rejection and authenticated read-only access, private-worker OIDC boundaries and a fresh 64-shard queue snapshot. **It does not generate real stories or run every external drill automatically.** It needs genuine source-bound quality/locales, archive/recovery/restore, monitoring-delivery, measured-capacity and approved-model-capacity evidence. Commerce also needs real purchase/refund/restore, Play Integrity, RTDN, deletion-retention and signed-build proofs. No manually asserted pass substitutes for these artifacts.

A commerce-enabled signed Android build and its fresh source-bound commerce proof must exist **before** the `--commerce` invocation. Its existing workflow requires `enable_billing=true`, `expected_commit=<approved SHA>`, actual unlock date/budget approval, production URL, genuine Firebase configuration and existing signing secrets. That native build is separate from the backend command. The packages supplied with this handover keep billing and OTA disabled. Build success is not Play approval, live story proof or demonstrated four-million-user capacity.

Minimum instances 0 is not a whole-project £0 invoice guarantee. Existing PITR, retained backups and other resources may already incur costs. No new live spend was initiated here.

## Completed local verification

The final stable engineering source passed three independent full `npm test` rounds: **1,291/1,291 tests in each round**, with zero failures, cancellations, skips or TODOs. Every round executed all 19 original operations-emulator checks, including actual deletion, Rules and transaction paths. Full-development and production-only npm audits both reported zero vulnerabilities in all three rounds. Actionlint, all 23 static native release gates and whitespace checks also passed each round.

The actual merged locale reconstruction passed 98 checks across 12 locales and 938 keys. Capacitor synchronization completed, and Android source-asset parity passed for 74 public files. Existing adaptive artwork and licensed four-face OpenDyslexic fonts were preserved.

Earlier diagnostic harness/count failures were fixed. A later shared-demo cleanup encountered emulator transaction-lock timeouts after a superseded run. The harness now uses a fresh demo-project namespace per process on the same loopback emulator, without removing or mocking any original check. The final three rounds all passed with that repair. Earlier failed/superseded logs remain retained separately rather than being labelled successful.

The publication patch was scanned for secrets. The only initial finding was a fixed repeated hexadecimal test fixture, reviewed as non-secret. A narrowly scoped scanner exception covers that exact fixture declaration; the final scan found no credential leak. Neither passwords nor signing/cloud credentials were staged.

Exact-source GitHub build, signing, package-integrity and native-offline receipts are added to the downloadable handover after those checks finish. Current local tests are not live generated-story, Play purchase or cloud-capacity proofs.
