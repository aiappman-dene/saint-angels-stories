// =============================================================================
// Authentication — sign up, log in, log out, password reset, account deletion.
// Depends on: app-state.js, i18n.js, toast.js, Firebase Auth + Firestore CDN
// =============================================================================

import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  doc,
  setDoc,
  auth,
  db,
  getAppCheckToken,
} from "../firebase-init.js?v=20260611a";
import { state } from "./app-state.js";
import { t } from "./i18n.js";
import { showToast } from "./toast.js";

const DIALECT_BRITISH = "en-GB";
const AUTH_OPERATION_TIMEOUT_MS = 15000;
let phoneConfirmation = null;
let phoneRecaptcha = null;

function normalizeUkPhone(value) {
  const raw = String(value || "").trim().replace(/[\s()-]/g, "");
  if (!raw) return "";
  if (raw.startsWith("00")) return `+${raw.slice(2)}`;
  if (raw.startsWith("0")) return `+44${raw.slice(1)}`;
  return raw.startsWith("+") ? raw : `+44${raw}`;
}

export async function sendPhoneCode(phoneValue) {
  const phone = normalizeUkPhone(phoneValue || document.getElementById("phoneNumber")?.value);
  if (!/^\+\d{8,15}$/.test(phone)) {
    showToast(t("auth_phone_invalid"), "error");
    return false;
  }
  try {
    if (!phoneRecaptcha) {
      const container = document.getElementById("phoneRecaptcha");
      if (!container) throw Object.assign(new Error("PHONE_RECAPTCHA_MISSING"), { code: "PHONE_RECAPTCHA_MISSING" });
      phoneRecaptcha = new RecaptchaVerifier(auth, container, { size: "invisible" });
      await phoneRecaptcha.render();
    }
    phoneConfirmation = await withTimeout(signInWithPhoneNumber(auth, phone, phoneRecaptcha), AUTH_OPERATION_TIMEOUT_MS, "auth_timeout_phone");
    showToast(t("auth_phone_code_sent"), "success");
    return true;
  } catch (error) {
    console.error("Phone code request failed:", error);
    showToast(authFailure(error, "auth_phone_failed"), "error");
    try { await phoneRecaptcha?.clear(); } catch { /* noop */ }
    phoneRecaptcha = null;
    return false;
  }
}

export async function verifyPhoneCode(codeValue) {
  const code = String(codeValue || document.getElementById("phoneCode")?.value || "").replace(/\D/g, "");
  if (!/^\d{6}$/.test(code) || !phoneConfirmation) {
    showToast(t("auth_phone_code_invalid"), "error");
    return false;
  }
  try {
    await withTimeout(phoneConfirmation.confirm(code), AUTH_OPERATION_TIMEOUT_MS, "auth_timeout_phone");
    phoneConfirmation = null;
    try { await phoneRecaptcha?.clear(); } catch { /* noop */ }
    phoneRecaptcha = null;
    return true;
  } catch (error) {
    console.error("Phone code verification failed:", error);
    showToast(authFailure(error, "auth_phone_verify_failed"), "error");
    return false;
  }
}

function withTimeout(promise, timeoutMs, messageKey) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      const error = new Error(t(messageKey));
      error.uiMessageKey = messageKey;
      reject(error);
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function authFailure(error, fallbackKey) {
  if (error?.uiMessageKey) return t(error.uiMessageKey);
  if (error?.code === "auth/network-request-failed") return t("auth_network_failed");
  if (error?.code === "auth/too-many-requests") return t("auth_too_many_requests");
  return t(fallbackKey);
}

export async function signup() {
  const email = (document.getElementById("email")?.value || "").trim();
  const password = document.getElementById("password")?.value || "";
  const btn = document.querySelector('[data-action="signup"]');

  if (!email || !password) {
    showToast(t("alert_email_password"), "error");
    return;
  }

  if (password.length < 6) {
    showToast(t("alert_password_length"), "error");
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.dataset.i18n = "auth_signup_loading";
    btn.textContent = t("auth_signup_loading");
  }

  try {
    const userCredential = await withTimeout(
      createUserWithEmailAndPassword(auth, email, password),
      AUTH_OPERATION_TIMEOUT_MS,
      "auth_timeout_signup"
    );
    await setDoc(doc(db, "users", userCredential.user.uid), {
      email,
      subscribed: false,
      children: [],
      storyDialect: DIALECT_BRITISH,
      storyLocale: DIALECT_BRITISH,
      language: null,
      createdAt: new Date().toISOString(),
      welcomeShown: false,
    });
  } catch (error) {
    console.error("Signup failed:", error);
    const message =
      error.code === "auth/email-already-in-use" ? t("auth_email_exists") :
      error.code === "auth/invalid-email" ? t("auth_invalid_email") :
      error.code === "auth/weak-password" ? t("alert_password_length") :
      authFailure(error, "auth_signup_failed");
    showToast(message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.dataset.i18n = "sign_up";
      btn.textContent = t("sign_up");
    }
  }
}

export async function login() {
  const email = (document.getElementById("email")?.value || "").trim();
  const password = document.getElementById("password")?.value || "";
  const btn = document.querySelector('[data-action="login"]');

  if (!email || !password) {
    showToast(t("alert_email_password"), "error");
    return;
  }

  if (btn) {
    btn.disabled = true;
    btn.dataset.i18n = "auth_login_loading";
    btn.textContent = t("auth_login_loading");
  }

  const MAX_RETRIES = 2;
  let attempt = 0;
  let lastError = null;

  while (attempt <= MAX_RETRIES) {
    try {
      await withTimeout(
        signInWithEmailAndPassword(auth, email, password),
        AUTH_OPERATION_TIMEOUT_MS,
        "auth_timeout_login"
      );
      
      // Success!
      try {
        const successDiag = {
          time: new Date().toISOString(),
          uid: auth.currentUser?.uid || null,
          email: auth.currentUser?.email || null,
          userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        };
        localStorage.setItem('dt-last-auth-success', JSON.stringify(successDiag));
      } catch (e) {}

      if (btn) {
        btn.disabled = false;
        btn.dataset.i18n = "log_in";
        btn.textContent = t("log_in");
      }
      return; // Exit function on success
    } catch (error) {
      lastError = error;
      console.error("Login attempt failed", { attempt: attempt + 1, code: error.code || error.message });
      
      // Only retry on network errors
      if (error.code === "auth/network-request-failed" && attempt < MAX_RETRIES) {
        attempt++;
        const delay = attempt * 2000; // 2s, 4s
        showToast(t("auth_retry", { seconds: delay / 1000 }), "info");
        await new Promise(r => setTimeout(r, delay));
        continue;
      }
      
      // If it's a credential error or we're out of retries, break and show error
      break;
    }
  }

  // If we reach here, all attempts failed
  const error = lastError;
  try {
    console.error("Login failed:", error);
    // Persist a short diagnostic record locally so mobile users can share it
    // without remote logging. This helps identify platform-specific issues.
    try {
      const diag = {
        time: new Date().toISOString(),
        code: error.code || null,
        message: error.message || String(error),
        userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : null,
        platform: typeof navigator !== 'undefined' ? navigator.platform : null,
      };
      localStorage.setItem('dt-last-auth-error', JSON.stringify(diag));
    } catch (e) {
      // ignore storage errors
    }

    const message =
      error.code === "auth/user-not-found" ? t("auth_no_account") :
      error.code === "auth/wrong-password" ? t("auth_wrong_password") :
      error.code === "auth/invalid-credential" ? t("auth_invalid_credentials") :
      error.code === "auth/invalid-email" ? t("auth_invalid_email") :
      authFailure(error, "auth_login_failed");

    showToast(message, "error");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.dataset.i18n = "log_in";
      btn.textContent = t("log_in");
    }
  }
}

export async function logout() {
  try {
    await withTimeout(signOut(auth), AUTH_OPERATION_TIMEOUT_MS, "auth_timeout_logout");
  } catch (error) {
    console.error("Logout failed:", error);
    showToast(authFailure(error, "auth_timeout_logout"), "error");
  }
}

export async function resetPassword() {
  const email = document.getElementById("email")?.value;
  if (!email) {
    showToast(t("auth_enter_email"), "error");
    return;
  }

  try {
    await withTimeout(
      sendPasswordResetEmail(auth, email),
      AUTH_OPERATION_TIMEOUT_MS,
      "auth_timeout_reset"
    );
    showToast(t("auth_reset_sent"), "success");
  } catch (err) {
    console.error("Password reset failed:", err.code, err.message);
    const msg =
      err.code === "auth/user-not-found" ? t("auth_no_account_address") :
      err.code === "auth/invalid-email" ? t("auth_invalid_email") :
      authFailure(err, "auth_reset_failed");
    showToast(msg, "error");
  }
}

export function deleteAccount() {
  if (!state.currentUser) {
    showToast(t("alert_delete_logged_in"), "error");
    return;
  }
  if (typeof window.requireParentalGate !== "function" || window.requireParentalGate("static_gate_action_deletion") !== true) return;
  const input = document.getElementById("deletePasswordInput");
  const errEl = document.getElementById("deleteModalError");
  const btn   = document.getElementById("deleteModalConfirmBtn");
  if (input) input.value = "";
  if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }
  if (btn)   { btn.disabled = false; btn.dataset.i18n = "delete_account_heading"; btn.textContent = t("delete_account_heading"); }
  document.getElementById("deleteModal")?.classList.remove("hidden");
  setTimeout(() => input?.focus(), 120);
}

export function closeDeleteModal() {
  document.getElementById("deleteModal")?.classList.add("hidden");
}

export async function confirmDeleteAccount() {
  const input    = document.getElementById("deletePasswordInput");
  const errEl    = document.getElementById("deleteModalError");
  const btn      = document.getElementById("deleteModalConfirmBtn");
  const password = input?.value || "";

  function showErr(key) {
    if (!errEl) return;
    errEl.dataset.i18n = key;
    errEl.textContent = t(key);
    errEl.classList.remove("hidden");
  }

  if (!password) { showErr("delete_password_required"); return; }

  if (btn) { btn.disabled = true; btn.dataset.i18n = "deleting_account"; btn.textContent = t("deleting_account"); }
  if (errEl) errEl.classList.add("hidden");

  try {
    // Re-authenticate (Firebase requires this before sensitive operations)
    const credential = EmailAuthProvider.credential(state.currentUser.email, password);
    await withTimeout(
      reauthenticateWithCredential(state.currentUser, credential),
      AUTH_OPERATION_TIMEOUT_MS,
      "delete_verification_timeout"
    );

    const idToken = await state.currentUser.getIdToken();
    const appCheckToken = await getAppCheckToken();
    if (!appCheckToken) throw new Error("APP_CHECK_REQUIRED");

    // Server handles: Stripe cancellation, Firestore wipe, Auth deletion
    const apiBase = String(window.API_BASE_URL || "").replace(/\/$/, "");
    const resp = await fetch(`${apiBase}/api/account`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${idToken}`, "X-Firebase-AppCheck": appCheckToken },
      signal: AbortSignal.timeout(60000),
    });

    if (!resp.ok) {
      const data = await resp.json().catch(() => ({}));
      throw new Error(data.error || t("delete_account_failed"));
    }

    try { localStorage.clear(); } catch {}

    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations().catch(() => []);
      await Promise.all(regs.map((r) => r.unregister()));
    }

    closeDeleteModal();
    showToast(t("alert_account_deleted"), "success");

    // onAuthStateChanged will navigate to the auth screen
    await signOut(auth).catch(() => {});

  } catch (err) {
    const key =
      err.code === "auth/wrong-password"        ? "delete_password_incorrect" :
      err.code === "auth/invalid-credential"    ? "delete_password_incorrect" :
      err.code === "auth/requires-recent-login" ? "delete_recent_login" :
      err.uiMessageKey || "delete_account_failed";
    showErr(key);
    if (btn) { btn.disabled = false; btn.dataset.i18n = "delete_account_heading"; btn.textContent = t("delete_account_heading"); }
  }
}
