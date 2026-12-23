import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";
import { staticT, staticText } from "./static-localization.js";

const config = globalThis.__FIREBASE_CONFIG__;
const apiBase = String(globalThis.API_BASE_URL || "").replace(/\/$/, "");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const loginError = document.getElementById("loginError");
const status = document.getElementById("status");
let lastDashboard = null;

if (!config?.apiKey || !config?.projectId || !config?.appId) {
  staticText(loginError, "static_admin_firebase_unconfigured", "Firebase is not configured for this environment.");
  throw new Error("Missing Firebase runtime configuration");
}
const app = getApps().length ? getApp() : initializeApp(config);
const auth = getAuth(app);

function setStatus(key, english, isError = false, vars) {
  staticText(status, key, english, vars);
  status.style.color = isError ? "#b42318" : "#216e4e";
}

async function adminFetch(path) {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error("Sign-in required"), { uiKey: "static_admin_sign_in_again" });
  const token = await user.getIdToken();
  const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  // Do not translate or display arbitrary API error payloads or customer content.
  if (!response.ok) throw Object.assign(new Error("Admin request failed"), { status: response.status });
  return payload;
}

async function grantStagingCredits(target) {
  const user = auth.currentUser;
  if (!user) throw Object.assign(new Error("Sign-in required"), { uiKey: "static_admin_sign_in_again" });
  const value = String(target || "").trim();
  const token = await user.getIdToken();
  const response = await fetch(`${apiBase}/api/admin/staging-test-credits`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(value.includes("@") ? { email: value } : { uid: value }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error("Credit grant failed"), { status: response.status });
  return payload;
}

function renderTable(target, columns, rows) {
  target.replaceChildren();
  if (!rows?.length) {
    const empty = staticText(document.createElement("p"), "static_admin_no_records", "No records available.");
    empty.className = "muted";
    target.appendChild(empty);
    return;
  }
  const table = document.createElement("table");
  const head = document.createElement("thead");
  const header = document.createElement("tr");
  columns.forEach(column => header.appendChild(staticText(document.createElement("th"), column.key, column.label)));
  head.appendChild(header);
  const body = document.createElement("tbody");
  rows.forEach(row => {
    const line = document.createElement("tr");
    columns.forEach(column => {
      const cell = document.createElement("td");
      cell.textContent = String(column.value(row) ?? "—");
      line.appendChild(cell);
    });
    body.appendChild(line);
  });
  table.append(head, body);
  target.appendChild(table);
}

function locale() { return globalThis.SASStaticI18n?.getLanguage?.() || document.documentElement.lang || "en-GB"; }
const diagnosticLabels = {
  unknown: ["static_admin_unknown", "unknown"],
  pending: ["static_admin_pending", "pending"],
  running: ["static_admin_running", "running"],
  done: ["static_admin_done", "done"],
  failed: ["static_admin_failed", "failed"],
  expired: ["static_admin_expired", "expired"],
  recorded: ["static_admin_recorded", "recorded"],
  custom: ["static_admin_mode_custom", "Custom story"],
  hero: ["static_admin_mode_hero", "Hero story"],
  sleepy: ["static_admin_mode_sleepy", "Sleepy story"],
  random: ["static_admin_mode_random", "Random story"],
  today: ["static_admin_mode_today", "Story from today"],
  therapeutic: ["static_admin_mode_feelings", "Feelings story"],
  "family-magic": ["static_admin_mode_family", "Family Magic"],
  "medium-surprise": ["static_admin_mode_medium", "Medium surprise story"],
  "long-surprise": ["static_admin_mode_long", "Long surprise story"],
  keepsake: ["static_admin_mode_keepsake", "Keepsake"],
};
function diagnosticLabel(value) {
  const definition = diagnosticLabels[value];
  return definition ? staticT(...definition) : value;
}
function formatDate(value) { return value ? new Date(value).toLocaleString(locale()) : "—"; }
function renderDashboard(data) {
  const service = data.health?.status;
  document.getElementById("serviceStatus").textContent = service === "ok" ? staticT("static_admin_service_ok", "ok") : staticT("static_admin_service_unknown", "unknown");
  document.getElementById("userCount").textContent = data.summary?.users ?? "—";
  document.getElementById("jobCount").textContent = data.summary?.jobs ?? "—";
  document.getElementById("aiStatus").textContent = data.health?.aiEnabled ? staticT("static_admin_enabled", "enabled") : staticT("static_admin_disabled", "disabled");
  renderTable(document.getElementById("users"), [
    { key: "static_admin_email", label: "Email", value: row => row.email || staticT("static_admin_masked", "masked") },
    { key: "static_admin_children", label: "Children", value: row => row.children },
    { key: "static_admin_created", label: "Created", value: row => formatDate(row.createdAt) },
  ], data.users);
  renderTable(document.getElementById("jobs"), [
    { key: "static_admin_status", label: "Status", value: row => diagnosticLabel(row.status) },
    { key: "static_admin_mode", label: "Mode", value: row => diagnosticLabel(row.mode) },
    { key: "static_admin_created", label: "Created", value: row => formatDate(row.createdAt) },
  ], data.jobs);
  const events = document.getElementById("events");
  events.replaceChildren();
  if (!data.events?.length) {
    const empty = staticText(document.createElement("p"), "static_admin_no_events", "No diagnostic events recorded yet.");
    empty.className = "muted";
    events.appendChild(empty);
  } else {
    data.events.forEach(event => {
      const entry = document.createElement("div");
      entry.className = "event";
      const time = document.createElement("time");
      time.textContent = formatDate(event.createdAt);
      const title = document.createElement("strong");
      title.textContent = String(event.event ?? "—");
      const detail = document.createElement("div");
      detail.className = "muted";
      detail.textContent = diagnosticLabel(event.status || "recorded");
      entry.append(time, title, detail);
      events.appendChild(entry);
    });
  }
}

async function loadDashboard() {
  setStatus("static_admin_refreshing", "Refreshing diagnostics…");
  try {
    lastDashboard = await adminFetch("/api/admin/overview");
    renderDashboard(lastDashboard);
    setStatus("static_admin_updated", "Updated {{time}}", false, { time: new Date().toLocaleTimeString(locale()) });
  } catch (error) {
    if (error.uiKey === "static_admin_sign_in_again") setStatus(error.uiKey, "Please sign in again.", true);
    else if (error.status) setStatus("static_admin_request_failed", "Request failed ({{status}})", true, { status: error.status });
    else setStatus("static_admin_diagnostics_failed", "Could not refresh diagnostics. Please try again.", true);
  }
}

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault();
  loginError.textContent = "";
  delete loginError.dataset.i18n;
  try { await signInWithEmailAndPassword(auth, document.getElementById("email").value.trim(), document.getElementById("password").value); }
  catch (error) {
    if (error.code === "auth/invalid-credential") staticText(loginError, "static_admin_invalid_credentials", "The sign-in details were not accepted.");
    else staticText(loginError, "static_admin_sign_in_failed", "Sign-in failed. Please try again.");
  }
});
document.getElementById("logoutBtn").addEventListener("click", () => {
  signOut(auth).catch(() => setStatus("static_admin_sign_out_failed", "Could not sign out. Please try again.", true));
});
document.getElementById("refreshBtn").addEventListener("click", loadDashboard);
document.getElementById("stagingCreditsForm").addEventListener("submit", async event => {
  event.preventDefault();
  const message = document.getElementById("stagingCreditsMessage");
  message.textContent = "Granting staging credits…";
  try {
    const result = await grantStagingCredits(document.getElementById("stagingCreditsTarget").value);
    message.textContent = `Granted ${result.credits} staging test credits.`;
  } catch (error) {
    message.textContent = error.status ? `Credit grant failed (${error.status}).` : "Credit grant failed.";
  }
});
// Re-render cached diagnostics locally; a language change never triggers a request.
window.addEventListener("sas:languagechange", () => { if (lastDashboard) renderDashboard(lastDashboard); });
onAuthStateChanged(auth, async user => {
  if (!user) { loginPanel.classList.remove("hidden"); dashboard.classList.add("hidden"); lastDashboard = null; return; }
  document.getElementById("adminEmail").textContent = user.email || user.uid;
  loginPanel.classList.add("hidden"); dashboard.classList.remove("hidden");
  await loadDashboard();
});
