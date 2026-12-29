# Saint Angels Stories — shelf-ready handover

29 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`.

The repository repairs below pass local verification. No new live GCP deployment, model call, SMS or payment operation was performed. Billing/RTDN remain disabled, minimum instances remain zero, and the existing UI design and icons are unchanged. Live four-million-user capacity is not proven.

## Code blockers addressed

| Audit area | Implemented repository change |
| --- | --- |
| Production queue and dispatch | Guarded provisioning for both environments; asynchronous durable dispatch; pooled bounded RPCs; deterministic task names and optional 1–64 queue shards. Conservative defaults remain unchanged. |
| Cloud Run and model pressure | API/worker concurrency and timeouts align with actual generation slots and deadlines. Model calls use pooled clients, bounded retries, exponential backoff and propagated cancellation. Gemini 3.5 Flash and quality 8/critic 7 gates remain. |
| Firestore burst/query bounds | Hash-sharded recovery/indexes; sequential-field index exemptions; finite SDK RPC budgets and transaction retries; bounded scans and per-user admission limits. |
| Debit, failures and recovery | Transactional credit intents, idempotent refunds, durable accepted checkpoints, terminal archives and controlled replay. Guarded Scheduler/IAM code replaces reliance on idle-instance timers. |
| Play lifecycle | Isolated staging balances; direct/RTDN deduplication; renewal/grace/cancel handling; durable provider/RTDN outboxes with leases, backoff and review alerts. Account deletion stops renewal first or fails closed. |
| Legacy billing records | Finite provenance-checked migrations preserve attempts, leases and evidence. Unknown owners/environments are quarantined, never invented. Both recovery executors drain before returning failure. |
| Security and operations | Server-owned canonical memory; protected thread controls; private billing documents; bounded input validation; strict signature/claims verification; source-controlled App Check/key restrictions, alerts and queue-snapshot freshness. |
| Release pipeline | Demo-emulator tooling, strict CI gates, immutable Android version allocation and preserved upload-certificate checks. Future commerce builds require date, budget and exact-source authorization. |

## Executed verification

- Complete suite: **816/816 passed on each of three final runs**; failures, cancellations, skips and TODOs all zero. All original 19 operations emulator checks ran each time.
- Real loopback Firestore stress: **512 simultaneous submissions**, 256 unique debits/jobs/intents, then 128 completions and 128 refunds. Tested duplicates did not double-debit or drop jobs. This ran in each complete pass.
- Locale regression: **98/98**, 937 keys across 12 languages, in every complete pass. Android parity: **73/73**; Capacitor sync passed. Rendered local language-switch and saved-translation checks passed in all 12 languages.
- Full and production dependency audits: zero vulnerabilities in three runs each. Workflow syntax, whitespace and **23/23** native release gates passed three times. The staged publication patch scan found no secrets.

These checks use demo emulators and synthetic provider/model boundaries. They do not establish live literary quality, real Night 1–30 prose, Play acceptance or global throughput.

## Future deployment and billing command

After **26 January 2027 UTC**, explicit cost approval, a clean approved checkout and complete owner config, use:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"
ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh \
  --apply --commerce --config /secure/shelf-owner.json \
  --expected-commit "$APPROVED_SHA" --output /secure/shelf-cutover
```

This applies Rules/indexes and security configuration, provisions staging, requires fresh staging proof, deploys production, requires fresh production proof, then permits server billing/RTDN activation. It uses a reviewed prebuilt immutable image, not Cloud Build. Without `--apply`, it only writes a local plan. Without `--commerce`, billing stays disabled.

The config must already contain real owner/legal/Play inputs, approved resource bounds, immutable image digest and genuine source-bound proofs. `infra/shelf/README.md` documents the exact schema, token files, migration commands and all proof requirements. Failed gates stop progression; this is not an atomic rollback system.

Native commerce is a separate signed build after approval:

```bash
test "$(gh api repos/aiappman-dene/saint-angels-stories/git/ref/heads/main --jq .object.sha)" = "$APPROVED_SHA" && \
  gh workflow run android-release.yml --repo aiappman-dene/saint-angels-stories \
    --ref main -f expected_commit="$APPROVED_SHA" -f enable_billing=true
```

The newly delivered shelf artifacts keep billing and OTA disabled. They do not deploy the new backend; protected controls require the matching future server release.

## Remaining launch gates

UK Ltd, Revolut, legal/support details, Play Console products (`monthly_subscription_599=30`, `starter_3_stories_099=3`), app-signing fingerprints and provider permissions remain owner inputs. Real Auth/App Check/Play lifecycle, restore integrity, alert delivery, model quota/capacity and measured-load proofs remain unexecuted under the spend lock.

Voided/refunded/disputed-purchase financial reconciliation deliberately remains `policy_review_required`. An approved retention/clawback policy and its resulting reconciliation behavior are still required; complete unattended handling of those cases is not claimed. It would be incorrect to say that only business registration and a billing flag remain.

Existing PITR and retained backups were not changed or deleted. They can already incur costs, so this work's no-new-live-GCP-spend boundary is not a whole-project £0 bill guarantee.
