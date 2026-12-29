# Saint Angels Stories — shelf-ready handover

29 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`.

The code changes pass local verification, but **the requested successful 30-story flagship-Pro pipeline at approximately £0.65 per subscriber/month remains BLOCKED**. The retained complete-story output cap exceeds the configured £0.0215 envelope before input or helper costs. Every full-story request therefore rejects before a model call. No claim of professional live literary quality, commercial-launch readiness or proven four-million-user capacity is made.

**STRICT £0 SPEND LOCK. Do NOT deploy to staging or production.** No new live GCP deployment, Vertex call, SMS or payment operation was performed. Backups/PITR were not modified or deleted. Billing/RTDN remain false, minimum instances remain zero, and the existing UI, layout, icons and localization are unchanged.

## Pro model and budget decision

The configurable writer defaults to `GEMINI_MODEL=gemini-3.1-pro-preview`, with LOW thinking. Planning, critic, targeted repair and polish default to `GEMINI_HELPER_MODEL=gemini-3.5-flash-lite`, with MINIMAL thinking. Gemini 2.5 Pro retired on 20 October 2026; it is not used as a new Vertex fallback. The named 3.1 Pro Preview is a public-preview model. Project access, availability and quota were not live-tested. [1] [2]

Published global Standard pricing is $2/M input and $12/M combined response/reasoning output for 3.1 Pro Preview. The helper is $0.30/M input and $2.50/M output. The configured `AI_GBP_PER_USD=0.85` is an assumption, not a current FX quote or Google GBP invoice guarantee. [3]

The retained 4,096-token writer cap reserves **£0.0417792 for output alone** under that assumption. Even a 3,072-token output cap reserves £0.0313344. These are maximum-envelope calculations, not measured actual story charges. They exclude inputs, helpers and retries. £0.0215 multiplied by 30 is £0.645; £0.65/30 is approximately 2.1667p.

The software raises `STORY_BUDGET_INFEASIBLE` before planning or provider work. It does not silently shorten stories, reduce quality gates, substitute a non-Pro writer, or fabricate 30 successful stories. Gemini 3+ uses `thinkingLevel`, not deprecated `thinkingBudget`; `maxOutputTokens` is the hard combined thinking/final-output cap. [4]

`AI_PRICE_VALID_UNTIL=2027-01-26` fails closed at 00:00 UTC on that date. A new documented model/price review and an explicitly approved feasible budget policy are prerequisites to any future generation/deployment proof.

## Implementation and preserved safeguards

| Area | Current repository behavior |
| --- | --- |
| Shared cost allocation | Integer nanoGBP allocation is shared across planning, writer, critic, repair, polish and every retry. Every attempted call reserves its full input/output envelope before network dispatch. Unknown, missing, failed, rejected and interrupted usage is not free. Reservations are never released or reset by a story-credit refund. |
| Durable job/user ledger | Transactions fence the active worker lease, environment and previous job allocation. Private per-user UTC calendar-month documents cap allocations at £0.645. Each new attempt charges its current month; historical allocations remain in place. A job may span two months and fails closed beyond that. |
| Usage over-envelope | Awaited, idempotent reconciliation durably blocks the job and affected month even after cancellation, terminalization or worker replacement. Uncapped estimated liability is recorded separately from retained allocation. Deletion tombstones and missing records prevent personal-data resurrection. This is a software accounting control, not a provider invoice cap. |
| Token/cost telemetry | Scalar redacted records distinguish input, thinking, final output, unknown usage, allocation and estimated liability. Fixed budget error codes and trusted job IDs reach operator logs/private job records. Prompts, child names, provider prose and tokens are excluded from these records. |
| Input and model memory | A conservative byte-based estimate includes full contents, system instruction and response schema, plus 1,024 framing allowance, with a 32,768 ceiling. This is not a verified provider-tokenizer bound. Model context uses permanent Core Canon, the last three digests, an 800-character summary and bounded keyword/theme/recent-realm projections. Oversized canon fails closed rather than being truncated to pretend success. |
| Authoritative continuity | Durable five-chapter history, 1,200-character summary and complete canonical powers/items/visited realms/seeds are preserved. Only the model-input projection is shortened. Durable dream-keyword normalization remains uncapped; 1,000-keyword retention is tested. |
| Conditional polish | One targeted helper polish is selected when critic mean is at least 8 and below 9; mean at least 9 skips it. The original per-dimension critic minimum of 7 and local quality minimum of 8 remain. A 7.x mean that meets the original dimension gate retains that prior behavior. A polished draft must pass safety, complete length, locale, narrative and critic checks again. No delivery fallback is added. |
| Story contract | Target 800–1,000 locale-aware units; accepted complete range 750–1,050. Child hero, selected companions, exact Everlasting dream/role, accessibility rules, spaced paragraphs and story-specific sleepy endings remain protected. No unsafe or truncated draft is accepted. |
| Deployment defaults | Examples and the shelf planner use the shared Pro/helper/budget defaults. Billing/RTDN false, min instances zero, strict Auth/App Check, public API edge and private OIDC worker remain. Date, spending-authorization, exact-source and genuine-proof gates remain in place. |

The earlier queue, concurrency, recovery, billing-idempotency, migration, Firestore-index/security and release-pipeline repairs are retained. Process-local emergency spend tracking is telemetry/optional override; durable story/user ledgers enforce the new software allocations. Separate saved-story translation/profile-localization services and infrastructure costs are outside this per-story model envelope.

## Executed local verification

- Complete suite: **1,002/1,002 passed on each of three final runs**. Failures, cancellations, skips and TODOs were zero. All original 19 operations emulator checks ran every time.
- Real loopback Firestore concurrency: **512 simultaneous submissions**, 256 unique debits/jobs/intents, then 128 completions and 128 refunds, in every full pass. Tested duplicates did not double-debit or drop jobs. This is local concurrency evidence, not live global capacity proof.
- Cost regressions: **130 passing tests**, including all five modes and Nights 1–30 honestly asserting zero-call infeasibility. Tiny synthetic calls verify allocation, retry/cancellation, month rollover, retained unknown usage, durable overage blocking, idempotency and privacy. They are not full generated stories.
- Memory regressions: **42 passing tests**, including local Night 1–35 progression/projection and durable canon/history retention. No real Night 1–30 prose was generated.
- Locales: **98/98**, 937 keys across 12 languages, in each complete pass. Android asset parity: **73/73**. Capacitor sync passed; no UI/Android source changes followed it.
- Full and production dependency audits: **zero vulnerabilities** in three runs each. Workflow syntax and **23/23 native release gates** passed three times. Whitespace and publication-patch secret scanning passed.

Evidence is under `/home/ubuntu/shelf-ready/evidence/book-pipeline/`. Tests use demo emulators and explicit provider/model mocks. Actual price/tokenizer/GBP billing, live literary quality, Play acceptance and cloud throughput were not verified.

## Android delivery and private backup

Fresh exact-source debug APK, signed customer APK and release AAB are built through the existing public standard-Linux GitHub workflows after the verified commit is pushed. The delivered copy of this handover adds their exact run IDs, versions, sizes and hashes after build verification. Billing and OTA remain disabled in those artifacts.

**An APK rebuild does not deploy the backend or activate the new Pro pipeline on a phone.** The packages continue to use their configured existing service URLs. No new live service revision is claimed.

The regenerated private USB ZIP contains the exact tracked-source ZIP, verified Android artifacts, unchanged encrypted upload keystore, handover, checksum list and safe verification records. It excludes signing passwords, cloud credentials, Git history, dependencies and live database exports. Keystore passwords were not locally verified; preserve the existing passwords/alias separately. No replacement signing key is generated and no physical USB drive is written from this sandbox.

## Future cutover — currently blocked

Do not run a cloud apply command under the current lock. The previous one-time £3 permission is superseded. Before future cutover, resolve the Pro-envelope incompatibility, renew the model/pricing review, complete owner configuration and obtain explicit live-spend approval plus genuine exact-source staging/production proofs.

The guarded command remains:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"
ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh \
  --apply --commerce --config /secure/shelf-owner.json \
  --expected-commit "$APPROVED_SHA" --output /secure/shelf-cutover
```

This command is **not authorized now** and the current pipeline cannot supply a successful story proof at its configured budget. It uses a reviewed immutable prebuilt image, not Cloud Build. Without `--apply`, the script only writes a local plan. Without `--commerce`, billing remains disabled. `infra/shelf/README.md` documents the schema and proof/security gates. Failed gates stop progression; there is no atomic rollback guarantee.

UK Ltd, Revolut, legal/support details, Play products (`monthly_subscription_599=30`, `starter_3_stories_099=3`), app-signing fingerprints and provider permissions remain owner inputs. Real Auth/App Check/Play lifecycle, restore integrity, alert delivery, model quota/capacity and measured-load proofs remain unexecuted under the lock.

Voided/refunded/disputed-purchase reconciliation remains `policy_review_required`. An approved retention/clawback policy and its implementation are still launch gates. It would be incorrect to say that only business registration and a billing flag remain.

Existing PITR and retained backups were unchanged. They can already incur costs; min instances zero is not a whole-project £0 invoice guarantee.

## References

[1]: https://docs.cloud.google.com/vertex-ai/generative-ai/docs/models/gemini/2-5-pro "Google Gemini 2.5 Pro retirement"
[2]: https://docs.cloud.google.com/gemini/platform/models/gemini/3-1-pro "Google Gemini 3.1 Pro Preview model"
[3]: https://cloud.google.com/model-garden/pricing "Google Model Garden pricing"
[4]: https://docs.cloud.google.com/gemini/platform/models/capabilities/thinking "Google thinking and combined output token limits"
