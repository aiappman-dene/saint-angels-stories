package com.saintangelsstories.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.common.model.RemoteModelManager;
import com.google.mlkit.nl.languageid.LanguageIdentification;
import com.google.mlkit.nl.languageid.LanguageIdentifier;
import com.google.mlkit.nl.translate.TranslateLanguage;
import com.google.mlkit.nl.translate.TranslateRemoteModel;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * ML Kit processes all supplied text on-device. Only model binaries may be
 * downloaded. Never log text or SDK exceptions, and never send text to a server.
 * Models are shared app assets; private translated text is not persisted here.
 */
@CapacitorPlugin(name = "PrivateTranslation")
public class PrivateTranslationPlugin extends Plugin {
    private static final Set<String> TARGETS = new HashSet<>(Arrays.asList(
        "en", "es", "fr", "pt", "de", "it", "ja", "zh", "ar", "hi", "ur"));
    private static final int MAX_CHARS = 12000;
    private static final int MAX_ACTIVE = 2;
    private final AtomicInteger active = new AtomicInteger();
    private final Set<Work> work = ConcurrentHashMap.newKeySet();
    private final Handler handler = new Handler(Looper.getMainLooper());

    private final class Work {
        final PluginCall call;
        final AtomicBoolean finished = new AtomicBoolean(false);
        LanguageIdentifier identifier;
        Translator translator;
        final Runnable timeout = () -> finish("unavailable", null, null);
        Work(PluginCall call) {
            this.call = call;
            work.add(this);
            handler.postDelayed(timeout, 60000);
        }
        synchronized void closeIdentifier() {
            if (identifier != null) { identifier.close(); identifier = null; }
        }
        void finish(String status, String text, String language) {
            if (!finished.compareAndSet(false, true)) return;
            handler.removeCallbacks(timeout);
            synchronized (this) {
                closeIdentifier();
                if (translator != null) { translator.close(); translator = null; }
            }
            work.remove(this);
            active.decrementAndGet();
            JSObject result = new JSObject();
            result.put("status", status);
            if (text != null) result.put("text", text);
            if (language != null) result.put("language", language);
            call.resolve(result);
        }
    }

    private void status(PluginCall call, String status) {
        JSObject result = new JSObject();
        result.put("status", status);
        call.resolve(result);
    }
    private boolean validate(PluginCall call) {
        String text = call.getString("text");
        if (text == null || text.trim().isEmpty() || text.length() > MAX_CHARS) {
            status(call, "unavailable");
            return false;
        }
        if (active.incrementAndGet() > MAX_ACTIVE) {
            active.decrementAndGet();
            status(call, "busy");
            return false;
        }
        return true;
    }
    private String language(String tag) {
        if (tag == null) return null;
        String lower = tag.toLowerCase(java.util.Locale.ROOT);
        if (lower.startsWith("en-")) lower = "en";
        if (lower.startsWith("zh-")) lower = "zh";
        // Validate against the installed SDK, notably Urdu; no fake passthrough.
        return TranslateLanguage.fromLanguageTag(lower);
    }
    private boolean online(boolean wifiOnly) {
        try {
            ConnectivityManager manager = (ConnectivityManager) getContext().getSystemService(Context.CONNECTIVITY_SERVICE);
            Network network = manager.getActiveNetwork();
            NetworkCapabilities capabilities = manager.getNetworkCapabilities(network);
            return capabilities != null
                && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                && capabilities.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)
                && (!wifiOnly || capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI));
        } catch (RuntimeException ignored) { return false; }
    }

    @PluginMethod
    public void detect(PluginCall call) {
        if (!validate(call)) return;
        Work task = new Work(call);
        try {
            task.identifier = LanguageIdentification.getClient(); // bundled model
            task.identifier.identifyLanguage(call.getString("text"))
                .addOnSuccessListener(tag -> {
                    if (task.finished.get()) return;
                    if (tag == null || "und".equals(tag)) task.finish("unavailable", null, null);
                    else task.finish("ready", null, tag);
                })
                .addOnFailureListener(ignored -> task.finish("unavailable", null, null));
        } catch (RuntimeException ignored) { task.finish("unavailable", null, null); }
    }

    @PluginMethod
    public void translate(PluginCall call) {
        if (!validate(call)) return;
        Work task = new Work(call);
        String target = language(call.getString("target"));
        if (target == null || !TARGETS.contains(target)) {
            task.finish("unsupported", null, null);
            return;
        }
        String explicit = call.getString("source");
        if (explicit != null) {
            String source = language(explicit);
            if (source == null) task.finish("unsupported", null, null);
            else translateDetected(task, source, target);
            return;
        }
        try {
            task.identifier = LanguageIdentification.getClient();
            task.identifier.identifyLanguage(call.getString("text"))
                .addOnSuccessListener(tag -> {
                    if (task.finished.get()) return;
                    task.closeIdentifier();
                    String source = language(tag);
                    if (tag == null || "und".equals(tag)) task.finish("unavailable", null, null);
                    else if (source == null) task.finish("unsupported", null, null);
                    else translateDetected(task, source, target);
                })
                .addOnFailureListener(ignored -> task.finish("unavailable", null, null));
        } catch (RuntimeException ignored) { task.finish("unavailable", null, null); }
    }

    private void translateDetected(Work task, String source, String target) {
        if (task.finished.get()) return;
        if (source.equals(target)) {
            // Not a translation: source language has been explicitly identified.
            task.finish("already-localized", task.call.getString("text"), source);
            return;
        }
        try {
            RemoteModelManager.getInstance().getDownloadedModels(TranslateRemoteModel.class)
                .addOnSuccessListener(models -> {
                    if (task.finished.get()) return;
                    boolean sourcePresent = "en".equals(source);
                    boolean targetPresent = "en".equals(target);
                    for (TranslateRemoteModel model : models) {
                        if (source.equals(model.getLanguage())) sourcePresent = true;
                        if (target.equals(model.getLanguage())) targetPresent = true;
                    }
                    if (!sourcePresent || !targetPresent) {
                        if (!Boolean.TRUE.equals(task.call.getBoolean("allowDownload", false))) {
                            task.finish("download-required", null, source);
                            return;
                        }
                        boolean wifiOnly = !Boolean.FALSE.equals(task.call.getBoolean("wifiOnly", true));
                        if (!online(wifiOnly)) {
                            task.finish(online(false) ? "download-required" : "offline", null, source);
                            return;
                        }
                    }
                    performTranslation(task, source, target, sourcePresent && targetPresent);
                })
                .addOnFailureListener(ignored -> task.finish("unavailable", null, null));
        } catch (RuntimeException ignored) { task.finish("unavailable", null, null); }
    }

    private void performTranslation(Work task, String source, String target, boolean modelsReady) {
        if (task.finished.get()) return;
        try {
            synchronized (task) {
                if (task.finished.get()) return;
                task.translator = Translation.getClient(new TranslatorOptions.Builder()
                    .setSourceLanguage(source).setTargetLanguage(target).build());
            }
            if (modelsReady) translateReady(task, source);
            else {
                DownloadConditions.Builder builder = new DownloadConditions.Builder();
                if (!Boolean.FALSE.equals(task.call.getBoolean("wifiOnly", true))) builder.requireWifi();
                task.translator.downloadModelIfNeeded(builder.build())
                    .addOnSuccessListener(ignored -> translateReady(task, source))
                    .addOnFailureListener(ignored -> task.finish(online(false) ? "download-required" : "offline", null, source));
            }
        } catch (RuntimeException ignored) { task.finish("unavailable", null, null); }
    }
    private void translateReady(Work task, String source) {
        if (task.finished.get()) return;
        try {
            task.translator.translate(task.call.getString("text"))
                .addOnSuccessListener(text -> {
                    if (text == null || text.trim().isEmpty() || text.length() > MAX_CHARS * 2) task.finish("unavailable", null, null);
                    else task.finish("ready", text, source);
                })
                .addOnFailureListener(ignored -> task.finish("unavailable", null, null));
        } catch (RuntimeException ignored) { task.finish("unavailable", null, null); }
    }
    @Override
    protected void handleOnDestroy() {
        for (Work task : work.toArray(new Work[0])) task.finish("unavailable", null, null);
        super.handleOnDestroy();
    }
}
