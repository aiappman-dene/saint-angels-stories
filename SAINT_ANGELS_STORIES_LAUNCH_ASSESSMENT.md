# Saint Angels Stories — Google Play launch-readiness assessment

**Assessment date:** 1 December 2026  
**Repository assessed:** `aiappman-dene/saint-angels-stories`, branch `main`  
**Current commit:** `1f8ee0b Add Android lifecycle and Google Play compliance hooks`

## Bottom line

Saint Angels Stories is **not launch-ready for Google Play today**. The repository is correctly connected to the renamed GitHub repository, and the small automated test suite passes, but there is no confirmed Cloud Run service, no confirmed Cloud Build trigger, no signed release bundle, and no completed physical-device or Play Console validation.

A realistic estimate is **approximately 1–2 weeks of focused engineering and operations work before closed testing can begin**. If the Google Play developer account is a new personal account subject to Google’s testing requirement, add **at least 14 continuous days** with at least 12 opted-in testers. After that, allow time for production-access review and Google Play review, plus rework if Google identifies policy, metadata, billing, privacy, or stability issues. The practical total is therefore **about 3–5 weeks from now**, assuming credentials, account access, product decisions, and tester recruitment are available promptly. It can take longer if Cloud Run/Firebase alignment, package identity, billing verification, or policy work is delayed.

If the developer account is not subject to the new personal-account testing requirement, the minimum timeline could be closer to **2–3 weeks**, but only after the engineering and validation work is completed.

## What is already in place

The repository remote is `https://github.com/aiappman-dene/saint-angels-stories.git`, and the local `main` branch is synchronized with `origin/main`. The Android project uses Capacitor and declares `compileSdk` and `targetSdk` 36, which is aligned in principle with the current Play target-API requirement for new apps and updates from 31 August 2026 [1].

The existing automated tests pass:

```text
Scene payload builder tests passed.
Gemini structured fallback tests passed.
```

The backend contains routes for health checks, story generation, App Check enforcement, account deletion, and Google Play purchase verification. These are implementation hooks, not proof that the complete production systems have been deployed or validated end to end.

## Critical blockers

### 1. No confirmed Cloud Run deployment or production API URL

`public/runtime-config.js` still points to:

```text
https://cloud-run-service.invalid
```

The repository contains Cloud Run instructions, but the documented project, image, service, and Firebase identifiers still use the old `bedtalez` values. There is no confirmed live Cloud Run URL, no successful `/health` check against a real service, and no evidence that a Cloud Build trigger currently exists.

Before an Android release build, the real HTTPS Cloud Run URL must be selected, deployed, tested, and supplied as `VITE_API_BASE_URL`. Production startup must also pass the server’s checks for Gemini, Firebase Admin, authentication, CORS, and payment configuration.

### 2. Legacy Bedtalez identifiers remain throughout the application

The visible branding is mostly Saint Angels Stories, but the technical identity is not consistently renamed. Examples include:

- Android package and namespace: `com.bedtalez.app`.
- Firebase project references: `bedtalez` and `bedtalez.appspot.com`.
- `FIREBASE_PROJECT_ID=bedtalez` in environment templates.
- `.firebaserc` still selecting project `bedtalez`.
- Cloud Run deployment documentation still using the old project, service, image, and package identifiers.
- Privacy and support addresses still using `@bedtalez.com`.
- Generated Android web assets containing old Firebase, package, email, and cache identifiers.
- Google Play verification defaults still expecting `com.bedtalez.app`.

This is both a branding problem and a production-integration risk. The final package name must be deliberately chosen before the first Play release. Android package names are identity-level values, and changing them after release creates a separate Play application rather than a simple rename. Firebase Android configuration, App Check, asset links, billing verification, and Play Console setup must all use the same final identity.

### 3. No release signing material or Firebase Android configuration

The following required files are absent from the assessed workspace:

- `android/local.properties` or an equivalent configured Android SDK path.
- `android/keystore.properties`.
- The release keystore itself.
- `android/app/google-services.json`.

The release build is configured to use a keystore when supplied, but no release credentials currently exist in the workspace. A release keystore must be generated and backed up securely. Its SHA-256 fingerprint is needed for Firebase and Android App Links/asset links. The Firebase Android app must then be registered under the final package name and its `google-services.json` supplied locally or through the secure build environment.

### 4. The Android build cannot currently run in this environment

The attempted Gradle build failed because no Android SDK is configured:

```text
SDK location not found. Define a valid SDK location with an ANDROID_HOME environment variable
or by setting sdk.dir in android/local.properties.
```

This is an environment blocker rather than proof that the Gradle project is irreparably broken. A machine or CI runner with Android SDK/API 36, the required build tools, Java, and the Capacitor dependencies must be configured. The debug APK and signed release AAB must then be built successfully from a real Cloud Run URL.

### 5. Google Play Billing is not production-enabled or verified

The backend has a `/api/google-play/verify` contract, but the documented production setting is currently `GOOGLE_PLAY_BILLING_ENABLED=false`. The service must be connected to the Google Play Developer API through the Cloud Run runtime identity, and purchase-token verification must be tested with products configured in Play Console. The app must not advertise a successful subscription or unlock paid features until acknowledgement, entitlement, renewal, cancellation, and invalid-token behavior are verified.

The existing Stripe route is described as a legacy server compatibility route. It should not be used as the Android digital-content purchase path unless the final product and policy review establish that it is allowed for the intended distribution and transaction flow.

### 6. Privacy, account deletion, and child-safety evidence still need completion

The backend has an authenticated account-deletion endpoint, but launch readiness requires testing the complete user-facing flow. The app must provide an in-app deletion path and a public web resource that explains or accepts account/data deletion requests. Google Play’s Data Safety form must accurately describe account, child-profile, story, authentication, analytics/crash, and payment-related data handling [3].

The privacy/support contact details must be changed from the legacy Bedtalez addresses to monitored Saint Angels Stories contact addresses before submission. The privacy policy, terms, parental gate, consent language, age/parental controls, and data-retention behavior should be reviewed together, not independently.

### 7. Physical-device and production validation are incomplete

The project checklist still marks these items incomplete:

- Cloud Run deployment and log verification.
- Crashlytics validation on a physical Android device.
- Release SHA-256 fingerprint and asset-links verification.
- Firestore composite index creation.
- Service-worker, authentication lifecycle, polling, offline, reconnect, and Crashlytics timing checks.
- Full runtime smoke testing.

At minimum, a real-device test should cover fresh install, sign-in, child profile creation, parental gate, story generation, story reading, offline library behavior, app background/resume, account deletion, purchase flow or correctly disabled purchase flow, error handling, and update from a previous build.

## Remaining work and realistic effort

### First phase: identity and configuration cleanup — roughly 1–3 working days

Choose the final Android package name and Google Cloud/Firebase project identity. Remove or replace stale Bedtalez identifiers from source, generated assets, documentation, environment templates, Firebase initialization, package configuration, billing defaults, privacy/support contacts, and deployment instructions. Regenerate Capacitor Android assets after the final web configuration is settled.

This phase should also establish the final Cloud Run service name, region, Artifact Registry location, Firebase project, allowed native origins, and production secret names. It must not enable billing or alter the Google Cloud billing account without explicit authorization.

### Second phase: Cloud Run, Firebase, and secure build setup — roughly 2–4 working days

Create or confirm the Cloud Run service and deploy the backend from the correct repository and `main` branch. Configure Secret Manager values, Firebase Admin permissions, Gemini, CORS, App Check, Firestore, the Google Play Developer API, and the real `BASE_URL`. Verify `/health`, logs, authentication, App Check rejection of invalid requests, and story generation with a controlled test account.

Set up the final Firebase Android app, download its Android configuration, generate and securely back up the release keystore, create the signing properties outside Git, and record the release certificate fingerprint. No private key or secret configuration should be committed.

### Third phase: build and device validation — roughly 2–4 working days

Build a debug APK and a signed release AAB using the real Cloud Run URL. Install the debug and release-like builds on physical Android devices. Test the full critical path, Crashlytics, account deletion, offline behavior, parental gate, App Check, and purchase verification. Fix any issues found and repeat the release build.

### Fourth phase: Play Console preparation — roughly 1–3 working days

Create or complete the Play Console app entry using the final package name. Configure Play App Signing, store listing text, icon, feature graphic, screenshots, privacy-policy URL, app-access instructions, target audience, content rating, Data Safety, account deletion link, ads declaration, app-integrity settings, billing products, and release notes. Google’s Play setup guidance requires the app identity, declarations, listing material, Play App Signing, and an uploaded Android App Bundle [4].

### Fifth phase: testing and review — minimum 14 days when applicable

For a new personal developer account created after 13 November 2023, Google requires a closed test with at least 12 testers continuously opted in for at least 14 days before production access can be requested [2]. The 14 days cannot be compressed by testing more intensively during a shorter period. Tester recruitment should begin as soon as a stable signed build is available.

After the closed-test period, allow time for the production-access questionnaire/review and the production release review. Review duration is not a guaranteed fixed number. If Google requests clarification or rejects the submission, the schedule extends by the time needed to correct the issue and resubmit.

## Suggested critical path

1. Decide the final package name and Google Cloud/Firebase project identity.
2. Remove all remaining legacy identifiers and regenerate Android assets.
3. Complete Cloud Run deployment from `aiappman-dene/saint-angels-stories`, branch `main`, without creating a duplicate repository.
4. Configure Firebase Android, App Check, Firestore, secrets, Play Developer API access, and the real API URL.
5. Generate and secure the release keystore; configure Play App Signing.
6. Build and install a signed AAB-derived test build.
7. Complete physical-device, security, billing, deletion, and Crashlytics validation.
8. Complete Play Console declarations and listing.
9. Start the 14-day closed test if the account is subject to that requirement.
10. Apply for production access, upload the final AAB, and allow review/rework time.

## Final assessment

The project is at the **pre-release integration and operational-readiness stage**, not at the final upload stage. The passing tests are useful evidence that selected story-generation components work, but they do not establish that the Android binary, production backend, Firebase identity, payment verification, policy declarations, or Play listing are ready.

The most defensible planning number is **3–5 weeks to a realistic public launch**, with **1–2 weeks before closed testing can start** and **at least 14 days of closed testing** if the developer account rule applies. A shorter launch is possible only if the required Google Cloud/Firebase credentials and Play account are already correctly configured, the final package identity is accepted without further changes, and device/Play validation finds no defects.

## References

[1]: https://support.google.com/googleplay/android-developer/answer/11926878?hl=en "Meet target API level requirements"
[2]: https://support.google.com/googleplay/android-developer/answer/14151465?hl=en "Test your app before production"
[3]: https://support.google.com/googleplay/android-developer/answer/13327111?hl=en "Provide an account deletion option"
[4]: https://support.google.com/googleplay/android-developer/answer/9859152?hl=en "Prepare and roll out a release"
