import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js";

const config = globalThis.__FIREBASE_CONFIG__;
const apiBase = String(globalThis.API_BASE_URL || "").replace(/\/$/, "");
const loginPanel = document.getElementById("loginPanel");
const dashboard = document.getElementById("dashboard");
const loginError = document.getElementById("loginError");
const status = document.getElementById("status");

if (!config?.apiKey || !config?.projectId || !config?.appId) {
  loginError.textContent = "Firebase is not configured for this environment.";
  throw new Error("Missing Firebase runtime configuration");
}
const app = getApps().length ? getApp() : initializeApp(config);
const auth = getAuth(app);

function setStatus(message, isError = false) {
  status.textContent = message;
  status.style.color = isError ? "#b42318" : "#216e4e";
}

async function adminFetch(path) {
  const user = auth.currentUser;
  if (!user) throw new Error("Please sign in again.");
  const token = await user.getIdToken();
  const response = await fetch(`${apiBase}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || `Request failed (${response.status})`);
  return payload;
}

function renderTable(target, columns, rows) {
  if (!rows?.length) { target.innerHTML = '<p class="muted">No records available.</p>'; return; }
  target.innerHTML = `<table><thead><tr>${columns.map(c => `<th>${c.label}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${columns.map(c => `<td>${escapeHtml(c.value(row))}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
}
function escapeHtml(value) { return String(value ?? "—").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c])); }
function formatDate(value) { return value ? new Date(value).toLocaleString() : "—"; }

async function loadDashboard() {
  setStatus("Refreshing diagnostics…");
  try {
    const data = await adminFetch("/api/admin/overview");
    document.getElementById("serviceStatus").textContent = data.health?.status || "unknown";
    document.getElementById("userCount").textContent = data.summary?.users ?? "—";
    document.getElementById("jobCount").textContent = data.summary?.jobs ?? "—";
    document.getElementById("aiStatus").textContent = data.health?.aiEnabled ? "enabled" : "disabled";
    renderTable(document.getElementById("users"), [
      {label:"Email",value:r=>r.email || "masked"},
      {label:"Children",value:r=>r.children},
      {label:"Created",value:r=>formatDate(r.createdAt)},
    ], data.users);
    renderTable(document.getElementById("jobs"), [
      {label:"Status",value:r=>r.status},
      {label:"Mode",value:r=>r.mode},
      {label:"Created",value:r=>formatDate(r.createdAt)},
    ], data.jobs);
    const events = document.getElementById("events");
    events.innerHTML = data.events?.length ? data.events.map(e => `<div class="event"><time>${escapeHtml(formatDate(e.createdAt))}</time><strong>${escapeHtml(e.event)}</strong><div class="muted">${escapeHtml(e.status || "recorded")}</div></div>`).join("") : '<p class="muted">No diagnostic events recorded yet.</p>';
    setStatus(`Updated ${new Date().toLocaleTimeString()}`);
  } catch (error) {
    setStatus(error.message, true);
  }
}

document.getElementById("loginForm").addEventListener("submit", async event => {
  event.preventDefault(); loginError.textContent = "";
  try { await signInWithEmailAndPassword(auth, document.getElementById("email").value.trim(), document.getElementById("password").value); }
  catch (error) { loginError.textContent = error.code === "auth/invalid-credential" ? "The sign-in details were not accepted." : "Sign-in failed. Please try again."; }
});
document.getElementById("logoutBtn").addEventListener("click", () => signOut(auth));
document.getElementById("refreshBtn").addEventListener("click", loadDashboard);
onAuthStateChanged(auth, async user => {
  if (!user) { loginPanel.classList.remove("hidden"); dashboard.classList.add("hidden"); return; }
  document.getElementById("adminEmail").textContent = user.email || user.uid;
  loginPanel.classList.add("hidden"); dashboard.classList.remove("hidden");
  await loadDashboard();
});
