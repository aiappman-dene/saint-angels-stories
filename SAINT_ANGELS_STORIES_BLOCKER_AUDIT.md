# Saint Angels Stories blocker audit

**Repository:** `aiappman-dene/saint-angels-stories`  
**Branch:** `main`  
**Package:** `com.saintangelsstories.app`  
**Firebase/GCP project:** `saint-angels-stories`  
**Audit basis:** repository at commit `0070f5f`, current workflow source, prior live endpoint checks, and GitHub Actions runs `48204413908` and `48205625411`.

The app is not ready for a production Google Play release. The current Android CI build is failing, and the backend, Firestore authorization, privacy URL, purchase verification, and release controls still have production blockers. The previous debug build at commit `4cf0d36` passed, but the follow-up versioning commit introduced the current Gradle failure.

## Release blockers

### 1. Android CI is currently broken — P0

GitHub Actions run `48205625411` for commit `0070f5f` fails during Gradle configuration with `Value is null` at `android/app/build.gradle:32`. The failing expression is:

```groovy
versionCode (System.getenv("ANDROID_VERSION_CODE") ?: "1").toInteger()
```

The same workflow passed at commit `4cf0d36` before the automatic versioning change. The release pipeline cannot be trusted until the version expression is corrected and a fresh x86 build passes.

The earlier audit described this as a possible issue. It is now confirmed by the latest GitHub Actions run.

### 2. Cloud Run secrets are passed as plain deployment environment values — P0

The Cloud Run workflow now checks `GEMINI_API_KEY`, but it injects the key into the shell-built `ENV_VARS` string and passes it with `--set-env-vars`. Stripe secrets use the same path. This is not the required Secret Manager binding and exposes secret material to the deployed revision's ordinary environment configuration.

The deployment should use `--set-secrets` with Secret Manager versions, grant the Cloud Run runtime service account access to those secrets, and keep secret values out of command arguments and ordinary workflow output. The current workflow does not prove that a deployed revision has the required Gemini key. A failed or misconfigured deployment can start without usable story generation.

### 3. Firestore rules allow client control of entitlements — P0

Authenticated clients can write the complete `/users/{uid}` document. That document contains server-controlled billing and quota fields, including `isPremium`, `isSubscribed`, and `storiesRemaining`. A client can therefore alter access or quota state unless the server overwrites it immediately.

Client profile updates must be limited to explicitly safe fields. Billing, entitlement, quota, payment, and rate-limit fields must be writable only by trusted server code or protected by rules that reject client changes.

### 4. Google Play purchase verification is disabled — P0 for paid features

Cloud Run is configured with `GOOGLE_PLAY_BILLING_ENABLED=false`. The `/api/google-play/verify` route returns a not-ready response while billing is disabled. Paid Android subscriptions or one-off purchases cannot be released as working production features until server-side Google Play Developer API token verification is implemented, permissioned, and tested.

The safe current state is to keep purchase controls disabled. Enabling them before verification is implemented would allow an unverified purchase path.

### 5. Release signing continuity is not asserted — P0 for updates

The release workflow can sign an AAB from repository secrets, but it does not compare the signing certificate fingerprint with the certificate already registered for the Play app. A wrong keystore could create an AAB that cannot update the existing application.

CI must fail before building or uploading when the configured certificate does not match the known Play upload or app-signing arrangement. The keystore itself and its passwords must remain outside Git.

### 6. Privacy policy URL is not safely public for Play review — P0

`public/privacy.html` uses a parental gate. Google Play reviewers and users must be able to open the policy URL directly without completing an in-app parent flow. The production compliance endpoint should serve a standalone, public privacy-policy document while the in-app legal-link flow may retain its parental gate if that is a product requirement.

### 7. Cloud Run-hosted browser requests do not match production CORS — P1

Production CORS is limited to `https://localhost` and `capacitor://localhost`. That is appropriate for the native Capacitor wrapper, but the Cloud Run service also serves the frontend and its browser-origin API calls would use the Cloud Run origin. Those calls will fail CORS if the hosted UI remains reachable.

Either remove the hosted application surface and keep Cloud Run API-only, or explicitly support the one intended HTTPS frontend origin. Do not broaden CORS to arbitrary origins.

### 8. Release workflow does not publish to Google Play — P1

The Android release workflow builds and uploads an AAB artifact but stops there. It does not upload to an internal, closed, or production Play track and does not manage rollout. A human still has to download the artifact and complete Play Console work.

This is not a code failure, but it prevents an automated production release. It also means a successful workflow would not by itself make the app available to users.

## High-risk data and authentication issues

### Child and library writes can overwrite newer data — P1

Child profiles and story libraries use full-array read-modify-write operations. Two tabs, devices, or near-simultaneous saves can read the same old array and then overwrite each other's changes. Child deletion and profile changes can also write a stale library snapshot and erase newer stories.

Use stable child IDs, targeted document updates, and Firestore transactions or server-side merge operations for concurrent writes.

### App Check configuration is inconsistent — P1

The server always requires App Check on protected AI routes, while the client can return without a token when App Check is unavailable or not registered. That makes generation fail in local development and in any unregistered release configuration, even where the client appears to treat App Check as optional.

The release process needs a clear split between development and production. Production must register the Android app, supply the correct App Check provider configuration, and fail with a useful user-facing message when the token cannot be obtained.

### Firebase Auth readiness is reported before persistence is ready — P1

The exported `authReady` state is already resolved before the asynchronous Auth persistence setup completes. The first auth observer or route can therefore run before the requested persistence mode is active.

Return and await the actual initialization promise before loading the user profile or rendering authenticated screens.

### Signup profile creation can race the auth observer — P1

Signup calls `setDoc` without awaiting completion. The Auth observer can load the new user before the profile document exists, producing a temporary missing-profile state or an unnecessary error path.

Await profile creation and make the initial profile load retry or handle the creation order explicitly.

### Continuation state can be lost after a failed generation — P2

The app clears continuation data before story generation completes. A network, authentication, App Check, or Gemini failure can therefore remove the state needed to retry the continuation.

Clear it only after the generation succeeds, or retain it as a retryable pending request.

### Child names are used as Firestore map-path keys — P2

Names are used in dotted Firestore map paths for streak or series keys. Dots and other path characters can address nested fields or produce invalid and surprising document shapes.

Use generated child IDs and encode user-facing names only as values.

## Backend and operations issues

### Rate limiting and budget protection are instance-local — P1

The `/polish` limiter and emergency AI budget counter are stored in process memory. Cloud Run can run up to three instances, and each instance has its own counters. Limits can therefore be bypassed by distributing requests across instances, and counters reset when an instance restarts.

Use a shared store or a platform-level control for production-wide rate and spend limits. The current controls are useful as local safeguards but are not service-wide enforcement.

### Docker build context is too broad — P1

`Dockerfile` uses `COPY . .` and the repository has no `.dockerignore`. Local environment files, credential-like files, build artifacts, and unrelated audit artifacts can enter image layers if they exist in the build context.

Add a restrictive `.dockerignore` and explicitly copy only the runtime files required by the Cloud Run service.

### Health check is shallow — P2

`/health` confirms that the process responds, but it does not prove that Firestore, Gemini, App Check, payment configuration, or background job dependencies are ready. The deployment workflow can therefore report a healthy service while story generation or purchases remain unavailable.

Keep a cheap liveness endpoint and add a protected or diagnostic readiness check that tests required dependencies without exposing secrets.

### Deployment documentation is incomplete — P2

The manual Cloud Run command in `DEPLOY.md` documents `FIREBASE_PROJECT_ID` but omits `GCP_PROJECT_ID` in the environment list used by the command. The workflow and manual deployment instructions also differ in secret handling and App Check settings.

Make one deployment contract authoritative and keep the workflow and documentation aligned.

## User experience and compliance issues

### Native launcher icons are still default artwork — P1

The Android wrapper uses default Android/Capacitor launcher artwork rather than Saint Angels Stories artwork. This makes the installed production app look unfinished and weakens brand recognition in the launcher and Play listing.

Replace all density and adaptive icon assets, then verify the installed icon on representative Android launchers.

### Child hero imagery is not profile-specific — P2

The visible child hero uses gender-selected stock artwork. It does not represent the selected child beyond the name and gender choice. This is not a release blocker, but it limits the intended “the child is the hero” experience.

A later product iteration can add safe, parent-controlled appearance options or a consistent illustrated avatar system without collecting sensitive child imagery.

### Generation can appear frozen for several minutes — P1

Story generation can wait for a long polling window without a visible cancel action or clear progress state. A user can interpret this as a broken tab or failed login.

Show progress, expose cancellation, preserve retry state, and make timeout errors actionable.

### Accessibility controls are hidden from assistive technology — P1

Accessibility checkboxes use `display: none`. This can remove them from keyboard navigation and accessibility-tree interaction. The visible custom controls need an accessible input pattern with labels and focus states.

### Stale hidden hero and sibling stubs remain in the DOM — P2

Hidden “Hero series” and sibling elements remain disconnected from the active flow. They create maintenance and testing ambiguity and can be mistaken for unfinished features.

Remove them or wire them into a defined feature before the production UI freeze.

## Items that passed or are not current blockers

The following checks passed in the audited state or were not blockers in the current evidence:

- The package identity is `com.saintangelsstories.app`.
- The Firebase Android app is registered for that package.
- The current runtime configuration points to the Saint Angels Firebase client and Cloud Run URL.
- The previous x86 debug build at commit `4cf0d36` passed.
- `npm test` passes at commit `0070f5f`.
- Capacitor sync had passed before the versioning commit.
- The Cloud Run service, region, project ID, service account, and prior endpoint checks were recorded as `saint-angels-stories-api`, `europe-west2`, `saint-angels-stories`, `saint-angels-stories-api@saint-angels-stories.iam.gserviceaccount.com`, and HTTP 200 for `/health`, `/privacy-policy`, and `/delete-account`.
- No active Bedtalez or Dreamtalez branding was found in the active `public/` source during the audit.
- The obsolete Bedtalez GitHub target redirects to the correct Saint Angels Stories repository, so it must not be treated as a separate repository for deletion.

## Required order before production release

1. Fix `versionCode` and `versionName`, then obtain a passing x86 debug and release build.
2. Bind Gemini and Stripe secrets through Secret Manager and verify the deployed revision.
3. Lock Firestore entitlement fields and add concurrent-safe child and library writes.
4. Publish an ungated public privacy-policy URL.
5. Confirm the Play signing certificate and add a CI fingerprint assertion.
6. Decide whether the service is API-only or supports one named web origin, then align CORS and deployment documentation.
7. Keep purchases disabled until Google Play token verification is live and tested.
8. Replace launcher assets and complete the accessibility, progress, and error-state fixes.
9. Run authenticated native-app smoke tests for login, child creation, skip-child flow, Family Stories, library persistence, generation, account deletion, and legal pages.
10. Upload the signed AAB to Play Console and complete internal or closed testing before production rollout.

## References

[1]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/android/app/build.gradle "Android Gradle configuration"
[2]: https://github.com/aiappman-dene/saint-angels-stories/actions/runs/48205625411 "Failed Android debug build for commit 0070f5f"
[3]: https://github.com/aiappman-dene/saint-angels-stories/actions/runs/48204413908 "Successful Android debug build for commit 4cf0d36"
[4]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/.github/workflows/cloud-run-deploy.yml "Cloud Run deployment workflow"
[5]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/firestore.rules "Firestore security rules"
[6]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/server.js "Express Cloud Run API"
[7]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/Dockerfile "Cloud Run Dockerfile"
[8]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/public/privacy.html "Privacy policy page"
[9]: https://github.com/aiappman-dene/saint-angels-stories/blob/main/DEPLOY.md "Deployment documentation"
