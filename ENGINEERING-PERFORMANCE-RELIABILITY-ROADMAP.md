# Engineering performance and reliability roadmap

This roadmap lists the engineering work that can improve Saint Angels Stories. The order is intentional: protect user data and paid credits first, then make the story path fast and predictable, then improve release and long-term operations.

## Priority 0: protect the user journey

- Make every story request idempotent. Assign a request ID before generation, store its state in Firestore, and return the existing result when the phone repeats a request after a timeout.
- Reserve one story credit exactly once. Refund it automatically when generation fails, times out, or is rejected by the quality gate.
- Add a server-side state machine: `queued`, `generating`, `complete`, `failed`, `refunded`, and `expired`. Reject invalid state transitions.
- Add request and job timeouts at the API, Gemini, Cloud Run and client layers. Never leave a credit or spinner permanently stuck.
- Persist completed stories before responding to the client. The response should be recoverable through the job endpoint.
- Add retry budgets and exponential backoff only for transient Gemini and network errors. Do not retry authentication, validation, safety or payment errors.
- Make the app safe to resume after process death, network loss, screen rotation and device restart.

## Priority 1: reduce story-generation failures

- Validate and normalize the child profile before generation. Require a usable name, age range, language, interests and selected story mode.
- Build one canonical prompt payload so the API and client cannot disagree about the child, family members, language or story mode.
- Keep the structured JSON schema strict. Require exactly five sections, title, continuity summary and complete seed metadata.
- Use a deterministic preflight checklist for name presence, interests, word count, language, family participation, safety and bedtime ending.
- Keep the model self-check in the prompt, but treat local validation as authoritative.
- Send only the relevant recent-story summaries. Cap their count and length to control latency and input cost.
- Make quality feedback specific. Send failed checks such as missing interest or weak ending instead of a generic retry instruction.
- Use model settings that favour predictable structured output. Record temperature, model, token usage and completion reason for every generation.
- Detect truncation and malformed JSON before post-processing. Return a controlled failure or safe fallback without consuming a second model call unnecessarily.
- Maintain a local fallback story that is clearly marked internally and never silently presented as a fully personalized AI story if required personalization is missing.
- Add golden test cases for young children, older children, multiple interests, family stories, all supported languages and empty optional fields.

## Priority 1: make the Android app feel fast

- Show the first usable screen from local cached configuration without waiting for the API.
- Cache the authenticated user profile, child profiles, library index and language selection locally with a version number.
- Use skeleton states instead of blank screens. Every loading state needs a timeout and a recoverable error action.
- Debounce save actions and disable duplicate taps while a write is in progress.
- Optimistically update child-profile changes, then reconcile with Firestore and show a clear failure state if the write is rejected.
- Paginate or progressively load the story library instead of loading every story at startup.
- Compress and resize images before upload. Enforce file size, dimensions and MIME-type limits.
- Remove unused assets, duplicate fonts and oversized bundles. Measure APK and AAB size in CI.
- Avoid long work on the main thread. Move parsing, image processing and large local migrations off the UI thread.
- Add offline handling for profile viewing and saved stories. Queue safe writes and prevent duplicate replay.
- Ensure every screen handles small phones, large phones, system font scaling, dark mode settings and poor connectivity.

## Priority 1: harden the Express and Cloud Run API

- Use strict request schemas and reject unknown or oversized fields.
- Keep authentication mandatory for AI, library, profile, credit and admin routes.
- Apply per-user and per-IP rate limits, with stricter limits for generation and authentication attempts.
- Use bounded concurrency so one user cannot exhaust Cloud Run memory or Gemini quotas.
- Keep Cloud Run maximum instances and request timeouts aligned with the Gemini budget and Firestore capacity.
- Use compression for JSON responses and avoid returning full story libraries when a summary is enough.
- Add graceful shutdown so in-flight jobs finish or are marked recoverable before an instance exits.
- Validate all environment variables at startup and fail clearly for unsafe production configuration.
- Keep CORS restricted to the native Capacitor origins and never widen it for convenience.
- Use Helmet, secure headers, request size limits and consistent error responses that do not reveal secrets or stack traces.
- Separate user routes, billing routes and admin routes with explicit middleware and least-privilege checks.

## Priority 1: Firestore correctness and cost control

- Define a documented collection and field schema with ownership rules for every document.
- Enforce user ownership in Firestore rules. Do not rely only on the Express server for authorization.
- Use transactions for credits, subscription state, child-profile membership and story-library writes.
- Add composite indexes only for measured queries. Review unused indexes and large document fields.
- Keep stories in bounded documents and avoid unbounded arrays such as an ever-growing library on one user document.
- Store server timestamps and schema versions on user, child, credit and story records.
- Add migration code for future schema changes and test migrations against a copy of production-shaped data.
- Use TTL policies for temporary jobs, idempotency records and expired verification data.
- Monitor document reads, writes, storage, network egress and failed rules requests.
- Back up Firestore and regularly test restoration into a non-production project.

## Priority 1: security and child-safety engineering

- Keep Firebase and Gemini secrets only in managed secret storage. Never place them in the APK or repository.
- Verify Firebase App Check on sensitive routes and reject invalid or missing tokens where appropriate.
- Validate and sanitize names, interests, family text and custom ideas against prompt injection and unsafe content.
- Apply output safety checks before storage and display. Log only safe metadata, never child-sensitive story input.
- Minimize personal data. Store only what the feature needs and define deletion propagation across Firestore, logs, backups and payment records.
- Encrypt sensitive data in transit and use managed encryption at rest. Keep admin actions auditable.
- Require strong admin authentication, role checks, short sessions and reauthentication for destructive actions.
- Add abuse detection for account creation, generation volume, payment abuse and repeated invalid requests.
- Run dependency, secret, SAST and container scans on every pull request.
- Maintain an incident process covering credential rotation, data exposure, harmful output and service outage.

## Priority 1: observability and diagnosis

- Use a correlation ID across Android, Express, Cloud Run, Gemini, Firestore and Stripe events.
- Emit structured logs with route, user-safe request ID, latency, status, model, token counts and failure category.
- Never log passwords, API keys, access tokens, full child profiles or full story prompts.
- Track availability, p50/p95/p99 latency, generation success rate, first-attempt pass rate, retry rate, timeout rate and refund rate.
- Track story quality scores and failed quality dimensions without storing unnecessary personal content.
- Add alerts for elevated 5xx responses, authentication failures, credit mismatches, Firestore permission errors, Gemini quota errors and payment webhook failures.
- Add dashboards for Cloud Run instances, memory, CPU, cold starts, request concurrency and cost.
- Keep a redacted error-reporting path in the Android app with a user-visible support reference.

## Priority 2: testing and release quality

- Keep unit tests for validators, prompt construction, seed uniqueness, credit accounting, payment state and localization.
- Add API integration tests using Firebase emulators or a dedicated test project.
- Add contract tests between the Android client and every API response used by the app.
- Add end-to-end tests for registration, language selection, login, child creation, story generation, library loading, subscription state, account deletion and logout.
- Test offline mode, slow network, API timeout, expired token, duplicate tap, app restart and interrupted generation.
- Test all supported languages for translated labels, validation messages, compliance pages and generated-story language.
- Run Android lint, unit tests, instrumented tests, dependency scans and signed release builds in GitHub Actions.
- Verify the release AAB, application ID, signing certificate, Firebase package registration and Play manifest before upload.
- Use staged rollout, crash monitoring and a rollback plan. Do not distribute production builds by manually replacing APKs.

## Priority 2: payments and entitlement reliability

- Treat Stripe or Google Play webhooks as the source of truth for paid entitlement state.
- Verify webhook signatures, make webhook processing idempotent and store event IDs.
- Grant credits only after confirmed payment or verified subscription state.
- Handle refunds, chargebacks, cancellations, renewals, failed payments and grace periods explicitly.
- Keep subscription price, currency, interval and product identifiers in one validated configuration.
- Reconcile payment provider records with Firestore on a schedule and alert on mismatches.
- Prevent client-side price or credit manipulation.
- Keep a clear ledger of purchased, consumed, refunded and expired credits.

## Priority 2: maintainability and controlled change

- Keep business rules in small modules with one source of truth for story limits, languages, credits, prices and supported modes.
- Add TypeScript or runtime schemas at the highest-risk boundaries if the current JavaScript surface becomes difficult to maintain.
- Establish formatting, linting, import checks and no-warning CI gates.
- Require pull requests, focused diffs and review for security, billing, Firestore rules and AI prompt changes.
- Use feature flags for risky changes and remove flags after rollout.
- Keep staging and production configuration separate. Never test destructive flows against production data.
- Document deployment, rollback, secret rotation, backup restoration and emergency account suspension.
- Record architecture decisions so future changes do not reintroduce Dreamtalez, Bedtalez or obsolete branding.

## Recommended implementation order

1. Idempotency, credit accounting, job recovery and timeout handling.
2. Profile validation, strict story contract, local validators and generation telemetry.
3. Firestore rules, transactions, schema versioning and backup restoration tests.
4. Android caching, loading states, duplicate-tap protection and offline recovery.
5. Rate limits, App Check, secret validation, admin hardening and dependency scans.
6. Structured observability, dashboards and alerts.
7. End-to-end testing and failure-injection testing.
8. Billing reconciliation, staged Play rollout and documented rollback procedures.
