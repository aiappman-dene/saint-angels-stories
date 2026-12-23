// Simple adult verification gate for purchase, deletion, and legal actions.
(function () {
  "use strict";

  const actions = {
    continue: ["static_gate_action_continue", "continue"],
    "make a purchase": ["static_gate_action_purchase", "make a purchase"],
    "open legal information": ["static_gate_action_legal", "open legal information"],
    "open account deletion": ["static_gate_action_deletion", "open account deletion"],
    "view Trust & Safety information": ["static_gate_action_trust", "view Trust & Safety information"],
    "an adult to view the trust and legal information": ["static_gate_action_trust_legal", "an adult to view the trust and legal information"],
  };
  const translate = (key, english, vars) => {
    if (typeof window.SASStaticI18n?.t === "function") return window.SASStaticI18n.t(key, english, vars);
    const value = typeof window.__t === "function" ? window.__t(key, vars) : key;
    if (value !== key) return value;
    return english.replace(/\{\{([^{}]+)\}\}/g, (token, name) => vars && Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : token);
  };

  function requireParentalGate(action = "continue") {
    // Callers may use a known legacy phrase or its key. Arbitrary input is never
    // translated as a key; use the neutral localized action instead.
    const definition = actions[action] || Object.values(actions).find(([key]) => key === action) || actions.continue;
    const actionLabel = translate(...definition);
    const left = 10 + Math.floor(Math.random() * 90);
    const right = 10 + Math.floor(Math.random() * 90);
    const locale = window.SASStaticI18n?.getLanguage?.() || document.documentElement.lang || "en-GB";
    const formatter = new Intl.NumberFormat(locale, { useGrouping: false });
    const answer = window.prompt(
      translate("static_gate_prompt", "Parent check: please solve {{left}} + {{right}} to {{action}}.", {
        left: formatter.format(left), right: formatter.format(right), action: actionLabel,
      }),
      "",
    );
    if (answer === null) return false;
    const normalized = String(answer).trim().replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, digit => String(digit.charCodeAt(0) - 0x06f0)).replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
    const valid = /^\d+$/.test(normalized) && Number(normalized) === left + right;
    if (!valid) window.alert(translate("static_gate_incorrect", "That answer was not correct. Please try again when you are ready."));
    return valid;
  }

  window.requireParentalGate = requireParentalGate;
})();
