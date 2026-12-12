// COPPA & GDPR parental consent UI. Fixed UI copy only; no user-data translation.
import { staticText, applyStaticLanguage } from "./static-localization.js";

(function () {
  try { if (localStorage.getItem("dt-consent") === "1") return; } catch { /* Storage is optional. */ }
  const banner = document.createElement("div");
  banner.className = "consent-banner";
  const content = document.createElement("div");
  content.className = "consent-content";
  const heading = staticText(document.createElement("strong"), "static_consent_heading", "Parental Consent Required");
  const body = staticText(document.createElement("span"), "static_consent_body", "Saint Angels Stories is COPPA & GDPR compliant. By using this app, you confirm you are a parent or have parental consent.");
  const link = staticText(document.createElement("a"), "static_consent_learn_more", "Learn more");
  link.href = "/trust.html";
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  const button = staticText(document.createElement("button"), "static_consent_accept", "I am a parent / I consent");
  button.type = "button";
  button.className = "btn primary consent-btn";
  content.append(heading, document.createElement("br"), body, " ", link, ".", document.createElement("br"), button);
  banner.appendChild(content);
  document.body.appendChild(banner);
  applyStaticLanguage(banner);
  link.addEventListener("click", event => {
    event.preventDefault();
    const allowed = window.requireParentalGate?.("static_gate_action_trust_legal");
    if (allowed) window.open(link.href, "_blank", "noopener,noreferrer");
  });
  button.addEventListener("click", () => {
    try { localStorage.setItem("dt-consent", "1"); } catch { /* Consent still closes for this session. */ }
    banner.remove();
  });
})();
