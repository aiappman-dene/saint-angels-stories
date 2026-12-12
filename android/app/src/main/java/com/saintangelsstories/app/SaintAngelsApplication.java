package com.saintangelsstories.app;

import android.app.Application;
import com.google.firebase.FirebaseApp;
import com.google.firebase.appcheck.FirebaseAppCheck;
import com.google.firebase.appcheck.playintegrity.PlayIntegrityAppCheckProviderFactory;

/** Installs real attestation before Capacitor loads any WebView or plugin. */
public final class SaintAngelsApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        // google-services.json supplies the real native Firebase registration.
        // Missing configuration must not trigger a debug or fabricated provider.
        FirebaseApp app = FirebaseApp.initializeApp(this);
        if (app != null) {
            FirebaseAppCheck.getInstance(app).installAppCheckProviderFactory(
                PlayIntegrityAppCheckProviderFactory.getInstance()
            );
        }
    }
}
