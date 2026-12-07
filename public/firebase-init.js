// Saint Angels Stories — Firebase Initialization
// Single module that owns Firebase app/auth/db instances.
// Import { auth, db } from here — never call initializeApp() again elsewhere.

import { initializeApp, getApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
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
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import {
  initializeAppCheck,
  ReCaptchaEnterpriseProvider,
  getToken as _getAppCheckTokenInternal,
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app-check.js";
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
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js";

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
// App Check — reCAPTCHA Enterprise
// MUST be initialized before getAuth() / getFirestore() so that Firebase
// automatically attaches App Check tokens to all Auth and Firestore calls.
// Skipped on localhost so local dev works without reCAPTCHA domain registration.
// =============================================================================
const _isLocalhost = typeof location !== "undefined" &&
  (location.hostname === "localhost" || location.hostname === "127.0.0.1");

let _appCheck = null;
// Properly initialize App Check with manual refresh to stop background 400 noise in the console.
if (!_isLocalhost) {
  try {
    _appCheck = initializeAppCheck(_app, {
      // Correct reCAPTCHA Enterprise key for production
      provider: new ReCaptchaEnterpriseProvider("6Lfqv-opAAAAAIzaSyAoNxcJTiqah_Ig_1THapgWIYY3Y-nPWj8"),
      isTokenAutoRefreshEnabled: false, // Disable auto-refresh to stop background noise
    });
    console.log("[AppCheck] Initialized (manual refresh mode)");
  } catch (e) {
    console.warn("[AppCheck] init skipped:", e.message);
    _appCheck = null;
  }
}

export const auth = getAuth(_app);
export const db = getFirestore(_app);

// Helper: persist a short diagnostic object to localStorage (if available)
function _saveClientDiagnostic(key, obj) {
  try { localStorage.setItem(key, JSON.stringify(obj)); } catch { /* ignore */ }
}

// Persistence is an enhancement, never a prerequisite for authentication.
// Some WebViews and sandboxed browsers never settle setPersistence().
// Start it without awaiting it so Auth listeners and sign-in remain usable.
setPersistence(auth, browserLocalPersistence)
  .then(() => _saveClientDiagnostic('dt-last-auth-diagnostic', {
    time: new Date().toISOString(),
    persistence: 'browserLocalPersistence',
  }))
  .catch((e) => console.warn('[Firebase] persistence unavailable (non-fatal):', e?.message || e));

// Kept for backward compatibility with older modules; never gates app startup.
export const authReady = Promise.resolve();

export async function getAppCheckToken() {
  // If App Check is disabled or not initialized, return null immediately.
  // This prevents 400 errors from exchangeRecaptchaEnterpriseToken calls.
  if (!_appCheck) return null;
  
  try {
    // Only attempt to get token if we are not on localhost (standard check)
    if (_isLocalhost) return null;

    const result = await _getAppCheckTokenInternal(_appCheck);
    return result.token;
  } catch (e) {
    // Silently fail as App Check should never block the app's core flow
    return null;
  }
}

// Collect client-side diagnostics about App Check + Auth for mobile debugging.
export async function collectAuthDiagnostics() {
  const diag = { time: new Date().toISOString(), userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null };
  try {
    diag.appCheck = !!_appCheck;
    diag.appCheckToken = await getAppCheckToken().catch(() => null);
  } catch (e) {
    diag.appCheckError = String(e?.message || e);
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
