package com.saintangelsstories.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.drawable.AdaptiveIconDrawable;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.ParcelFileDescriptor;
import android.os.SystemClock;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.google.firebase.FirebaseApp;

import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Actual packaged Capacitor app, on a fresh rooted disposable AOSP emulator.
 * Device IPv4/IPv6 OUTPUT must already be denied before target installation and
 * first launch. No replacement WebViewClient, fake Firebase state, test Auth,
 * network probes, purchases, seeded story, AI, or service calls are used.
 * A PASS proves ONLY local resources and genuine signed-out cold boot/restart.
 * Any dependency on remote ES imports/Auth bootstrap is a real FAIL/BLOCKED.
 */
@RunWith(AndroidJUnit4.class)
public class NativeOfflineBootTest {
    private ActivityScenario<MainActivity> scenario;
    private File evidence;

    @Test
    public void actualOfflineColdStartAssetsIconsAndRestart() throws Exception {
        assertEquals("Explicit opt-in required; never silently skip", "true",
                InstrumentationRegistry.getArguments().getString("runNativeOfflineTest"));
        String phase = InstrumentationRegistry.getArguments().getString("offlinePhase", "cold-start");
        assertTrue("Known phase only", phase.equals("cold-start") || phase.equals("process-restart"));
        String device = (Build.FINGERPRINT + " " + Build.MODEL + " " + Build.PRODUCT)
                .toLowerCase(Locale.ROOT);
        // AOSP image names change (including sdk_phone64); require the genuine
        // emulator property instead of treating a product-name substring as proof.
        String qemu = shell("getprop ro.kernel.qemu").trim();
        assertEquals("Disposable QEMU emulator required; build=" + device, "1", qemu);
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        assertEquals("com.saintangelsstories.app", target.getPackageName());
        assertEquals("Actual native Firebase application initialized from packaged resources",
                "saint-angels-stories", FirebaseApp.getInstance().getOptions().getProjectId());
        assertEquals("Native registration matches the shipped Android app",
                "1:243378344172:android:976c091cff800095b155c9",
                FirebaseApp.getInstance().getOptions().getApplicationId());
        Class<?> targetBuildConfig = target.getClassLoader().loadClass("com.saintangelsstories.app.BuildConfig");
        assertFalse("Installed APK native billing remains source-disabled",
                targetBuildConfig.getField("GOOGLE_PLAY_BILLING_ENABLED").getBoolean(null));
        evidence = new File(target.getExternalFilesDir(null), "offline-evidence/" + phase);
        assertTrue("Evidence directory", evidence.isDirectory() || evidence.mkdirs());
        write("emulator-identity.txt", "ro.kernel.qemu=" + qemu + "\n" + device);
        requireFirewall("before-launch");
        verifyAssetsAndResources(target);
        try {
            scenario = ActivityScenario.launch(MainActivity.class);
            waitForBoot("cold-start");
            screenshot("cold-start.png");
            String installedVersion = target.getPackageManager().getPackageInfo(target.getPackageName(), 0).versionName;
            requireJs("Displayed runtime version equals actual installed APK versionName",
                    "return window.SAINT_ANGELS_APP_VERSION === " + JSONObject.quote(installedVersion) + ";");
            if (phase.equals("cold-start")) {
                requireJs("Fresh WebView storage", "return localStorage.getItem('native-offline-restart-proof') === null;");
            } else {
                requireJs("Real process restart preserved prior WebView storage",
                        "return localStorage.getItem('native-offline-restart-proof') === 'local-only';");
            }
            requireJs("Write local restart marker without account or preferences",
                    "localStorage.setItem('native-offline-restart-proof', 'local-only'); return true;");
            write("cold-start.json", execute("return {url: location.href, ready: document.readyState, "
                    + "startup: window.__nativeOfflineProbe.state.startupState, "
                    + "page: window.__nativeOfflineProbe.state.currentPage};").toString(2));
            requireFirewall("after-cold-start");
            scenario.close();
            scenario = null;
            scenario = ActivityScenario.launch(MainActivity.class);
            waitForBoot("restart");
            requireJs("Actual Activity close/reopen preserves local storage",
                    "return localStorage.getItem('native-offline-restart-proof') === 'local-only';");
            requireJs("No account, children, generation or billing activation",
                    "const s = window.__nativeOfflineProbe.state; return s.currentUser === null && "
                    + "s.cachedChildren.length === 0 && !s.isGenerating && !s.generationInProgress && "
                    + "window.SAINT_ANGELS_GOOGLE_PLAY_BILLING_ENABLED === false && "
                    + "window.SAINT_ANGELS_OTA_ENABLED === false;");
            screenshot("restart.png");
            requireFirewall("after-restart");
            write("scope.txt", "PASS: local assets/resources and genuine signed-out offline cold-start/restart.\n"
                    + "Not an authenticated Firebase/Auth/AppCheck/SMS/payment/AI proof.\n");
        } finally {
            if (scenario != null) {
                try {
                    write("final-dom.json", execute("return {url: location.href, ready: document.readyState, "
                            + "title: document.title, text: document.body?.innerText.slice(0, 400), "
                            + "probeError: window.__nativeOfflineProbe?.error, "
                            + "probeStartup: window.__nativeOfflineProbe?.state?.startupState, "
                            + "probePage: window.__nativeOfflineProbe?.state?.currentPage, "
                            + "authHeight: document.getElementById('authScreen')?.getBoundingClientRect().height};").toString(2));
                    screenshot("final.png");
                } finally {
                    scenario.close();
                    scenario = null;
                }
            }
        }
    }

    private void verifyAssetsAndResources(Context context) throws Exception {
        JSONObject hashes = new JSONObject();
        for (String path : new String[] {"index.html", "app.js", "runtime-config.js",
                "styles/app-rebuild.css", "favicon.svg", "images/icon-192.png", "images/icon-512.png"}) {
            byte[] content;
            try (InputStream stream = context.getAssets().open("public/" + path)) {
                content = bytes(stream);
            }
            assertTrue("Non-empty shipped asset " + path, content.length > 0);
            StringBuilder hash = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(content)) {
                hash.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            }
            hashes.put(path, hash.toString());
        }
        write("assets-sha256.json", hashes.toString(2));
        Drawable icon = context.getPackageManager().getApplicationIcon(context.getPackageName());
        assertNotNull("Launcher icon resolves from APK resources", icon);
        assertTrue("API 35 uses actual adaptive launcher icon", icon instanceof AdaptiveIconDrawable);
        AdaptiveIconDrawable adaptive = (AdaptiveIconDrawable) icon;
        assertNotNull("Adaptive foreground", adaptive.getForeground());
        assertNotNull("Adaptive background", adaptive.getBackground());
        assertNotNull("Actual native activity layout", context.getResources().getXml(R.layout.activity_main));
        write("native-resources.txt", "Adaptive foreground/background and activity layout resolved from installed APK.");
    }

    private void waitForBoot(String phase) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + 120_000;
        boolean imported = false;
        JSONObject last = null;
        while (SystemClock.elapsedRealtime() < deadline) {
            last = execute("return location.origin === 'https://localhost' && document.readyState === 'complete' "
                    + "&& typeof window.navigateTo === 'function' && window.Capacitor?.getPlatform() === 'android';");
            if (last.optBoolean("value")) {
                if (!imported) {
                    // Read the real shipped singleton; do not seed/replace any Auth state.
                    // WebView evaluateJavascript has an about:blank script base,
                    // so dynamic imports require the actual absolute app origin.
                    execute("window.__nativeOfflineProbe = {}; import(location.origin + '/modules/app-state.js')"
                            + ".then(m => { window.__nativeOfflineProbe.state = m.state; })"
                            + ".catch(e => { window.__nativeOfflineProbe.error = String(e); }); return true;");
                    imported = true;
                }
                last = execute("const p = window.__nativeOfflineProbe; const s = p?.state; "
                        + "const a = document.getElementById('authScreen'); return !p?.error && "
                        + "s?.startupState === 'signed-out' && s.currentUser === null && "
                        + "s.currentPage === 'auth' && a && !a.classList.contains('hidden') && "
                        + "a.getBoundingClientRect().height > 0;");
                if (last.optBoolean("value")) {
                    requireJs("Packaged stylesheet actually loaded in real WebView",
                            "return [...document.styleSheets].some(s => s.href?.startsWith(location.origin + '/styles/app-rebuild.css'));");
                    execute("window.__nativeOfflineProbe.icons = ['/favicon.svg', '/images/icon-192.png', '/images/icon-512.png']"
                            + ".map(path => { const image = new Image(); image.src = path; return image; }); return true;");
                    long iconsDeadline = SystemClock.elapsedRealtime() + 15_000;
                    while (SystemClock.elapsedRealtime() < iconsDeadline) {
                        if (execute("return window.__nativeOfflineProbe.icons.every(i => i.complete && i.naturalWidth > 0);")
                                .optBoolean("value")) return;
                        SystemClock.sleep(100);
                    }
                    fail("Packaged WebView favicon/app icons failed offline decode");
                }
            }
            SystemClock.sleep(250);
        }
        fail("FAIL/BLOCKED: shipped " + phase + " does not boot genuinely offline; last=" + last
                + ". Remote Firebase/ES bootstrap is not mocked or allowed.");
    }

    private void requireFirewall(String phase) throws Exception {
        String root = shell("su 0 id");
        write("root-" + phase + ".txt", root);
        assertTrue("Root evidence required: " + root, root.contains("uid=0(root)"));
        for (String tool : new String[] {"iptables", "ip6tables"}) {
            String output = shell("su 0 " + tool + " -w -S OUTPUT");
            String rules = shell("su 0 " + tool + " -w -S SA_OFFLINE");
            write("firewall-" + tool + "-" + phase + ".txt", output + "\n" + rules);
            String[] lines = output.trim().split("\\r?\\n");
            assertTrue(tool + " OUTPUT listing missing: " + output, lines.length >= 2);
            assertEquals(tool + " deny chain must be first rule", "-A OUTPUT -j SA_OFFLINE", lines[1]);
            String[] chain = rules.trim().split("\\r?\\n");
            assertEquals(tool + " exactly two rules in offline chain", 3, chain.length);
            assertEquals(tool + " chain declaration", "-N SA_OFFLINE", chain[0]);
            assertEquals(tool + " only loopback may return", "-A SA_OFFLINE -o lo -j RETURN", chain[1]);
            assertTrue(tool + " unconditional deny is last: " + chain[2], chain[2].matches(
                    "-A SA_OFFLINE -j REJECT(?: --reject-with (?:icmp-port-unreachable|icmp6-port-unreachable))?"));
        }
    }

    private String shell(String command) throws Exception {
        // UiAutomation does not provide an interactive shell parser: use plain
        // argv-only commands, never embedded quotes/pipes or assumed exit status.
        try (ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation()
                .getUiAutomation().executeShellCommand(command);
             InputStream stream = new ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            return new String(bytes(stream), StandardCharsets.UTF_8);
        }
    }

    private void screenshot(String name) throws Exception {
        Bitmap bitmap = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot();
        assertNotNull("Actual device screenshot", bitmap);
        try (FileOutputStream output = new FileOutputStream(new File(evidence, name))) {
            assertTrue("Screenshot PNG", bitmap.compress(Bitmap.CompressFormat.PNG, 100, output));
        } finally {
            bitmap.recycle();
        }
    }

    private void write(String name, String text) throws Exception {
        try (FileOutputStream output = new FileOutputStream(new File(evidence, name))) {
            output.write((text + "\n").getBytes(StandardCharsets.UTF_8));
        }
    }

    private static byte[] bytes(InputStream input) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int count;
        while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
        return output.toByteArray();
    }

    private void requireJs(String description, String body) throws Exception {
        JSONObject result = execute(body);
        assertTrue(description + ": " + result, result.optBoolean("value"));
    }

    private JSONObject execute(String body) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> raw = new AtomicReference<>();
        String js = "(() => { try { return JSON.stringify({ok: true, value: (() => {" + body
                + "})()}); } catch(e) { return JSON.stringify({ok:false,error:String(e)}); } })()";
        scenario.onActivity(activity -> {
            WebView webView = activity.getBridge().getWebView();
            assertNotNull("Real Capacitor WebView", webView);
            webView.evaluateJavascript(js, value -> { raw.set(value); done.countDown(); });
        });
        assertTrue("WebView callback", done.await(15, TimeUnit.SECONDS));
        Object decoded = new JSONTokener(raw.get()).nextValue();
        assertTrue("WebView JSON string: " + raw.get(), decoded instanceof String);
        JSONObject result = new JSONObject((String) decoded);
        assertTrue("Actual JavaScript error: " + result, result.optBoolean("ok"));
        return result;
    }
}
