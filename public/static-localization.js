// Static UI only: imports the locale catalogue, never the app, Firebase, or user data.
// Hosted policy routes allowlist this file and its exact local catalogue dependencies.
import {
  t, getCurrentLanguage, setCurrentLanguage, applyUILanguage,
  SUPPORTED_LANGUAGES, LS_LANG_KEY,
} from "./modules/i18n.js";

function supportedLocale(value) {
  if (!value) return null;
  const normalized = String(value).replace(/_/g, "-").toLowerCase();
  const exact = SUPPORTED_LANGUAGES.find(code => code.toLowerCase() === normalized);
  if (exact) return exact;
  if (normalized === "en") return "en-GB";
  if (normalized === "zh" || normalized === "zh-hans") return "zh-CN";
  return SUPPORTED_LANGUAGES.find(code => code.toLowerCase() === normalized.split("-")[0]) || null;
}

// English defaults are supplied only by the caller's fixed source strings. Neither
// these strings nor interpolation values are sent to a translation service.
export function staticT(key, english, vars) {
  const translated = t(key, vars);
  if (translated !== key) return translated;
  return String(english ?? key).replace(/\{\{([^{}]+)\}\}/g, (token, name) =>
    vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : token
  );
}

export function staticText(element, key, english, vars) {
  if (!element) return element;
  if (vars) {
    delete element.dataset.i18n;
    element.dataset.i18nStatic = key;
    element.dataset.i18nVars = JSON.stringify(vars);
  } else {
    element.dataset.i18n = key;
    delete element.dataset.i18nStatic;
    delete element.dataset.i18nVars;
  }
  element.textContent = staticT(key, english, vars);
  return element;
}

export function applyStaticLanguage(root = document) {
  const elements = selector => [
    ...(root.nodeType === 1 && root.matches(selector) ? [root] : []),
    ...root.querySelectorAll(selector),
  ];
  // Reorder existing named DOM slots using plain translated text tokens. No
  // translated HTML is parsed, and name nodes are never sent to a service.
  elements("[data-i18n-slots]").forEach(element => {
    const key = element.dataset.i18nSlots;
    const value = t(key);
    if (value === key) return;
    const slots = new Map(Array.from(element.querySelectorAll("[data-i18n-slot]"), node => [node.dataset.i18nSlot, node]));
    const parts = value.split(/(\{\{[^{}]+\}\})/g);
    const needed = parts.filter(part => /^\{\{[^{}]+\}\}$/.test(part)).map(part => part.slice(2, -2));
    if (new Set(needed).size !== needed.length || needed.some(name => !slots.has(name)) || [...slots.keys()].some(name => !needed.includes(name))) return;
    element.replaceChildren(...parts.map(part => slots.get(part.slice(2, -2)) || document.createTextNode(part)));
  });
  // Local-only interpolation keeps timestamps and counts intact on locale changes.
  elements("[data-i18n-initial]").forEach(element => {
    if (element.dataset.i18nInitialized) return;
    const key = element.dataset.i18nInitial;
    const value = t(key);
    if (value !== key) { element.textContent = value; element.dataset.i18nInitialized = "true"; }
  });
  elements("[data-i18n-vars]").forEach(element => {
    let vars;
    try { vars = JSON.parse(element.dataset.i18nVars); } catch { return; }
    const key = element.dataset.i18nStatic || element.dataset.i18n;
    const value = t(key, vars);
    if (value !== key && element.textContent !== value) element.textContent = value;
  });
  for (const [marker, attribute] of [
    ["data-i18n-alt", "alt"], ["data-i18n-content", "content"],
  ]) {
    elements(`[${marker}]`).forEach(element => {
      const key = element.getAttribute(marker);
      const value = t(key);
      if (value !== key && element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
    });
  }
  // Legal links retain the chosen locale even when storage is unavailable.
  elements("a[href]").forEach(anchor => {
    const url = new URL(anchor.getAttribute("href"), location.href);
    const appReturn = url.pathname === "/" && anchor.classList.contains("back-link");
    if (url.origin !== location.origin || (!appReturn && !/^\/(privacy-policy|privacy(?:\.html)?|terms(?:\.html)?|trust(?:\.html)?|delete-account(?:\.html)?)\/?$/.test(url.pathname))) return;
    const isNative = globalThis.Capacitor?.isNativePlatform?.() === true || location.origin === "https://localhost";
    if (isNative) {
      const aliases = { "/privacy-policy": "/privacy.html", "/privacy": "/privacy.html", "/terms": "/terms.html", "/trust": "/trust.html", "/delete-account": "/delete-account.html" };
      url.pathname = aliases[url.pathname.replace(/\/$/, "")] || url.pathname;
    }
    url.searchParams.set("lang", getCurrentLanguage());
    const next = url.pathname + url.search + url.hash;
    if (anchor.getAttribute("href") !== next) anchor.setAttribute("href", next);
  });
}

export function refreshStaticLanguage() {
  applyUILanguage();
  applyStaticLanguage();
  document.dispatchEvent(new CustomEvent("sas-static-language-applied", {
    detail: { language: getCurrentLanguage() },
  }));
}

export function setStaticLanguage(language, persist = true) {
  const locale = supportedLocale(language);
  if (!locale) return false;
  if (persist) {
    try { localStorage.setItem(LS_LANG_KEY, locale); } catch { /* Private browsing. */ }
  }
  setCurrentLanguage(locale);
  refreshStaticLanguage();
  return true;
}

globalThis.SASStaticI18n = {
  t: staticT, text: staticText, apply: refreshStaticLanguage,
  setLanguage: setStaticLanguage, getLanguage: getCurrentLanguage,
};

let initialLanguage = supportedLocale(new URL(location.href).searchParams.get("lang"));
if (!initialLanguage) {
  try { initialLanguage = supportedLocale(localStorage.getItem(LS_LANG_KEY)); } catch { /* Storage is optional. */ }
}
if (initialLanguage) setCurrentLanguage(initialLanguage);
refreshStaticLanguage();

window.addEventListener("storage", event => {
  if (event.key === LS_LANG_KEY && event.newValue) setStaticLanguage(event.newValue, false);
});
window.addEventListener("sas:languagechange", () => applyStaticLanguage());
window.addEventListener("dt-language-change", () => applyStaticLanguage());

// Locale synchronization is event-driven; no observer watches user content.
