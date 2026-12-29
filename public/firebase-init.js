// Saint Angels Stories — Firebase Initialization
// Single module that owns Firebase app/auth/db instances.
// Import { auth, db } from here — never call initializeApp() again elsewhere.

import { initializeApp, getApp, getApps } from "./vendor/firebase/10.12.5/firebase-app.js";
import {
  getAuth,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  setPersistence,
  browserLocalPersistence,
  EmailAuthProvider,
  reauthenticateWithCredential,
  RecaptchaVerifier,
  signInWithPhoneNumber,
} from "./vendor/firebase/10.12.5/firebase-auth.js";
import {
  initializeAppCheck,
  CustomProvider,
  ReCaptchaEnterpriseProvider,
  getToken as _getAppCheckTokenInternal,
} from "./vendor/firebase/10.12.5/firebase-app-check.js";
import {
  getFirestore,
  doc,
  getDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  collection,
  addDoc,
  query,
  where,
  orderBy,
  limit,
  getDocs,
  serverTimestamp,
  arrayUnion,
  arrayRemove,
  enableIndexedDbPersistence,
} from "./vendor/firebase/10.12.5/firebase-firestore.js";

const firebaseConfig = globalThis.__FIREBASE_CONFIG__ || null;
if (!firebaseConfig || !firebaseConfig.apiKey || !firebaseConfig.projectId || !firebaseConfig.appId) {
  throw new Error("Firebase is not configured. Provide FIREBASE_API_KEY, FIREBASE_PROJECT_ID, FIREBASE_APP_ID, and the remaining Firebase runtime values before release.");
}

// =============================================================================
// Initialization Guard — prevent accidental duplicate Firebase instances
// =============================================================================
// In development, warn if someone tries to initialize Firebase again
const _debugWarnDuplicateInit = () => {
  if (typeof window !== 'undefined' && localStorage.getItem('dt-firebase-debug') === '1') {
    console.warn('[Firebase Guard] Duplicate initialization attempt detected');
  }
};

// Only initialize if no app exists yet
let _app;
if (getApps().length === 0) {
  _app = initializeApp(firebaseConfig);
} else {
  _debugWarnDuplicateInit();
  _app = getApp(); // Return existing instance
}

// =============================================================================
// App Check — native Play Integrity on Android, reCAPTCHA Enterprise on the web
// MUST be initialized before getAuth() / getFirestore() so that Firebase
// automatically attaches App Check tokens to all Auth and Firestore calls.
// Only browser localhost is skipped. Capacitor's https://localhost is production.
// =============================================================================
const _isLocalhost = typeof location !== "undefined" &&
  (location.hostname === "localhost" || location.hostname === "127.0.0.1");
const _isNativeAndroid = globalThis.Capacitor?.getPlatform?.() === "android";

let _appCheck = null;
let _appCheckError = null;
let _nativeAppCheckProvider = "native";
const _safeAppCheckErrorCodes = new Set([
  "APP_CHECK_BRIDGE_UNAVAILABLE", "APP_CHECK_SDK_UNAVAILABLE",
  "APP_CHECK_INVALID_TOKEN", "APP_CHECK_TOKEN_FAILED", "APP_CHECK_FAILED",
  "appCheck/already-initialized", "appCheck/use-before-activation",
  "appCheck/fetch-network-error", "appCheck/fetch-parse-error",
  "appCheck/fetch-status-error", "appCheck/recaptcha-error", "appCheck/throttled",
]);
function _recordAppCheckError(error) {
  // An SDK/native code is untrusted too: persist only known, fixed labels.
  const code = _safeAppCheckErrorCodes.has(error?.code) ? error.code : "APP_CHECK_FAILED";
  _appCheckError = {
    time: new Date().toISOString(),
    provider: _isNativeAndroid ? _nativeAppCheckProvider : "recaptchaEnterprise",
    code,
  };
  _saveClientDiagnostic("dt-last-app-check-diagnostic", _appCheckError);
  return code;
}

async function _getNativeAppCheckToken(forceRefresh = false) {
  try {
    // Look up the bridge on each call: it may register after early WebView boot.
    // The already-initialized CustomProvider can then recover without reinitializing.
    const nativeAppCheck = globalThis.Capacitor?.Plugins?.NativeAppCheck;
    if (typeof nativeAppCheck?.getToken !== "function") {
      throw Object.assign(new Error("Native App Check bridge is unavailable"), {
        code: "APP_CHECK_BRIDGE_UNAVAILABLE",
      });
    }
    const result = await nativeAppCheck.getToken({ forceRefresh });
    if (result?.provider === "debug" || result?.provider === "playIntegrity") {
      _nativeAppCheckProvider = result.provider;
    }
    // Preserve the SDK-issued expiry; never fabricate a token or its TTL.
    if (typeof result?.token !== "string" || !result.token.trim() ||
        !Number.isFinite(result.expireTimeMillis) || result.expireTimeMillis <= Date.now()) {
      throw Object.assign(new Error("Native App Check returned an invalid token"), {
        code: "APP_CHECK_INVALID_TOKEN",
      });
    }
    _appCheckError = null;
    return { token: result.token, expireTimeMillis: result.expireTimeMillis };
  } catch (error) {
    const code = _recordAppCheckError(error);
    // Firebase may log provider failures. Never give it a raw native exception.
    throw Object.assign(new Error("Native App Check token unavailable"), { code });
  }
}

function _requiredAppCheckError(code) {
  return Object.assign(new Error(code === "STORY_APP_CHECK_REQUIRED"
    ? "App Check is required to generate a story."
    : "App Check verification failed. Please try again."), {
    name: "StoryAppCheckError",
    code,
  });
}

if (_isNativeAndroid || !_isLocalhost) {
  try {
    const provider = _isNativeAndroid
      ? new CustomProvider({
          // CustomProvider receives no refresh argument from the web SDK.
          // Service/auto-refresh calls use the native SDK cache normally.
          getToken: () => _getNativeAppCheckToken(false),
        })
      : new ReCaptchaEnterpriseProvider("6Lfqv-opAAAAAIzaSyAoNxcJTiqah_Ig_1THapgWIYY3Y-nPWj8");
    _appCheck = initializeAppCheck(_app, {
      provider,
      isTokenAutoRefreshEnabled: _isNativeAndroid,
    });
    console.log(`[AppCheck] Initialized (${_isNativeAndroid ? "native Firebase" : "reCAPTCHA Enterprise"})`);
  } catch (e) {
    _recordAppCheckError(e);
    console.warn("[AppCheck] initialization failed:", _appCheckError.code);
    _appCheck = null;
  }
}

export const auth = getAuth(_app);
export const db = getFirestore(_app);
if (typeof enableIndexedDbPersistence === "function") {
  enableIndexedDbPersistence(db).catch((error) => {
    // Persistence can be unavailable in private browsing or a multi-tab race;
    // memory/network Firestore remains usable in those cases.
    console.warn("[Firebase] local cache unavailable:", error?.code || "unknown");
  });
}

// Helper: persist a short diagnostic object to localStorage (if available)
function _saveClientDiagnostic(key, obj) {
  try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ }
}

// Auth consumers await this promise before loading profile state. This avoids
// the first observer racing Firebase's persistence setup in Android WebView.
export const authReady = setPersistence(auth, browserLocalPersistence)
  .then(() => _saveClientDiagnostic('dt-last-auth-diagnostic', {
    time: new Date().toISOString(),
    persistence: 'browserLocalPersistence',
  }))
  .catch((e) => {
    console.warn('[Firebase] persistence unavailable (non-fatal):', e?.message || e);
  });

export async function getAppCheckToken(options = {}) {
  // Preserve no-argument nullable callers and accept the old SDK-style boolean.
  const { forceRefresh = false, required = false } = typeof options === "boolean"
    ? { forceRefresh: options } : (options || {});
  if (!_appCheck) {
    if (required) throw _requiredAppCheckError("STORY_APP_CHECK_REQUIRED");
    return null;
  }

  try {
    if (!_isNativeAndroid && typeof _getAppCheckTokenInternal !== "function") {
      throw Object.assign(new Error("App Check SDK is unavailable"), {
        code: "APP_CHECK_SDK_UNAVAILABLE",
      });
    }
    // Direct native requests retain their own refresh flag. A shared mutable flag
    // on CustomProvider would race with concurrent requests/SDK auto-refresh.
    const result = _isNativeAndroid
      ? await _getNativeAppCheckToken(forceRefresh === true)
      : await _getAppCheckTokenInternal(_appCheck, forceRefresh === true);
    if (typeof result?.token !== "string" || !result.token.trim()) {
      throw Object.assign(new Error("App Check returned an invalid token"), {
        code: "APP_CHECK_INVALID_TOKEN",
      });
    }
    _appCheckError = null;
    return result.token;
  } catch (e) {
    const code = _recordAppCheckError(e);
    if (required) {
      throw _requiredAppCheckError(code === "APP_CHECK_BRIDGE_UNAVAILABLE" ||
        code === "APP_CHECK_SDK_UNAVAILABLE" || code === "appCheck/use-before-activation"
        ? "STORY_APP_CHECK_REQUIRED" : "STORY_APP_CHECK_FAILED");
    }
    return null;
  }
}

// Collect client-side diagnostics about App Check + Auth for mobile debugging.
export async function collectAuthDiagnostics() {
  const diag = { time: new Date().toISOString(), userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null };
  try {
    diag.appCheck = !!_appCheck;
    diag.appCheckProvider = _isNativeAndroid ? _nativeAppCheckProvider : (_isLocalhost ? "browserLocalhost" : "recaptchaEnterprise");
    diag.appCheckTokenPresent = !!(await getAppCheckToken());
    if (_isNativeAndroid) diag.appCheckProvider = _nativeAppCheckProvider;
    if (_appCheckError) diag.appCheckError = _appCheckError.code;
  } catch (e) {
    diag.appCheckError = String(e?.code || "APP_CHECK_FAILED");
  }
  try {
    diag.currentUser = auth.currentUser ? { uid: auth.currentUser.uid, email: auth.currentUser.email ?? null } : null;
  } catch (e) {
    diag.currentUserError = String(e?.message || e);
  }
  try {
    // Attempt to read id token (non-blocking)
    if (auth.currentUser) {
      diag.idTokenPresent = !!(await auth.currentUser.getIdToken().catch(() => null));
    }
  } catch (e) {
    diag.idTokenError = String(e?.message || e);
  }
  _saveClientDiagnostic('dt-last-auth-diagnostic', diag);
  return diag;
}

// =============================================================================
// Re-export Firebase functions so consuming modules have one import source.
// All functions must come from this file to maintain singleton pattern.
// =============================================================================

export {
  // Auth
  signInWithEmailAndPassword,
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  
  // Firestore - Document operations
  doc,
  getDoc,
  updateDoc,
  setDoc,
  deleteDoc,
  
  // Firestore - Collection operations
  collection,
  addDoc,
  
  // Firestore - Query operations
  query,
  where,
  orderBy,
  limit,
  getDocs,
  
  // Firestore - Helpers
  serverTimestamp,
  arrayUnion,
  arrayRemove,
};

// =============================================================================
// Runtime Safeguard — prevent future duplicate initialization regressions
// =============================================================================
// Validates that all Firebase instances in memory are the unified instance.
// Runs once on module load to catch initialization errors early.
// In development (localStorage debug flag), logs the status.

const _isDevMode = () => {
  try {
    return typeof window !== 'undefined' && localStorage.getItem('dt-firebase-debug') === '1';
  } catch {
    return false;
  }
};

const _validateSingleton = () => {
  const apps = getApps();
  if (apps.length !== 1) {
    const msg = `[Firebase] ERROR: Expected 1 Firebase app instance, found ${apps.length}. Check for duplicate initializeApp() calls.`;
    console.error(msg);
    if (_isDevMode()) console.trace('[Firebase] Stack trace for duplicate init debugging');
  } else if (_isDevMode()) {
    console.info('[Firebase] ✓ Singleton validation passed: 1 instance, all modules connected');
  }
};

// Run validation on module load
_validateSingleton();
