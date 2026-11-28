// Native Android lifecycle bridge for the Capacitor shell.
// Capacitor exposes registered plugins through window.Capacitor.Plugins in the
// static WebView build used by this repository.
(function () {
  "use strict";

  const plugins = window.Capacitor?.Plugins || {};
  const App = plugins.App;
  const KeepAwake = plugins.KeepAwake;
  let backHandler = null;
  let backListener = null;

  window.SaintAngelsNative = {
    isAndroid() {
      return window.Capacitor?.getPlatform?.() === "android";
    },

    setBackHandler(handler) {
      backHandler = typeof handler === "function" ? handler : null;
      if (!App?.addListener || backListener || !this.isAndroid()) return;
      backListener = App.addListener("backButton", () => {
        try {
          backHandler?.();
        } catch (error) {
          console.error("[Native] back-button handler failed:", error);
        }
      });
    },

    async keepAwake() {
      if (!this.isAndroid() || !KeepAwake?.keepAwake) return;
      try { await KeepAwake.keepAwake(); } catch (error) {
        console.warn("[Native] keep-awake unavailable:", error?.message || error);
      }
    },

    async allowSleep() {
      if (!this.isAndroid() || !KeepAwake?.allowSleep) return;
      try { await KeepAwake.allowSleep(); } catch (error) {
        console.warn("[Native] allow-sleep unavailable:", error?.message || error);
      }
    },
  };
})();
