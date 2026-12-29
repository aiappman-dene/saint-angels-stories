package com.saintangelsstories.app;

import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import androidx.annotation.NonNull;
import com.android.billingclient.api.BillingClient;
import com.android.billingclient.api.BillingClientStateListener;
import com.android.billingclient.api.BillingClient.ProductType;
import com.android.billingclient.api.BillingFlowParams;
import com.android.billingclient.api.BillingResult;
import com.android.billingclient.api.PendingPurchasesParams;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Server alone grants/acknowledges/consumes. Local records survive process death. */
@CapacitorPlugin(name = "SaintAngelsBilling")
public final class SaintAngelsBillingPlugin extends Plugin implements PurchasesUpdatedListener {
    private static final String PREFS = "saint_angels_billing";
    private static final String PENDING = "pending_purchases_v2";
    private static final String LEGACY_PENDING = "pending_tokens";
    private static final String SUBSCRIPTION = "monthly_subscription_599";
    private static final String TOPUP = "starter_3_stories_099";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Object persistenceLock = new Object();
    private final ConcurrentHashMap<String, PluginCall> purchaseCalls = new ConcurrentHashMap<>();
    private final List<ConnectionTask> connectionTasks = new ArrayList<>();
    private BillingClient billingClient;
    private SharedPreferences preferences;
    private boolean connecting;
    private int connectionGeneration;

    private static final class ConnectionTask {
        final PluginCall call;
        final Runnable ready;
        ConnectionTask(PluginCall call, Runnable ready) { this.call = call; this.ready = ready; }
    }

    @Override
    public void load() {
        super.load();
        preferences = getContext().getSharedPreferences(PREFS, 0);
        // No BillingClient construction/connection while the £0 build gate is false.
        if (!BuildConfig.GOOGLE_PLAY_BILLING_ENABLED || BuildConfig.ADMIN_APP) return;
        billingClient = createBillingClient();
    }

    private BillingClient createBillingClient() {
        return BillingClient.newBuilder(getContext())
            .setListener(this)
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .enableAutoServiceReconnection()
            .build();
    }

    private boolean available(PluginCall call) {
        if (!BuildConfig.GOOGLE_PLAY_BILLING_ENABLED || BuildConfig.ADMIN_APP || billingClient == null) {
            call.reject("Google Play Billing is disabled.", "BILLING_DISABLED");
            return false;
        }
        return true;
    }

    // Queue callers until the asynchronous setup actually completes. A failed or
    // timed-out setup drains callers and permits a clean retry on the next call.
    private void whenReady(PluginCall call, Runnable ready) {
        if (!available(call)) return;
        handler.post(() -> {
            if (billingClient.isReady()) { ready.run(); return; }
            final int generation;
            synchronized (this) {
                connectionTasks.add(new ConnectionTask(call, ready));
                if (connecting) return;
                connecting = true;
                generation = ++connectionGeneration;
            }
            handler.postDelayed(() -> finishConnection(generation, false), 15000);
            try {
                billingClient.startConnection(new BillingClientStateListener() {
                    @Override public void onBillingServiceDisconnected() {
                        synchronized (SaintAngelsBillingPlugin.this) {
                            if (generation != connectionGeneration) return;
                        }
                        finishConnection(generation, false);
                        rejectPending("Google Play Billing disconnected.", "BILLING_DISCONNECTED");
                    }
                    @Override public void onBillingSetupFinished(@NonNull BillingResult result) {
                        finishConnection(generation, result.getResponseCode() == BillingClient.BillingResponseCode.OK);
                    }
                });
            } catch (RuntimeException error) { finishConnection(generation, false); }
        });
    }

    private void finishConnection(int generation, boolean success) {
        final List<ConnectionTask> tasks;
        synchronized (this) {
            if (!connecting || generation != connectionGeneration) return;
            connecting = false;
            tasks = new ArrayList<>(connectionTasks);
            connectionTasks.clear();
        }
        handler.post(() -> {
            if (!success) {
                // endConnection closes any half-open CONNECTING state. The
                // next request gets a fresh client rather than a stuck retry.
                if (billingClient != null) billingClient.endConnection();
                billingClient = BuildConfig.GOOGLE_PLAY_BILLING_ENABLED && !BuildConfig.ADMIN_APP ? createBillingClient() : null;
            }
            for (ConnectionTask task : tasks) {
                if (success && billingClient != null && billingClient.isReady()) task.ready.run();
                else {
                    purchaseCalls.values().remove(task.call);
                    task.call.reject("Google Play Billing connection failed; retry later.", "BILLING_NOT_READY");
                }
            }
        });
    }

    @PluginMethod
    public void purchase(PluginCall call) {
        if (!available(call)) return;
        // Capacitor expects purchase({type, obfuscatedAccountId}), never a string.
        String type = call.getString("type", "");
        String productId = "topup".equals(type) ? TOPUP : ("subscription".equals(type) ? SUBSCRIPTION : "");
        if (productId.isEmpty()) { call.reject("Unsupported Google Play product.", "BILLING_PRODUCT_INVALID"); return; }
        String accountId = call.getString("obfuscatedAccountId", "");
        if (!accountId.isEmpty() && !accountId.matches("[a-f0-9]{64}")) {
            call.reject("Invalid account binding.", "BILLING_ACCOUNT_INVALID"); return;
        }
        synchronized (purchaseCalls) {
            // One Play activity at a time, including product query/connection.
            if (!purchaseCalls.isEmpty()) { call.reject("A purchase is already in progress.", "BILLING_PURCHASE_IN_PROGRESS"); return; }
            purchaseCalls.put(productId, call);
        }
        handler.postDelayed(() -> rejectPurchase(productId, call, "Purchase timed out; restore to reconcile.", "BILLING_TIMEOUT"), 300000);
        whenReady(call, () -> {
            if (purchaseCalls.get(productId) != call) return;
            String productType = "topup".equals(type) ? ProductType.INAPP : ProductType.SUBS;
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder()
                .setProductList(List.of(QueryProductDetailsParams.Product.newBuilder().setProductId(productId).setProductType(productType).build()))
                .build();
            billingClient.queryProductDetailsAsync(params, (result, detailsResult) -> {
                if (purchaseCalls.get(productId) != call) return;
                List<ProductDetails> products = detailsResult == null ? null : detailsResult.getProductDetailsList();
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK || products == null || products.isEmpty()) {
                    rejectPurchase(productId, call, "Google Play product is unavailable.", "BILLING_PRODUCT_UNAVAILABLE"); return;
                }
                ProductDetails details = null;
                for (ProductDetails candidate : products) if (productId.equals(candidate.getProductId())) { details = candidate; break; }
                if (details == null) { rejectPurchase(productId, call, "Google Play product mismatch.", "BILLING_PRODUCT_INVALID"); return; }
                BillingFlowParams.ProductDetailsParams.Builder item = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(details);
                if (ProductType.SUBS.equals(productType)) {
                    if (details.getSubscriptionOfferDetails() == null || details.getSubscriptionOfferDetails().isEmpty()) {
                        rejectPurchase(productId, call, "No eligible subscription offer.", "BILLING_PRODUCT_UNAVAILABLE"); return;
                    }
                    item.setOfferToken(details.getSubscriptionOfferDetails().get(0).getOfferToken());
                } else if (details.getOneTimePurchaseOfferDetailsList() != null && !details.getOneTimePurchaseOfferDetailsList().isEmpty()) {
                    item.setOfferToken(details.getOneTimePurchaseOfferDetailsList().get(0).getOfferToken());
                }
                BillingFlowParams.Builder flow = BillingFlowParams.newBuilder().setProductDetailsParamsList(List.of(item.build()));
                if (!accountId.isEmpty()) flow.setObfuscatedAccountId(accountId);
                handler.post(() -> {
                    if (purchaseCalls.get(productId) != call) return;
                    if (!BuildConfig.GOOGLE_PLAY_BILLING_ENABLED || getActivity() == null) {
                        rejectPurchase(productId, call, "Billing unavailable.", "BILLING_DISABLED"); return;
                    }
                    try {
                        BillingResult launch = billingClient.launchBillingFlow(getActivity(), flow.build());
                        if (launch.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                            rejectPurchase(productId, call, "Google Play purchase could not start.", "BILLING_LAUNCH_FAILED");
                        }
                    } catch (RuntimeException error) { rejectPurchase(productId, call, "Google Play purchase could not start.", "BILLING_LAUNCH_FAILED"); }
                });
            });
        });
    }

    @PluginMethod
    public void restorePurchases(PluginCall call) {
        whenReady(call, () -> queryPurchases(call));
    }

    @PluginMethod
    public void getPendingPurchases(PluginCall call) {
        // Always offline-capable, including when native billing is disabled.
        // Explicit restore merges these durable records with both Play inventories.
        try { call.resolve(pendingResult()); }
        catch (RuntimeException error) { call.reject("Pending purchase storage is invalid.", "BILLING_STORAGE_FAILED"); }
    }

    @PluginMethod
    public void clearPendingPurchase(PluginCall call) {
        String token = call.getString("purchaseToken", "");
        if (token.isEmpty()) { call.reject("Purchase token is required.", "BILLING_TOKEN_INVALID"); return; }
        try { removePending(token); call.resolve(); }
        catch (RuntimeException error) { call.reject("Could not persist purchase confirmation.", "BILLING_STORAGE_FAILED"); }
    }

    private void queryPurchases(PluginCall call) {
        billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(ProductType.SUBS).build(), (result, purchases) -> {
            if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { call.reject("Could not restore subscriptions.", "BILLING_RESTORE_FAILED"); return; }
            try {
                for (Purchase purchase : purchases) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) persistPurchase(purchase);
            } catch (RuntimeException error) { call.reject("Could not persist restored subscriptions.", "BILLING_STORAGE_FAILED"); return; }
            billingClient.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(ProductType.INAPP).build(), (inappResult, inapp) -> {
                if (inappResult.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                    // Keep successful subscription records but do not report a
                    // partial inventory as a successful complete restoration.
                    call.reject("In-app restoration failed; pending records remain available offline.", "BILLING_RESTORE_PARTIAL"); return;
                }
                try {
                    for (Purchase purchase : inapp) if (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED) persistPurchase(purchase);
                    call.resolve(pendingResult());
                } catch (RuntimeException error) { call.reject("Could not persist restored purchases.", "BILLING_STORAGE_FAILED"); }
            });
        });
    }

    private void rejectPurchase(String productId, PluginCall call, String message, String code) {
        if (purchaseCalls.remove(productId, call)) call.reject(message, code);
    }

    private void rejectPending(String message, String code) {
        for (Map.Entry<String, PluginCall> entry : purchaseCalls.entrySet()) rejectPurchase(entry.getKey(), entry.getValue(), message, code);
    }

    @Override
    public void onPurchasesUpdated(@NonNull BillingResult result, List<Purchase> purchases) {
        if (result.getResponseCode() != BillingClient.BillingResponseCode.OK || purchases == null || purchases.isEmpty()) {
            rejectPending("Google Play purchase canceled or failed.", result.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED ? "BILLING_USER_CANCELED" : "BILLING_PURCHASE_FAILED");
            return;
        }
        for (Purchase purchase : purchases) {
            String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
            PluginCall call = purchaseCalls.get(productId);
            if (purchase.getPurchaseState() != Purchase.PurchaseState.PURCHASED) {
                if (call != null) rejectPurchase(productId, call, "Payment is pending; no credits granted.", "BILLING_PURCHASE_PENDING");
                continue;
            }
            try {
                persistPurchase(purchase);
                if (call != null && purchaseCalls.remove(productId, call)) call.resolve(toJson(purchase));
            } catch (RuntimeException error) {
                if (call != null) rejectPurchase(productId, call, "Could not persist purchase; restore to reconcile.", "BILLING_STORAGE_FAILED");
            }
        }
    }

    private JSObject toJson(Purchase purchase) {
        String productId = purchase.getProducts().isEmpty() ? "" : purchase.getProducts().get(0);
        return record(purchase, productId);
    }

    private JSObject record(Purchase purchase, String productId) {
        return new JSObject().put("productId", productId)
            .put("purchaseToken", purchase.getPurchaseToken())
            .put("packageName", getContext().getPackageName())
            .put("purchaseType", SUBSCRIPTION.equals(productId) ? "subscription" : "topup")
            .put("reconciliationState", "pending_server_verification");
    }

    private LinkedHashMap<String, JSObject> readPending() {
        LinkedHashMap<String, JSObject> records = new LinkedHashMap<>();
        try {
            JSONArray array = new JSONArray(preferences.getString(PENDING, "[]"));
            for (int i = 0; i < array.length(); i++) {
                JSONObject item = array.getJSONObject(i);
                String token = item.getString("purchaseToken");
                String sku = item.getString("productId");
                String type = item.getString("purchaseType");
                if (token.isEmpty() || (!SUBSCRIPTION.equals(sku) && !TOPUP.equals(sku)) ||
                    !(SUBSCRIPTION.equals(sku) ? "subscription" : "topup").equals(type) ||
                    !getContext().getPackageName().equals(item.getString("packageName"))) throw new JSONException("Invalid pending record");
                records.put(token, JSObject.fromJSONObject(item));
            }
        } catch (JSONException error) { throw new IllegalStateException("Invalid pending purchase storage", error); }
        return records;
    }

    private void writePending(LinkedHashMap<String, JSObject> records) {
        JSONArray array = new JSONArray();
        for (JSObject record : records.values()) array.put(record);
        // Synchronous commit is required before resolving the purchase call.
        if (!preferences.edit().putString(PENDING, array.toString()).commit()) throw new IllegalStateException("Pending purchase commit failed");
    }

    private void persistPurchase(Purchase purchase) {
        String token = purchase.getPurchaseToken();
        if (token == null || token.isEmpty()) throw new IllegalStateException("Missing purchase token");
        synchronized (persistenceLock) {
            LinkedHashMap<String, JSObject> records = readPending();
            for (String productId : purchase.getProducts()) {
                if (SUBSCRIPTION.equals(productId) || TOPUP.equals(productId)) {
                    JSObject existing = records.get(token); // Exact token equality, not substring membership.
                    if (existing != null && !productId.equals(existing.optString("productId"))) throw new IllegalStateException("Purchase token SKU mismatch");
                    records.put(token, record(purchase, productId));
                }
            }
            writePending(records);
            // The legacy token-only entry is removed only after its full Play
            // record has committed. Unknown legacy tokens are never discarded.
            if (records.containsKey(token)) removeLegacyPending(token);
        }
    }

    private void removePending(String token) {
        synchronized (persistenceLock) {
            LinkedHashMap<String, JSObject> records = readPending();
            records.remove(token);
            writePending(records);
            removeLegacyPending(token);
        }
    }

    private void removeLegacyPending(String token) {
        StringBuilder next = new StringBuilder();
        for (String value : preferences.getString(LEGACY_PENDING, "").split("\\n")) {
            if (!value.isEmpty() && !value.equals(token)) {
                if (next.length() > 0) next.append('\n');
                next.append(value);
            }
        }
        if (!preferences.edit().putString(LEGACY_PENDING, next.toString()).commit()) throw new IllegalStateException("Legacy pending commit failed");
    }

    private JSObject pendingResult() {
        synchronized (persistenceLock) {
            int unresolved = 0;
            for (String token : preferences.getString(LEGACY_PENDING, "").split("\\n")) if (!token.isEmpty()) unresolved++;
            return new JSObject().put("purchases", pendingArray()).put("partial", unresolved > 0)
                .put("legacyPendingCount", unresolved);
        }
    }

    private JSArray pendingArray() {
        synchronized (persistenceLock) {
            JSArray array = new JSArray();
            for (JSObject record : readPending().values()) array.put(record);
            return array;
        }
    }

    @Override
    protected void handleOnDestroy() {
        rejectPending("Billing plugin closed.", "BILLING_CLOSED");
        synchronized (this) {
            for (ConnectionTask task : connectionTasks) task.call.reject("Billing plugin closed.", "BILLING_CLOSED");
            connectionTasks.clear(); connecting = false; connectionGeneration++;
        }
        handler.removeCallbacksAndMessages(null);
        if (billingClient != null) billingClient.endConnection();
        super.handleOnDestroy();
    }
}
