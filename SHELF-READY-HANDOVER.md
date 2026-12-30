# Saint Angels Stories — cohesive adventure handover

30 December 2026 UTC. Repository: `aiappman-dene/saint-angels-stories`, branch `main`. This focused repair preserves exact custom dream text, derives dynamic custom worlds, adds Dreambrain starter ideas and wires the Everlasting Story Inspire Me control. The active shared policy is `2026-12-30-cohesive-v2`. The private release receipt records the final commit, actual offline results and inspected Android package hashes.

## Latest directive completion — offline source update

The latest offline patch adds exact custom-dream preservation, dream-derived dynamic worlds, three connected route stops, causal progression rules, `generateDreamIdea(random)`, and the Everlasting Story Inspire Me control. The requested custom dreams—Ancient Egypt, above the clouds, crystal rangers and a living jungle—are covered by the strict offline continuity test. Targeted Dreambrain/pipeline tests passed 17/17. The single full `npm test` execution completed 1,517 passing tests and 21 skipped with no test-case failures; its initial nonzero exit was solely the expected Android asset-parity mismatch for changed web assets, which was resolved with `npx cap sync android`; the standalone parity check passed for all 76 public assets. No live Vertex/GCP operation, deployment, billing/RTDN change, or GitHub Actions wait occurred.

## Adventure policy

The catalogue contains 400 authored combinations across five categories. These are blueprints, not 400 prewritten stories. Each selected adventure binds one primary world to a connected journey, a specific goal, compatible opposition, a consequential reversal and an earned victory. Related interests serve one plot: pirates and dinosaurs become a voyage to a living lost island, not a collection of props in a theatre. A custom dream remains the main plot driver; unsupported shared-vault vocabulary does not disable a private custom story.

Planning, writing, repair, literary polish and the independent critic use the same selected-world contract. Empty-room household-object manipulation cannot replace travel, tension or heroic action. World-native speaking characters need an introduced role and motive; they do not become unrequested siblings or solve the child's quest. Parent exclusions and explicit solo requests remain stronger than cast suggestions. Historical/scientific anchors carry source URLs; legends are distinguished from established history. The requested arc is approximately 75% adventure and 25% triumphant bedtime landing. Exact age, gentleness and sensory preferences override intensity; the child makes the decisive choices.

Everlasting chapters fulfil the previous doorway and advance a connected expedition, rather than replacing the established world with a model-invented setting. They resolve tonight's quest, reveal a specific safe next-night discovery before the approximately 200-word calm landing, and finish at rest. New nightly wishes can expand the adventure without erasing permanent Core Canon. Hooks, world and supporting-character continuity survive persistence and reload; full memory stays separate from bounded model context. Missing real hooks fail validation rather than receiving a generic hardcoded ending.

## Private global recycling

`services/global-dream-vault.js` writes only canonical closed-vocabulary categories/tags, their SHA-256 concept ID, verified-policy flag and popularity/reuse counts. No raw dream, name, parent UID, location, device detail or job identifier belongs in a shared document. Job idempotency markers stay in private job records. Both request consent and the current owner's saved anonymous-theme consent are required before recycling.

The initial closed vocabulary recognises English themes. Unknown words, unsupported languages, identifier syntax, unsafe text and malformed documents are skipped for global recycling; private custom-story generation remains available. This conservative projection does not claim to understand every possible dream. Extend the authored taxonomy to add safe shared concepts. Backend reads are bounded and revalidated; client-supplied vault data is overwritten. Only a selected accepted recycled concept receives reuse accounting. Optional vault failures do not discard an accepted story.

Source Firestore rules deny direct client reads and writes to `global_dream_vault`; owner isolation remains intact. These source rules are not deployed during this task.

## Unchanged safeguards and costs

The requested frontend change is limited to the Everlasting Story input control; existing layout, CSS, navigation, icons and the twelve language dictionaries otherwise remain unchanged. Firebase Auth/App Check, private worker OIDC, credit/refund protection and quality gates remain. Complete stories target 800–1,000 locale-aware units and accept 750–1,050. Local quality must pass at 8/10; every critic dimension must reach 7/10. Conditional polish remains one bounded pass.

The writer remains `gemini-3.5-flash`; helpers remain `gemini-3.5-flash-lite`. Output caps, retry ceilings and the 32,768 conservative input envelope are unchanged. The 10p/story and £3/shared UTC-month settings are warning targets, not guaranteed maximum spend. Existing PITR/backups can incur charges independently of minimum Cloud Run instances.

## Live backend status

No Cloud Run deployment, live Vertex generation, billing activation, SMS test or backup/PITR change is authorised or performed for this upgrade. Billing/RTDN remain false and deployment configurations retain minimum instances 0. The previously observed production source is `54e6f61e9073bf1f6daa8a4fd7ad8811ef926eaf`, API revision `saint-angels-stories-api-00046-vbx` and worker revision `saint-angels-stories-worker-00026-28h`. It has not been refreshed by these source changes.

Installing the new APK updates the app-side engine, not the Cloud Run writer. Phone-generated stories continue to use the deployed backend policy until a separately authorised backend cutover. This task's tests are offline/mocked, including Night 1–36 state and hook progression; they are not live literary-quality or global-load proof. The earlier one-off live story exception was already used before this upgrade and left 2 bonus test credits at that time. No additional credits or account checks are performed here.

## Android and USB backup

Build customerDebug separately with the existing registered private debug token and upload certificate. Build customerRelease APK/AAB in a separate invocation without that token. Release uses Play Integrity and excludes the debug secret, provider and library. Keep the Debug APK and USB archive private: the APK contains an extractable development credential. The encrypted upload-key backup is unchanged; preserve its passwords and alias separately.

The updated private archive includes the exact tracked source ZIP, Debug APK, release APK/AAB, encrypted upload key, handovers, safe verification receipt and checksums. It excludes standalone debug tokens, encryption keys, passwords, private account data, cloud credentials, Git history, dependencies and live database exports. Previous packages are retained. Copy the downloaded ZIP to a physical USB yourself.

## Future authorised cutover

After the lock expires, renew the model/price review and supply explicit live-spend approval plus complete reviewed owner configuration. The existing guarded command is:

```bash
APPROVED_SHA="$(git rev-parse HEAD)"; ALLOW_BILLABLE_CLOUD_OPERATIONS=true bash scripts/deploy-shelf-ready.sh --apply --commerce --config /secure/shelf-owner.json --expected-commit "$APPROVED_SHA" --output /tmp/shelf-cutover
```

Do not execute it now. Without `--apply`, it creates only a plan; without `--commerce`, billing/RTDN remain false. The owner schema is documented in `infra/shelf/README.md`. The command requires immutable source/image and genuine staging/production proofs before advancing; it does not upload to Google Play or guarantee rollback.

Founder inputs remain UK Ltd/legal details, D-U-N-S, Revolut Business, Google Play Console, `monthly_subscription_599` and `starter_3_stories_099`, Play signing/Integrity registration and backend developer API permissions. Commercial release also requires genuine provider, purchase/recovery, restore, monitoring and measured-capacity evidence. Offline test success is not a claim of commercial or four-million-user readiness.
