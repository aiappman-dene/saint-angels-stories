// Google Play Billing bridge contract for the Capacitor Android shell.
// A native billing plugin should assign window.SaintAngelsBilling = {
//   purchase: async (type) => ({ productId, purchaseToken })
// } before the app starts. The web client never sends Stripe Checkout
// redirects when running inside the Android shell.
window.SaintAngelsBilling = window.SaintAngelsBilling || null;
