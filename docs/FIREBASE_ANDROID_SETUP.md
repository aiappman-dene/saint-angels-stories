# Firebase Android Setup — Quick Guide

1) Package name

- The Android app package id is `com.saintangelsstories.app` (see `capacitor.config.json`). Use this when creating the Android app in Firebase.

2) `google-services.json`

- Download `google-services.json` from Firebase Console → Project Settings → Your apps → Android app.
- Place the file at: `android/app/google-services.json`.
- Ensure `android/.gitignore` keeps it out of source control.

3) Register SHA256 fingerprint

- In Firebase Console → Project Settings → Android app, add the **SHA-256** fingerprint from your release keystore (see `docs/ANDROID_RELEASE_SHA256.md`).
- This fingerprint is required for features like App Links, App Check, and some Firebase services.

4) App Check (required in production)

- Production enforces `REQUIRE_APP_CHECK=true`. Android uses a native Play Integrity bridge, including inside the `https://localhost` Capacitor WebView. Register the Android app with Play Integrity in Firebase App Check and verify the Play Console project link.
- Use the certificate that signs the installed app: Play App Signing certificate for Play installs, or the actual APK signing certificate for sideloads. A certificate registration alone does not make a sideloaded APK eligible. See `docs/NATIVE_APP_CHECK.md` for verified setup blockers, distribution requirements, and tests.

5) Verify

- Build a debug/release install and verify Firebase initialization on device.
- Check Firebase Console for first successful app instance and test Crashlytics non-fatal logs.
