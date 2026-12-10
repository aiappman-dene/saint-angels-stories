# Saint Angels Stories — Professional production-readiness report

**Assessment date:** 5 December 2026  
**Repository:** `aiappman-dene/saint-angels-stories`  
**Branch:** `main`  
**Assessed application:** Capacitor Android app with Node/Express backend, Firebase, Gemini, Firestore, Google Play Billing hooks, and Cloud Run target

## Executive conclusion

Saint Angels Stories is **not yet a fully working professional production app or Google Play release**. The source repository and Cloud Build integration are in place, but the application is still at the **pre-release integration stage**.

The most important progress is now complete:

- The correct GitHub repository is `aiappman-dene/saint-angels-stories`.
- The Cloud Build 2nd-generation host connection is enabled.
- Connection name: `github-saint-angels-stories`.
- Region: `europe-west2`.
- Provider auth account: `aiappman-dene`.
- Only `aiappman-dene/saint-angels-stories` is linked.
- The linked Cloud Build repository resource is `aiappman-dene-saint-angels-stories`.
- No duplicate repository, trigger, Cloud Run deployment, VM, Gemini API key, or billing change was created.

Cloud Build being enabled means Google Cloud can authenticate to and read the selected GitHub repository for Cloud Build operations. It does **not** mean the backend is deployed, the Android app is signed, billing is live, or the app is ready for Play production.

A realistic planning estimate remains:

- **Approximately 1–2 focused weeks** to reach a credible closed-testing build, assuming required Google/Firebase/Play access and product decisions are available.
- **At least 14 continuous days** of closed testing if the new personal-developer-account testing rule applies.
- **Approximately 3–5 weeks total** to a realistic public launch, including production-access review and Play review. This is an estimate, not a Google guarantee.

## What is already in place

### Repository and source control

- Correct repository and branch are established.
- Android/Capacitor compliance work was committed in `1f8ee0b` and pushed to `main`.
- The application uses vanilla JavaScript ES modules, Express/Node.js, Capacitor Android, Firebase integrations, Gemini, Firestore, and payment-verification hooks.
- Existing automated tests passed for the scene payload builder and Gemini structured fallback behavior.

### Android platform baseline

- Capacitor Android project exists.
- `compileSdk` and `targetSdk` are set to 36.
- Capacitor lifecycle, keep-awake, offline-library, parental-gate, safe-area, and compliance hooks have been added.
- Release signing is conditionally configured to use `android/keystore.properties` when supplied.

### Backend and security implementation hooks

The codebase contains implementation routes and checks for:

- Health checks.
- Authenticated story generation.
- Firebase App Check enforcement on protected story routes.
- Account deletion.
- Google Play purchase verification.
- Firebase Admin and Firestore access.
- Gemini structured generation and local fallback behavior.
- CORS and production preflight checks.
- Rate limiting and security headers.

These are code-level capabilities. They are not evidence that the complete production systems have been deployed or tested end to end.

## Critical blockers before professional launch

### 1. No confirmed production Cloud Run service

`public/runtime-config.js` still contains the placeholder:

```js
window.API_BASE_URL = "https://cloud-run-service.invalid";
```

There is no confirmed live Cloud Run service URL, deployment revision, production `/health` response, production log evidence, or end-to-end request from the Android app.

Required completion:

- Choose the final Google Cloud project and Cloud Run service name.
- Deploy the backend from `main` using a controlled build path.
- Configure the production API URL in the Android/web build.
- Confirm `/health` returns healthy JSON over HTTPS.
- Confirm startup logs show valid Gemini, Firebase, CORS, and security configuration.
- Test login, child-profile creation, story generation, error handling, and account deletion against the real service.

Do not describe Cloud Run as deployed until a real service URL and successful health check are recorded.

### 2. Final Android identity has not been decided and applied

The Android package remains:

```text
com.bedtalez.app
```

The Android Gradle namespace and application ID still use the Bedtalez identity. This is a release-blocking decision because the package name is the Play application identity. Changing it after a Play release creates a different application rather than a simple rename.

Required completion:

- Choose the final package ID deliberately.
- Apply it consistently to `capacitor.config.json`, Gradle, manifests, Firebase Android registration, App Check, asset links, Play Billing verification, and Play Console.
- Remove remaining Bedtalez names from technical identifiers, generated assets, documentation, support/privacy contacts, cache keys, and billing defaults.
- Regenerate Android assets after the identity decision.

Do not upload an AAB until this identity is final.

### 3. Production Firebase configuration is missing or unverified

The assessed workspace does not contain a confirmed production Android Firebase configuration. `android/app/google-services.json` is absent from the assessed environment and must remain out of Git history.

Required completion:

- Confirm the final Firebase project.
- Register the final Android package ID.
- Add the release certificate SHA-256 fingerprint.
- Obtain `google-services.json` securely.
- Configure Firebase Auth, Firestore, App Check, Crashlytics, and any required indexes/rules.
- Verify native Firebase Auth behavior inside the Capacitor WebView.
- Test App Check acceptance for valid app requests and rejection of invalid/non-attested requests.

### 4. Release signing is not ready

No confirmed release keystore, keystore properties, or signed release bundle exists in the assessed environment.

Required completion:

- Generate the release keystore once.
- Back it up in an encrypted password manager/vault and a separate encrypted backup.
- Never commit the keystore, passwords, or `google-services.json`.
- Configure `android/keystore.properties` only through a secure build environment.
- Record the release SHA-256 fingerprint.
- Enable and verify Google Play App Signing.
- Produce and archive the signed AAB plus build metadata.

Losing the signing material can permanently complicate updates to the Play app.

### 5. Android builds have not been proven in a complete SDK environment

The sandbox previously lacked a configured Android SDK. The repository scripts exist, but a real build machine or Cloud Build worker still needs Java, Android SDK/API 36, build tools, Gradle dependencies, Firebase configuration, and release signing secrets.

Required acceptance tests:

```bash
npm test
npm run android:apk
npm run android:aab
```

The final AAB must be built with the real API URL, final package ID, Firebase configuration, and release signing credentials. A passing JavaScript test suite alone is not sufficient.

### 6. Google Play Billing is not production-enabled or proven

The backend contains a Google Play verification contract, but production entitlement behavior has not been confirmed. The Android digital-content purchase path must use Google Play Billing for the intended Play distribution.

Required completion:

- Decide product IDs, prices, regions, trial behavior, renewals, cancellation, grace periods, refunds, and entitlement rules.
- Configure subscriptions/in-app products in Play Console.
- Give the Cloud Run runtime identity the minimum required Google Play Developer API access.
- Implement and test purchase-token verification, acknowledgement, duplicate-token handling, expiration, refunds, revoked purchases, and replay protection.
- Ensure premium access is granted only from server-verified entitlement state.
- Keep Stripe as legacy compatibility only unless a separate policy/product decision confirms its use for the exact flow.
- Never claim a purchase succeeded until Google Play verification succeeds.

### 7. Account deletion, privacy, child safety, and Data Safety are incomplete operationally

The code contains account-deletion capability, but launch readiness requires a complete user-facing and public process.

Required completion:

- Provide an obvious in-app account/data deletion route.
- Apply the parental gate where required before deletion, purchases, or legal/account actions.
- Publish a public deletion web resource or documented deletion request route.
- Replace all legacy Bedtalez privacy/support contacts with monitored Saint Angels Stories contacts.
- Complete the privacy policy, terms, consent wording, retention policy, and child/parent controls.
- Complete Google Play Data Safety declarations accurately for authentication, child profiles, stories, analytics/crash data, and purchase data.
- Complete target-audience, content-rating, ads, app-access, and child-safety declarations.

The application must not imply that stories, profiles, or account data are deleted if any backend copies, backups, logs, or payment records remain under a documented retention policy.

### 8. Crashlytics and observability are not validated on a physical device

Crashlytics integration exists, but there is no confirmed physical-device crash report, mapping upload, or production monitoring workflow.

Required completion:

- Build an internal-test AAB with Firebase configuration.
- Install it on a real Android device.
- Validate a controlled test crash using the project’s documented test procedure.
- Confirm the crash appears in Firebase Crashlytics with useful, non-sensitive diagnostics.
- Confirm logs do not contain passwords, tokens, child data, story contents, or unnecessary personal data.
- Establish Cloud Run log monitoring, error alerting, rollback procedure, and incident ownership.

### 9. Firestore and production data operations are not fully verified

Firestore rules and server-only collection restrictions exist, but the required composite index and production behavior remain to be confirmed.

Required completion:

- Create and verify the `jobs` index for `status ASC` and `createdAt ASC` if still required by the deployed query.
- Test owner-only reads and server-only writes.
- Test rate limits, generation locks, retries, stale jobs, and duplicate requests.
- Verify deletion behavior for user, child-profile, story, and job data.
- Confirm backups/retention and recovery expectations.

### 10. Runtime and offline behavior need real-device validation

The code contains lifecycle and offline hooks, but production readiness requires real-device evidence.

Test at minimum:

- Fresh install and first launch.
- Sign-in and sign-out.
- Child-profile creation and editing.
- Story generation and structured fallback.
- Story reading with keep-awake behavior.
- Background/resume during generation and reading.
- Offline library access.
- Network loss and reconnect.
- App update from an earlier build.
- Parental gate before purchases, deletion, and legal links.
- Account deletion.
- Purchase success, failure, cancellation, refund, and restored purchase.
- App Check failure behavior.
- Crashlytics report delivery.
- Accessibility, safe-area, keyboard, screen-size, and dark/light rendering checks.

## Cloud Build: what is now enabled and what remains

The host connection and repository link are now operational. Cloud Build can authenticate against the selected repository. This enables a controlled CI workflow, but no trigger has been created yet.

Before creating a trigger, decide explicitly between:

### Build/test-only trigger

Recommended first step. On pushes to `main`, Cloud Build can:

- Install dependencies.
- Run tests.
- Validate configuration and repository hygiene.
- Build the backend container or artifact.
- Optionally build a debug/internal Android artifact if signing secrets are securely available.

This does not deploy Cloud Run automatically.

### Automatic Cloud Run deployment

Only choose this after the service, secrets, runtime identity, rollback strategy, and environment separation are ready. The trigger must deploy only the backend service and must not silently change billing, Firebase projects, Play Console state, or Android signing.

A production trigger must specify:

- Repository: `aiappman-dene/saint-angels-stories`.
- Branch: `main`.
- Explicit build configuration.
- Explicit Cloud Run service and region.
- Secret Manager references, not plaintext secrets.
- Approval or promotion controls for production if required.
- Logs, artifact retention, and rollback procedure.

## Professional acceptance checklist

The app should not be called fully working until all of the following are true:

- [ ] Final package ID and Saint Angels Stories identity are fixed everywhere.
- [ ] No stale Bedtalez identifiers remain in production source/config/docs/assets where they could cause confusion or incorrect integration.
- [ ] Real Cloud Run service exists and `/health` is verified.
- [ ] Android runtime points to the real Cloud Run URL.
- [ ] Firebase Android app, Auth, Firestore, App Check, and Crashlytics are configured for the final identity.
- [ ] Release keystore is securely backed up and Play App Signing is configured.
- [ ] Signed AAB builds reproducibly.
- [ ] Cloud Build test/build trigger, if desired, references the correct repository and `main`.
- [ ] Story generation works end to end with authenticated/App Check-protected requests.
- [ ] Firestore rules, indexes, deletion, rate limits, and generation locks are verified.
- [ ] Google Play Billing products and server verification are tested, or purchases are deliberately disabled until ready.
- [ ] Account deletion works in-app and through the public deletion resource.
- [ ] Privacy policy, Data Safety, target audience, content rating, ads, and child-safety declarations are complete.
- [ ] Crashlytics and Cloud Run monitoring are validated on real devices/production-like traffic.
- [ ] Internal testing build passes the complete device smoke-test matrix.
- [ ] Play listing, screenshots, icon, feature graphic, support URL, privacy URL, and app-access instructions are complete.
- [ ] Closed testing is completed for the required duration and tester count, if applicable.
- [ ] Production review has been requested only after all release gates pass.

## Recommended execution order

1. Decide the final Android package ID and Firebase/Google Cloud project identity.
2. Remove stale Bedtalez identifiers and regenerate Android assets.
3. Establish the Cloud Run service and production secrets without enabling/changing billing without explicit approval.
4. Deploy and verify the backend health, authentication, App Check, Firestore, Gemini, and CORS behavior.
5. Register the final Android app in Firebase, add SHA-256 fingerprints, and configure Crashlytics/App Check.
6. Generate and securely back up the release keystore.
7. Build the signed AAB using the real Cloud Run URL.
8. Validate the full app on physical Android devices.
9. Complete billing verification and Play policy/declaration work.
10. Create a build-only Cloud Build trigger first; add automatic deployment only after explicit approval.
11. Upload to internal/closed testing and begin the required tester period.
12. Resolve all test and Play review findings before production rollout.

## Bottom line

Cloud Build is now correctly connected and can work with the selected GitHub repository. The remaining work is not a repository-access problem. It is the normal but substantial productionization work required to turn the current codebase into a professionally operated Android product: final identity, deployed backend, secure Firebase/Play configuration, signed release artifacts, real-device validation, billing verification, privacy/deletion compliance, monitoring, and staged Play testing.

Until those items are completed and evidenced, the app should be described as **technically integrated and pre-release**, not production-ready.
