package com.saintangelsstories.app;

import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

/** Production has exactly one provider, independent of build environment. */
final class AppCheckProviderInstaller {
    private AppCheckProviderInstaller() {}

    static String getProviderName() {
        return "playIntegrity";
    }

    static void install(FirebaseApp app) {
        FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(
            PlayIntegrityAppCheckProviderFactory.getInstance()
        );
    }
}
