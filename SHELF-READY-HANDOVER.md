# Saint Angels Stories — shelf-ready handover

> Historical one-penny policy record. The current 5.5p commercial policy, verification and launch requirements are in [COMMERCIAL-SHELF-READY-HANDOVER.md](COMMERCIAL-SHELF-READY-HANDOVER.md). Figures and status below describe the earlier policy, not the current build.

29 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`.

The Flash model/budget update passes local verification. **The requested 30 accepted full stories with zero budget blocks at £0.30 per user/month remains BLOCKED.** The complete-story writer output envelope alone exceeds £0.01. Every full-story request therefore rejects before a model call. No professional live literary-quality, commercial-launch or four-million-user capacity sign-off is given.

**STRICT £0 LIVE SPEND LOCK. Do NOT deploy to staging or production.** No new live GCP deployment, Vertex call, SMS or payment operation was performed. Backups/PITR were not changed or deleted. Billing/RTDN remain false and minimum instances remain zero. Existing UI, layouts, icons and localization are unchanged.

## Flash model and budget policy

The shared writer default is `GEMINI_MODEL=gemini-3.5-flash`, using structured LOW thinking and native response schemas. Planning, critic, targeted repair and polish retain `GEMINI_HELPER_MODEL=gemini-3.5-flash-lite` with MINIMAL thinking. The writer preflight requires the priced Flash tier; it does not fall back to Pro or an unpriced model. Project model access, availability and quota were not live-tested. [1]

Published global Standard Flash pricing is $1.50/M input and $9/M combined response/reasoning output. Flash-Lite helper pricing is $0.30/M input and $2.50/M output. `AI_GBP_PER_USD=0.85` is a configuration assumption, not a market FX quote or Google GBP invoice guarantee. [2]

The per-story ceiling is `AI_STORY_MAX_GBP=0.01`. The shared 30-story monthly ceiling is exactly 300,000,000 nanoGBP (£0.30). Historical allocations remain charged; changing the policy does not reset the job or monthly ledger.

| Selected output envelope | Estimated GBP at configured FX, before input costs |
| --- | ---: |
| Writer: retained 4,096 combined tokens | £0.0313344 |
| Hypothetical writer: 3,072 combined tokens | £0.0235008 |
| Thirty retained writer envelopes | £0.940032 |
| Planning + writer + critic + one polish + recritic | £0.0525674 per story |

The selected five-stage chain uses output caps of 4,096 / 4,096 / 900 / 4,096 / 900. At the full 32,768-input cap for each call, its envelope is £0.12776996 per story. Three transport attempts for every stage would reserve £0.38330988 per story. These are envelope calculations for that chain, not measured story charges or every possible repair path.

The software raises `STORY_BUDGET_INFEASIBLE` before planning, memory-provider or generation work. It does not shorten stories, weaken safety or quality, or label tiny accounting fixtures as complete affordable stories. Gemini 3.5 uses `thinkingLevel`; deprecated `thinkingBudget` is not substituted. `maxOutputTokens` is the combined thinking/final-output hard cap. [1] [3]

`AI_PRICE_VALID_UNTIL=2027-01-26` fails closed at 00:00 UTC on that date. A renewed price/model review and an approved feasible budget policy are prerequisites to future generation or deployment proof.

## Implementation and retained safeguards

| Area | Current repository behavior |
| --- | --- |
| Shared cost allocation | Integer nanoGBP is shared across planning, writer, critic, repair, polish and retries. Each attempt reserves its full input/output envelope before network dispatch. Failed, missing, unknown or interrupted usage remains charged. A story-credit refund never releases provider allocation. |
| Durable job/user ledger | Transactions fence the active worker lease, environment and prior allocation. Private per-user UTC calendar-month documents cap allocation at £0.30. Each new attempt charges its current month. Historical allocations persist; jobs fail closed beyond two months. |
| Usage over-envelope | Awaited, idempotent reconciliation blocks the job and affected month even after cancellation, terminalization or worker replacement. Uncapped estimated liability is separate from retained allocation. Deletion tombstones and missing records prevent personal-data resurrection. This is software accounting, not a provider invoice cap. |
| Private telemetry | Redacted scalars distinguish input, thinking, final output, unknown usage, allocation and estimated liability. Fixed budget error codes and trusted job IDs reach private job records/operator logs. Child names, prompts, provider prose and credentials are excluded. |
| Input/model memory | A conservative byte-based estimate covers contents, system instruction, schema and a 1,024 framing allowance, with a 32,768 ceiling. It is not a verified provider-tokenizer bound. Model context retains permanent Core Canon, the last three digests, an 800-character summary and bounded keyword/theme/realm projections. Oversized canon fails closed. |
| Authoritative continuity | Durable five-chapter history, a 1,200-character summary and complete canonical powers/items/visited realms/seeds remain. Only model-input projection is shortened. Durable dream keywords remain uncapped; 1,000-keyword retention is tested. |
| Conditional literary polish | Critic mean ≥8 and <9 selects exactly one targeted helper polish; mean ≥9 skips it. Original critic dimension minimum 7 and local quality minimum 8 remain. A 7.x mean satisfying the prior dimension gate retains its previous behavior. Polished prose must pass safety, complete length, locale, narrative and critic checks again. |
| Story contract | Target 800–1,000 locale-aware units; complete accepted range 750–1,050. Child hero, selected companions, exact Everlasting dream/role, accessibility, spaced paragraphs and story-specific sleepy endings remain. No unsafe, truncated or procedural delivery fallback is added. |
| Deployment defaults | Examples and shelf planner use shared Flash/helper/budget defaults. Billing/RTDN false, min instances zero, strict Auth/App Check, public API edge and private OIDC worker remain. Date, spend-authorization, exact-source and genuine-proof gates are retained. |

Earlier queue, concurrency, recovery, billing-idempotency, migration, Firestore-index/security and release-pipeline repairs are retained. Process-local emergency spend tracking is telemetry/optional override; durable ledgers enforce story/user allocations. Saved-story translation, profile localization and infrastructure costs are outside this per-story envelope.

## Executed offline verification

- Complete suite: **1,005/1,005 passed in each of three final runs**. Failures, cancellations, skips and TODOs were zero. All original 19 operations emulator checks ran each time.
- Loopback Firestore concurrency: **512 simultaneous submissions**, 256 unique debits/jobs/intents, then 128 completions and 128 refunds, in each full pass. Tested duplicates did not double-debit or drop jobs. This is local concurrency evidence, not live global load proof.
- Cost regressions: **133 passing tests**. All five actual modes and Everlasting Nights 1–30 assert the real preflight blocker with zero SDK/provider calls. Tiny synthetic successes and 30 accounting records test durable allocation, not generated or affordable full stories.
- Memory regressions: **42 passing tests**, including local Night 1–35 projection/progression and durable canon/history retention. No live Night 1–30 prose was generated.
- Locales: **98/98**, 937 keys across 12 languages, in every complete run. Android asset parity: **73/73**. Capacitor sync passed; no UI/Android source changes followed it.
- Full and production dependency audits: **zero vulnerabilities in three runs each**. Workflow syntax and **23/23 native release gates** passed three times. Whitespace and publication-patch secret scanning are required before the commit is pushed.
- Independent read-only review found no new actionable P1/P2 defect in the scoped Flash policy diff and independently confirmed the pricing blocker.

Current evidence: `/home/ubuntu/shelf-ready/evidence/flash-policy/`. Earlier evidence/archives are preserved. Tests use demo emulators and explicit provider/model mocks. Actual GBP/tokenizer billing, live literary quality, Play acceptance and cloud throughput were not verified.

## Android delivery and private backup

Fresh exact-source debug APK, signed customer APK and release AAB are built with the existing public standard-Linux GitHub workflows after this verified commit is pushed. The delivered handover adds their run IDs, versions, sizes and hashes after artifact verification. Billing and OTA remain disabled.

**Rebuilding an APK does not deploy the backend or activate the new Flash pipeline on a phone.** Packages retain their configured existing service URLs. No new live service revision is claimed.

The private USB ZIP contains tracked source, verified Android packages, the unchanged encrypted upload keystore, handover, checksum list and safe verification records. Signing passwords, cloud credentials, Git history, dependencies and live database exports are excluded. Keystore passwords were not locally verified; preserve the existing passwords/alias separately. No replacement signing key is generated and no physical USB drive is written from this sandbox.

## Future cutover — blocked and not authorized now

The previous one-time £3 permission is superseded. Before a cloud apply, resolve the Flash-budget incompatibility, renew the model/price review, complete owner configuration and obtain explicit live-spend approval plus genuine exact-source staging/production proofs.

The guarded command remains:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"
ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh \
  --apply --commerce --config /secure/shelf-owner.json \
  --expected-commit "$APPROVED_SHA" --output /secure/shelf-cutover
```

This command is **not authorized now**. It uses a reviewed immutable prebuilt image, not Cloud Build. Without `--apply`, the script only writes a local plan. Without `--commerce`, billing remains disabled. `infra/shelf/README.md` documents the schema and proof/security gates. Failed gates stop progression; no atomic rollback is guaranteed.

UK Ltd, Revolut, legal/support details, Play products (`monthly_subscription_599=30`, `starter_3_stories_099=3`), app-signing fingerprints and provider permissions remain owner inputs. Real Auth/App Check/Play lifecycle, restore integrity, alert delivery, quota/capacity and measured-load proofs remain unexecuted under the lock.

Voided/refunded/disputed-purchase reconciliation remains `policy_review_required`. An approved retention/clawback policy and implementation are still launch gates. Only business registration and a billing flag do not complete launch readiness.

Existing PITR and retained backups were unchanged. They may already incur charges; min instances zero is not a whole-project £0 invoice guarantee.

## References

[1]: https://docs.cloud.google.com/gemini/platform/models/guides/gemini-3-5-flash "Google Gemini 3.5 Flash model and thinking configuration"
[2]: https://cloud.google.com/model-garden/pricing "Google Model Garden pricing"
[3]: https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking "Google thinking and combined output-token limits"
