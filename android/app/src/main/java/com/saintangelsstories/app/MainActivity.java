package com.saintangelsstories.app;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeAppCheckPlugin.class);
        registerPlugin(PrivateTranslationPlugin.class);
        registerPlugin(SaintAngelsBillingPlugin.class);
        super.onCreate(savedInstanceState);
        if (BuildConfig.ADMIN_APP) {
            getBridge().getWebView().loadUrl("https://localhost/admin.html");
        }
    }

}
