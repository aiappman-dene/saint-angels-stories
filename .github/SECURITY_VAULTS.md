# Saint Angels Stories security boundaries

Two empty GitHub Environments have been created for this repository:

- `platform-security` — deployment, Android signing, Firebase build configuration, and server integration secrets.
- `user-safety` — reserved for security-sensitive release controls; child and family data must remain in Firebase and must not be copied into GitHub.

## Platform-security secrets to add later

Add these as environment secrets to `platform-security` when the production values are ready:

- `CLOUD_RUN_URL`
- `GOOGLE_SERVICES_JSON`
- `KEYSTORE_BASE64`
- `KEYSTORE_PASSWORD`
- `KEY_ALIAS`
- `KEY_PASSWORD`
- `PLAY_UPLOAD_CERT_SHA256`

The Cloud Run service must receive `GEMINI_API_KEY` through its runtime secret store, not through the Android app or this repository. Firebase Admin access uses Cloud Run ADC; no service-account JSON key should be committed.

## User-safety boundary

User safety is enforced in Firebase and the API rather than by putting child data in GitHub:

- Firebase Authentication controls account identity.
- Firestore rules restrict profiles to the owning parent account.
- Billing, jobs, rate limits, generation locks, and guest purchase claims are server-only.
- Firebase App Check and API authentication protect AI routes.
- Parent approval is required before stories are saved or shared.
- Sensitive child preferences remain private and are not added to shared inspiration data.
- Account deletion and privacy controls remain available through the app and compliance endpoints.

No passwords, API keys, keystores, private keys, or child data were added by this setup.
