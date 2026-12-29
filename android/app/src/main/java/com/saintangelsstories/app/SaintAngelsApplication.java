package com.saintangelsstories.app;

import android.app.Application;
import com.google.firebase.FirebaseApp;

/** Installs variant-specific attestation before Capacitor loads any WebView or plugin. */
public final class SaintAngelsApplication extends Application {
    @Override
    public void onCreate() {
        super.onCreate();
        // Missing native Firebase registration never creates a fallback provider.
        FirebaseApp app = FirebaseApp.initializeApp(this);
        if (app != null) {
            AppCheckProviderInstaller.install(app);
        }
    }
}
