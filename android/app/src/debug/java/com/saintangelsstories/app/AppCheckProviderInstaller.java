package com.saintangelsstories.app;

import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

/** Private customerDebug may opt in; ordinary debug/CI builds retain real attestation. */
final class AppCheckProviderInstaller {
    private static String providerName = "playIntegrity";

    private AppCheckProviderInstaller() {}

    static String getProviderName() {
        return providerName;
    }

    static void install(FirebaseApp app) {
        FirebaseAppCheck appCheck = FirebaseAppCheck.getInstance(app);
        // The SDK supplies an empty default resource. Gradle overrides it only for
        // an explicit private customerDebug build with a validated UUID environment.
        // Use the SDK's supported resource path, never internal APIs or storage.
        if (BuildConfig.DEBUG && !BuildConfig.ADMIN_APP && !app.getApplicationContext().getString(
                com.google.firebase.appcheck.debug.R.string.firebase_app_check_debug_token).isEmpty()) {
            appCheck.installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance());
            providerName = "debug";
        } else {
            appCheck.installAppCheckProviderFactory(PlayIntegrityAppCheckProviderFactory.getInstance());
            providerName = "playIntegrity";
        }
    }
}
