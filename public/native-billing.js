// Google Play Billing bridge for the Capacitor Android shell.
// The native plugin must verify purchase ownership through the server before the
// app treats a purchase as active. The web client never trusts purchase state.
const SAINT_ANGELS_PLAY_PRODUCTS = Object.freeze({
  subscription: "monthly_subscription_599",
  topup: "starter_3_stories_099",
});

const nativePlugin = globalThis.Capacitor?.Plugins?.SaintAngelsBilling || null;
window.SaintAngelsBilling = nativePlugin || {
  async purchase() { throw new Error("Native billing is unavailable."); },
  async restorePurchases() { return []; },
  async getPendingPurchases() { return []; },
  async clearPendingPurchase() {},
};
window.SaintAngelsPlayProducts = SAINT_ANGELS_PLAY_PRODUCTS;
