// Simple adult verification gate for purchase, deletion, and legal actions.
(function () {
  "use strict";

  function requireParentalGate(action = "continue") {
    const left = 10 + Math.floor(Math.random() * 90);
    const right = 10 + Math.floor(Math.random() * 90);
    const answer = window.prompt(
      `Parent check: please solve ${left} + ${right} to ${action}.`,
      "",
    );
    if (answer === null) return false;
    const valid = Number.parseInt(String(answer).trim(), 10) === left + right;
    if (!valid) window.alert("That answer was not correct. Please try again when you are ready.");
    return valid;
  }

  window.requireParentalGate = requireParentalGate;
})();
