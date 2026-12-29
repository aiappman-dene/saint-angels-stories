package com.saintangelsstories.app;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.firebase.appcheck.AppCheckToken;
import com.google.firebase.appcheck.FirebaseAppCheck;

/** Exposes Firebase App Check JWTs, not raw Play Integrity attestation tokens. */
@CapacitorPlugin(name = "NativeAppCheck")
public final class NativeAppCheckPlugin extends Plugin {
    @PluginMethod
    public void getToken(PluginCall call) {
        try {
            boolean forceRefresh = Boolean.TRUE.equals(call.getBoolean("forceRefresh", false));
            FirebaseAppCheck.getInstance().getAppCheckToken(forceRefresh)
                .addOnSuccessListener(token -> resolveToken(call, token))
                .addOnFailureListener(error -> call.reject(
                    "Native Firebase App Check token acquisition failed.",
                    "APP_CHECK_TOKEN_FAILED", error
                ));
        } catch (Exception error) {
            call.reject("Native Firebase App Check is unavailable.", "APP_CHECK_UNAVAILABLE", error);
        }
    }

    private void resolveToken(PluginCall call, AppCheckToken token) {
        if (token.getToken().isEmpty() || token.getExpireTimeMillis() <= System.currentTimeMillis()) {
            call.reject("Native Firebase App Check returned an invalid token.", "APP_CHECK_INVALID_TOKEN");
            return;
        }
        JSObject result = new JSObject();
        result.put("token", token.getToken());
        result.put("expireTimeMillis", token.getExpireTimeMillis());
        result.put("provider", AppCheckProviderInstaller.getProviderName());
        call.resolve(result);
    }
}
