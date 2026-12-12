# Native Android App Check

Android uses Firebase's official `firebase-appcheck-playintegrity:19.0.1` SDK through the local `NativeAppCheck` Capacitor plugin. `SaintAngelsApplication` installs the Play Integrity provider before the WebView starts. `MainActivity` registers the plugin before Capacitor creates its bridge.

`public/firebase-init.js` selects a Firebase JavaScript `CustomProvider` on Capacitor Android, including `https://localhost`. The provider returns the native Firebase App Check JWT and its SDK-issued expiry. This also integrates tokens into web Firebase Auth/Firestore requests. Production browsers retain reCAPTCHA Enterprise; ordinary browser localhost retains its existing local-development skip. Failed native attestation returns the existing nullable helper result, with no browser/debug fallback. Protected backend requests still require valid App Check tokens.

No debug dependency/provider, invented credentials, server-enforcement change, or story-route change is included. Diagnostics store token presence and an error code, not the JWT or native attestation payload.

## Cloud status and authorized configuration — 11 December 2026 UTC

- Cloud Run service `saint-angels-stories-api`, region `europe-west2`, is Ready with 100% traffic to revision `saint-angels-stories-api-00017-2nk`. Its inspected values remain `NODE_ENV=production`, `FIREBASE_PROJECT_ID=saint-angels-stories`, and `REQUIRE_APP_CHECK=true`. At approximately 01:11 UTC, unauthenticated GET requests to `https://saint-angels-stories-api-flnrvl2tnq-nw.a.run.app/health` and `/ready` returned HTTP 200 with `status=ok`, `aiEnabled=true`, and `status=ready`, respectively. No story, account, or child-data requests were sent.
- Firebase Android app `1:243378344172:android:976c091cff800095b155c9` is ACTIVE in project `saint-angels-stories`, package `com.saintangelsstories.app`. Java-based `apkanalyzer` independently confirmed this package in `/tmp/sas-prior-ci-apk/app-release.apk`.
- Enabled `firebaseappcheck.googleapis.com` through the authorized project configuration. The operation completed successfully, and Service Usage GET independently confirmed `ENABLED`. This resolves the earlier App Check API `SERVICE_DISABLED` response.
- `apksigner verify --verbose --print-certs` successfully verified that CI release APK using APK Signature Scheme v2, with one signer. Its certificate SHA-256 is `99:C0:36:A4:6D:BF:41:F3:FE:64:CE:AE:14:61:A0:46:A5:46:E8:0D:DA:BC:CF:74:EC:DD:F6:1E:2C:E6:CD:5A`. The Firebase Management SHA list initially returned `{}`. Added this exact SHA-256 via the official Android-app SHA API; create and readback both returned HTTP 200, with certificate resource suffix `sha/2aded5232cf4a342`. This is the verified **CI/upload signer**, not an independently verified Google Play App Signing certificate.
- After API enablement, the exact app's `playIntegrityConfig` GET returned HTTP 200 with an existing configuration: `tokenTtl=3600s` and `deviceIntegrity.minDeviceRecognitionLevel=NO_INTEGRITY`; `appIntegrity` and `accountDetails` were omitted. Under the [official REST field defaults](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.playIntegrityConfig), omitted `allowUnrecognizedVersion` means `false` (`PLAY_RECOGNIZED` required), and omitted `requireLicensed` means `false` (`LICENSED` not required). `NO_INTEGRITY` means no explicit device-verdict threshold; Play Integrity may still apply implicit integrity checks. These are observed settings, not changes made here. Because the configuration already existed, no provider initialization/PATCH was performed and no recognition, license, device, or TTL policy was changed.

**Remaining setup blockers:** Both `firebaseappcheck.googleapis.com` and `playintegrity.googleapis.com` are now enabled in project `243378344172`; after enabling the latter, Service Usage listed it as enabled. No independently verified Play App Signing certificate or app-specific Play Console Cloud-project-link evidence was available in the inspected REST responses and local setup notes. Play Console was not inspected, so its link is **unverified**, not proven absent. An authorized operator must verify the app's Play Integrity link to `saint-angels-stories` / `243378344172`, and register the actual Play App Signing certificate if different. The existing configuration and CI certificate registration do not prove Play attestation eligibility; no on-device attestation or token exchange was attempted. The native fix alone cannot establish successful attestation while these blockers remain.

Only the two required API enablements and registration of the verified CI/upload SHA-256 were changed in cloud configuration. No billing, signing keys, enforcement, other provider settings, deployments, publishing, real accounts, or child data were changed; no Git operation was performed.

## Verify actual registration

An authorized project operator should check Firebase Console → Security → App Check → Apps for the exact Android app above, and verify Play Integrity registration. Check Project Settings → Your apps → Android app for the actual signing certificate SHA-256. Play-delivered installs normally use the **Play App Signing certificate**, not the upload-key certificate. A directly installed APK uses the certificate that actually signed that APK.

In Play Console → App integrity → Play Integrity API, verify the linked Cloud project is `saint-angels-stories` (project number `243378344172`) and the Play Integrity API is enabled. Do not disable `REQUIRE_APP_CHECK` to test.

After the App Check API is available, this read-only request verifies provider registration without printing an access token:

```bash
curl --fail-with-body \
  -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  -H "x-goog-user-project: saint-angels-stories" \
  'https://firebaseappcheck.googleapis.com/v1/projects/243378344172/apps/1:243378344172:android:976c091cff800095b155c9/playIntegrityConfig'
```

Review the app's advanced verdict requirements in Firebase Console as well. A local `google-services.json` is not proof of App Check registration or attestation eligibility.

## Sideloaded QA eligibility

A release-signed sideloaded APK is **not automatically eligible** for production Play Integrity App Check. Under the default `PLAY_RECOGNIZED` requirement, the app/certificate/version must be recognized by Google Play. Adding its SHA-256 to Firebase alone is insufficient. A new locally signed/versioned APK can fail this requirement.

`LICENSED` requires a Play entitlement; sideloading generally yields `UNLICENSED`. For a production policy that requires licensing, test using a Google Play internal/closed testing install with an entitled tester account, the correct Play signing certificate, and an eligible device. Uploading or distributing through an unrelated channel does not guarantee eligibility.

Firebase supports outside-Play distribution when the operator explicitly configures that distribution policy. Its documented outside-Play recommendation is `PLAY_RECOGNIZED` not required, `LICENSED` not required, and device integrity required. For mixed distribution, its recommendation retains `PLAY_RECOGNIZED` but does not require `LICENSED`. These are security-policy choices, not client-side workarounds; this patch does not make them. QA still needs a registered signing certificate, correct package/project, working Play services, and the required device verdict. Some emulators or rooted/unlocked devices fail integrity checks. On Android 13+, basic/strong optional integrity labels have additional licensing restrictions.

## Tests and device verification

Run `node --test scripts/tests/native-app-check.test.mjs`. These tests execute the actual JavaScript module with SDK/bridge doubles and check native wiring statically. They cover Android localhost, the preserved browser behavior, SDK-issued expiry forwarding, missing bridge, failed/invalid native tokens, initialization failures, initialization order, and token-safe diagnostics. They do not establish real Play Integrity eligibility or native compilation success.

The parent build must sync `public` into Android assets before building. No generated Android assets were edited here. On an eligible device, verify a nonempty token through the helper without logging it, `appCheckTokenPresent=true` in diagnostics, and acceptance of an existing protected API request. Missing/invalid tokens must continue to be rejected by the backend. Check App Check metrics for the Android app. No build, installation, or token exchange was performed for this patch.

## Official references

- [Firebase Android Play Integrity setup and distribution settings](https://firebase.google.com/docs/app-check/android/play-integrity-provider)
- [Firebase native AppCheckToken expiry/token API](https://firebase.google.com/docs/reference/android/com/google/firebase/appcheck/AppCheckToken)
- [Google Play Integrity verdict meanings](https://developer.android.com/google/play/integrity/verdicts)
- [Read-only App Check provider configuration API](https://firebase.google.com/docs/reference/appcheck/rest/v1/projects.apps.playIntegrityConfig/get)
- [Capacitor Firebase SDK native-to-web CustomProvider pattern](https://github.com/capawesome-team/capacitor-firebase/blob/main/packages/app-check/docs/firebase-js-sdk.md) (the local bridge uses the official Firebase Android SDK directly, not this third-party plugin).
