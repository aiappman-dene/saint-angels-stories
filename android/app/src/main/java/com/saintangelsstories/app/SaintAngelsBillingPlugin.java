package com.saintangelsstories.app;

import android.content.SharedPreferences;
import android.os.Bundle;
import androidx.annotation.NonNull;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingClient.ProductType;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.ProductDetails;
import com.android.billingclient.api.Purchase;
import com.android.billingclient.api.PurchasesUpdatedListener;
import com.android.billingclient.api.QueryProductDetailsParams;
import com.android.billingclient.api.QueryPurchasesParams;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ConcurrentHashMap;

/** Google Play Billing bridge. Tokens remain pending until the server confirms them. */
@CapacitorPlugin(name = "SaintAngelsBilling")
public final class SaintAngelsBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private static final String PREFS = "saint_angels_billing";
    private static final String PENDING = "pending_tokens";
    private static final String SUBSCRIPTION = "monthly_subscription_599";
    private static final String TOPUP = "starter_3_stories_099";

    private BillingClient billingClient;
    private SharedPreferences preferences;
    private final ConcurrentHashMap<String, PluginCall> purchaseCalls = new ConcurrentHashMap<>();

    @Override
    public void load() {
        super.load();
        preferences = getContext().getSharedPreferences(PREFS, 0);
        billingClient = BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases()
            .build();
        connect();
    }

    private void connect() {
        if (billingClient == null || billingClient.isReady()) return;
        billingClient.startConnection(new BillingClientStateListener() {
            @Override public void onBillingServiceDisconnected() { }
            @Override public void onBillingSetupFinished(@NonNull BillingResult result) { }
        });
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        String type = call.getString("type", "subscription");
        String productId = "topup".equals(type) ? TOPUP : ("subscription".equals(type) ? SUBSCRIPTION : "");
        if (productId.isEmpty()) { call.reject("Unsupported Google Play product.", "BILLING_PRODUCT_INVALID"); return; }
        connect();
        if (!billingClient.isReady()) { call.reject("Google Play Billing is not ready.", "BILLING_NOT_READY"); return; }
        String productType = "topup".equals(type) ? ProductType.INAPP : ProductType.SUBS;
        QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
            .setProductList(List.of(QueryProductDetailsParams.Product.newBuilder().setProductId(productId).setProductType(productType).build()))
            .build();
        billingClient.queryProductDetailsAsync(params, (result, detailsResult) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK || detailsResult == null || detailsResult.isEmpty()) {
                call.reject("Google Play product is unavailable.", "BILLING_PRODUCT_UNAVAILABLE"); return;
            }
            ProductDetails details = detailsResult.get(0);
            BillingFlowParams.ProductDetailsParams.Builder item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);
            if (ProductType.SUBS.equals(productType) && details.getSubscriptionOfferDetails() != null && !details.getSubscriptionOfferDetails().isEmpty()) {
                item.setOfferToken(details.getSubscriptionOfferDetails().get(0).getOfferToken());
            }
            BillingFlowParams flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(List.of(item.build())).build();
            purchaseCalls.put(productId, call);
            BillingResult launch = billingClient.launchBillingFlow(getActivity(), flow);
            if (launch.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                purchaseCalls.remove(productId);
                call.reject("Google Play purchase could not start.", "BILLING_LAUNCH_FAILED");
            }
        });
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        queryPurchases(ProductType.SUBS, call, true);
    }

    @PluginMethod
    public void getPendingPurchases(PluginCall call) {
        // Token-only preferences are not sufficient for server verification;
        // query Play so pending records include SKU and purchase type.
        queryPurchases(ProductType.SUBS, call, true);
    }

    @PluginMethod
    public void clearPendingPurchase(PluginCall call) {
        String token = call.getString("purchaseToken", "");
        if (!token.isEmpty()) removePending(token);
        call.resolve();
    }

    private void queryPurchases(String productType, PluginCall call, boolean includeInApp) {
        connect();
        if (!billingClient.isReady()) { call.reject("Google Play Billing is not ready.", "BILLING_NOT_READY"); return; }
        billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(productType).build(), (result, purchases) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { call.reject("Could not restore Google Play purchases.", "BILLING_RESTORE_FAILED"); return; }
            JSArray output = new JSArray();
            for (Purchase purchase : purchases) { if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) { persistPurchase(purchase); output.put(toJson(purchase)); } }
            if (includeInApp) {
                billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(ProductType.INAPP).build(), (inappResult, inapp) -> {
                    if (inappResult.getResponseCode() == BillingClient.BillingResponseCode.OK) for (Purchase purchase : inapp) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) { persistPurchase(purchase); output.put(toJson(purchase)); }
                    call.resolve(new JSObject().put("purchases", output));
                });
            } else call.resolve(new JSObject().put("purchases", output));
        });
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult result, List<Purchase> purchases) {
        if (result.getResponseCode() != BillingClient.BillingResponseCode.OK || purchases == null) return;
        for (Purchase purchase : purchases) {
            if (purchase.getPurchaseState() != Purchase.PurchaseState.PURCHASED) continue;
            persistPurchase(purchase);
            String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
            PluginCall call = purchaseCalls.remove(productId);
            if (call != null) call.resolve(toJson(purchase));
        }
    }

    private JSObject toJson(Purchase purchase) {
        String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
        return new JSObject().put("productId", productId)
            .put("purchaseToken", purchase.getPurchaseToken())
            .put("packageName", getContext().getPackageName())
            .put("purchaseType", SUBSCRIPTION.equals(productId) ? "subscription" : "topup");
    }

    private void persistPurchase(Purchase purchase) {
        String token = purchase.getPurchaseToken();
        if (token == null || token.isEmpty()) return;
        String existing = preferences.getString(PENDING, "");
        if (!existing.contains(token)) preferences.edit().putString(PENDING, existing.isEmpty() ? token : existing + "\n" + token).apply();
    }

    private void removePending(String token) {
        String[] values = preferences.getString(PENDING, "").split("\\n");
        StringBuilder next = new StringBuilder();
        for (String value : values) if (!value.isEmpty() && !value.equals(token)) { if (next.length() > 0) next.append('\n'); next.append(value); }
        preferences.edit().putString(PENDING, next.toString()).apply();
    }

    private JSArray pendingArray() {
        JSArray array = new JSArray();
        for (String token : preferences.getString(PENDING, "").split("\\n")) if (!token.isEmpty()) array.put(new JSObject().put("purchaseToken", token));
        return array;
    }
}
