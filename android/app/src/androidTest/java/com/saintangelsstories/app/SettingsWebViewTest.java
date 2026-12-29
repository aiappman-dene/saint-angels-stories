package com.saintangelsstories.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;
import static org.junit.Assume.assumeTrue;

import android.os.Build;
import android.os.SystemClock;
import android.webkit.WebView;

import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Opt-in integration test of the packaged app, not a mock WebView or browser page.
 * Run only on a fresh emulator with -e runSettingsUiTest true and this class selected.
 * Remote Firebase ES modules must load during boot. After signed-out boot settles,
 * the test blocks fetch, XMLHttpRequest and sendBeacon before opening the reader
 * (which normally POSTs telemetry). No login, cloud save or generation is invoked.
 */
@RunWith(AndroidJUnit4.class)
public class SettingsWebViewTest {
    private static final long BOOT_TIMEOUT_MS = 120_000;
    private static final long UI_TIMEOUT_MS = 15_000;
    private ActivityScenario<MainActivity> scenario;

    @Test
    public void settingsSwitchesGermanReaderSyncAndActivityReopen() throws Exception {
        assumeTrue("Explicit emulator opt-in required", "true".equals(
                InstrumentationRegistry.getArguments().getString("runSettingsUiTest")));
        String device = (Build.FINGERPRINT + " " + Build.MODEL + " " + Build.PRODUCT)
                .toLowerCase(Locale.ROOT);
        assertTrue("Use a disposable emulator, never a user's device",
                device.contains("generic") || device.contains("sdk_gphone")
                        || device.contains("emulator"));
        assertEquals("com.saintangelsstories.app", InstrumentationRegistry
                .getInstrumentation().getTargetContext().getPackageName());

        try {
            openAndWaitForSignedOutBoot();
            requireJs("Fresh emulator preference state",
                    "return localStorage.getItem('dt-dyslexia') !== '1' && "
                            + "localStorage.getItem('dt-neuro') !== '1' && "
                            + "localStorage.getItem('readingDyslexia') === null && "
                            + "localStorage.getItem('dt-lang') === null;");
            openSettings();
            assertModes(false, false);

            // Exercise actual checkbox click/change handlers, not preference setters.
            click("#dyslexiaToggle");
            assertModes(true, false);
            click("#neuroToggle");
            assertModes(true, true);
            requireJs("Both switches persist enabled independently",
                    "return localStorage.getItem('dt-dyslexia') === '1' && "
                            + "localStorage.getItem('dt-neuro') === '1';");

            click("#settingsLangGrid [data-lang='de']");
            assertGerman();
            seedAndOpenReader();
            assertModes(true, true);
            requireJs("Reader uses dyslexia font and calm motion CSS",
                    "const p = document.querySelector('#readingText .story-paragraph'); "
                            + "const css = getComputedStyle(p); "
                            + "return css.fontFamily.includes('OpenDyslexic') && "
                            + "css.animationName === 'none' && css.transitionDuration === '0s' && "
                            + "document.querySelectorAll('#readingText .story-paragraph.hidden').length === 0;");

            // Reader -> Settings: the reader's font button updates the same canonical state.
            click("#toggleDyslexiaFont");
            assertModes(false, true);
            requireJs("Reader off persists canonical zero and removes legacy state",
                    "return localStorage.getItem('dt-dyslexia') === '0' && "
                            + "localStorage.getItem('readingDyslexia') === null;");
            click("#backFromReading");
            openSettings();
            assertModes(false, true);

            // Settings -> Reader: turn dyslexia on again, and neuro off/on independently.
            click("#dyslexiaToggle");
            click("#neuroToggle");
            assertModes(true, false);
            requireJs("Neuro off persists explicitly",
                    "return localStorage.getItem('dt-neuro') === '0';");
            click("#neuroToggle");
            seedAndOpenReader();
            assertModes(true, true);
            click("#backFromReading");

            // Close the real activity and launch a new one, preserving WebView storage.
            // Do not use recreate(), reload(), reinstall(), or seed preferences on reopen.
            scenario.close();
            scenario = null;
            openAndWaitForSignedOutBoot();
            openSettings();
            assertModes(true, true);
            assertGerman();
            requireJs("Enabled preferences survive activity close/reopen",
                    "return localStorage.getItem('dt-dyslexia') === '1' && "
                            + "localStorage.getItem('dt-neuro') === '1';");
            seedAndOpenReader();
            assertModes(true, true);

            // Also prove an explicit off survives a second close/reopen.
            click("#toggleDyslexiaFont");
            click("#backFromReading");
            openSettings();
            click("#neuroToggle");
            assertModes(false, false);
            scenario.close();
            scenario = null;
            openAndWaitForSignedOutBoot();
            openSettings();
            assertModes(false, false);
            assertGerman();
            requireJs("Disabled preferences survive activity close/reopen",
                    "return localStorage.getItem('dt-dyslexia') === '0' && "
                            + "localStorage.getItem('dt-neuro') === '0' && "
                            + "localStorage.getItem('readingDyslexia') === null;");
            seedAndOpenReader();
            assertModes(false, false);
            requireJs("Test never acquires an account or starts generation",
                    "const s = window.__settingsUiTest.state; "
                            + "return s.currentUser === null && s.cachedChildren.length === 0 && "
                            + "!s.isGenerating && !s.generationInProgress;");
        } finally {
            if (scenario != null) scenario.close();
        }
    }

    private void openAndWaitForSignedOutBoot() throws Exception {
        scenario = ActivityScenario.launch(MainActivity.class);
        // MainActivity extends BridgeActivity: access its actual Capacitor WebView on
        // the activity/UI thread. Firebase's observer may run after globals exist.
        waitForJs("Packaged app globals (requires modern WebView and Firebase CDN network)",
                "return document.readyState === 'complete' && "
                        + "typeof window.navigateTo === 'function' && "
                        + "typeof window.enterReadingMode === 'function';", BOOT_TIMEOUT_MS);
        execute("window.__settingsUiTest = {ready: false}; "
                + "import(new URL('/modules/app-state.js', location.href).href).then(({state}) => { "
                + "window.__settingsUiTest.state = state; window.__settingsUiTest.ready = true; "
                + "}).catch(e => { window.__settingsUiTest.error = String(e); }); return true;");
        waitForJs("Firebase signed-out observer completed before Settings navigation",
                "const h = window.__settingsUiTest; if (h.error) throw new Error(h.error); "
                        + "return h.ready && h.state.currentPage === 'auth' && h.state.currentUser === null;",
                BOOT_TIMEOUT_MS);
        requireJs("Real packaged Capacitor Android app at localhost",
                "return location.origin === 'https://localhost' && "
                        + "window.Capacitor.getPlatform() === 'android';");
        // Test-only guard: allow bootstrap module downloads, but no subsequent API,
        // Firestore/auth XHR, telemetry or story-generation requests from this test.
        execute("window.__settingsUiTest.blockedRequests = []; "
                + "const block = url => { window.__settingsUiTest.blockedRequests.push(String(url)); }; "
                + "window.fetch = (input) => { block(typeof input === 'string' ? input : input.url); "
                + "return Promise.reject(new Error('Network disabled by SettingsWebViewTest')); }; "
                + "XMLHttpRequest.prototype.send = function() { "
                + "block('XMLHttpRequest'); throw new Error('Network disabled by SettingsWebViewTest'); }; "
                + "Object.defineProperty(navigator, 'sendBeacon', { configurable: true, "
                + "value: url => { block(url); return false; } }); return true;");
    }

    private void openSettings() throws Exception {
        execute("window.navigateTo('settings'); return true;");
        waitForJs("Settings is the visible app page",
                "return window.__settingsUiTest.state.currentPage === 'settings' && "
                        + "!document.getElementById('pageSettings').classList.contains('hidden');",
                UI_TIMEOUT_MS);
    }

    private void seedAndOpenReader() throws Exception {
        // Only story text is seeded into the real singleton; preferences and UI are
        // always changed through DOM controls. No child/account/library fixture.
        execute("const s = window.__settingsUiTest.state; "
                + "if (s.currentUser !== null || s.cachedChildren.length) throw new Error('Not a fresh guest'); "
                + "s.currentStoryTitle = 'Emulator fixture'; "
                + "s.currentStoryText = 'Ein kleiner Stern leuchtete ruhig.\\nDer Mond wuenschte eine gute Nacht.'; "
                + "s.currentStoryChildName = ''; s.currentStoryMode = 'sleepy'; "
                + "window.enterReadingMode(); return true;");
        waitForJs("Fixture appears in real full-screen reader",
                "return !document.getElementById('readingMode').classList.contains('hidden') && "
                        + "document.getElementById('readingTitle').textContent === 'Emulator fixture' && "
                        + "document.querySelectorAll('#readingText .story-paragraph').length === 2 && "
                        + "document.getElementById('readingText').textContent.includes('Ein kleiner Stern');",
                UI_TIMEOUT_MS);
        requireJs("Reader telemetry was intercepted, not sent to the cloud",
                "return window.__settingsUiTest.blockedRequests.some(url => url.includes('/track')); ");
    }

    private void assertModes(boolean dyslexia, boolean neuro) throws Exception {
        String d = Boolean.toString(dyslexia);
        String n = Boolean.toString(neuro);
        waitForJs("Settings/body/reader synchronized: dyslexia=" + d + ", neuro=" + n,
                "const reader = document.getElementById('readingMode'); "
                        + "const font = document.getElementById('toggleDyslexiaFont'); "
                        + "return document.getElementById('dyslexiaToggle').checked === " + d
                        + " && document.getElementById('neuroToggle').checked === " + n
                        + " && document.body.classList.contains('dyslexia') === " + d
                        + " && document.body.classList.contains('neuro') === " + n
                        + " && reader.classList.contains('dyslexia') === " + d
                        + " && reader.classList.contains('neuro') === " + n
                        + " && font.classList.contains('active') === " + d
                        + " && font.getAttribute('aria-pressed') === '" + d + "';", UI_TIMEOUT_MS);
    }

    private void assertGerman() throws Exception {
        waitForJs("German document, active language and saved preference",
                "return document.documentElement.lang === 'de' && "
                        + "document.documentElement.dir === 'ltr' && localStorage.getItem('dt-lang') === 'de' && "
                        + "document.querySelector('#settingsLangGrid [data-lang=de]').classList.contains('selected');",
                UI_TIMEOUT_MS);
        assertText("[data-i18n='dyslexia_mode']", "Legasthenie-Modus");
        assertText("[data-i18n='neuro_mode']", "Neurodivergenz-Modus");
        assertText("[data-i18n='reading_exp_heading']", "Leseerlebnis");
        assertText("[data-i18n='reading_page_style']", "Seite-für-Seite-Lesen");
        assertText("[data-i18n='bedtime_reminders_heading']", "🔔 Schlafenszeit-Erinnerungen");
        assertText("[data-i18n='enable_bedtime_reminders']", "Schlafenszeit-Erinnerungen aktivieren");
        assertText("[data-i18n='reminder_time']", "Erinnerungszeit");
        assertText("[data-i18n='anonymous_theme_heading']", "Anonyme Themeninspiration");
        assertText("[data-i18n='allow_anonymous_themes']", "Anonymes Teilen von Themen erlauben");
        assertEquals("Translated sensitivity input placeholder",
                "Zum Beispiel: Stürme, Trennung, Krankenhäuser",
                execute("return document.getElementById('avoidTopicsInput').placeholder;").getString("value"));
    }

    private void assertText(String selector, String expected) throws Exception {
        assertEquals("German text for " + selector, expected,
                execute("return document.querySelector(" + JSONObject.quote(selector)
                        + ").textContent.trim();").getString("value"));
    }

    private void click(String selector) throws Exception {
        execute("const el = document.querySelector(" + JSONObject.quote(selector) + "); "
                + "if (!el || el.disabled) throw new Error('Missing/disabled DOM control'); "
                + "el.scrollIntoView({block: 'center'}); el.click(); return true;");
    }

    private void requireJs(String description, String body) throws Exception {
        JSONObject result = execute(body);
        assertTrue(description + ": " + result, result.optBoolean("value"));
    }

    private void waitForJs(String description, String body, long timeoutMs) throws Exception {
        long deadline = SystemClock.elapsedRealtime() + timeoutMs;
        JSONObject last = null;
        while (SystemClock.elapsedRealtime() < deadline) {
            last = execute(body);
            if (last.optBoolean("value")) return;
            SystemClock.sleep(250);
        }
        fail(description + " timed out; last result=" + last + "; diagnostics="
                + execute("return {url: location.href, readyState: document.readyState, "
                + "userAgent: navigator.userAgent, page: window.__settingsUiTest?.state?.currentPage, "
                + "bodyClasses: document.body.className, text: document.body.innerText.slice(0, 400)};"));
    }

    private JSONObject execute(String body) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        AtomicReference<String> raw = new AtomicReference<>();
        String js = "(() => { try { return JSON.stringify({ok: true, value: (() => {"
                + body + "})()}); } catch (e) { return JSON.stringify({ok: false, error: String(e)}); } })()";
        scenario.onActivity(activity -> {
            WebView webView = activity.getBridge().getWebView();
            assertNotNull("MainActivity Capacitor WebView", webView);
            webView.evaluateJavascript(js, value -> {
                raw.set(value);
                done.countDown();
            });
        });
        assertTrue("WebView.evaluateJavascript callback timed out", done.await(15, TimeUnit.SECONDS));
        Object decoded = new JSONTokener(raw.get()).nextValue();
        assertTrue("Expected JSON string from WebView, got " + raw.get(), decoded instanceof String);
        JSONObject result = new JSONObject((String) decoded);
        assertTrue("App JavaScript failed: " + result, result.optBoolean("ok"));
        return result;
    }
}
