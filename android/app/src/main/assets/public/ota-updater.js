/* Self-hosted OTA bridge. The manifest and bundle are served from the project's GCS/Cloud CDN bucket. */
(() => {
  const manifestUrl = String(window.SAINT_ANGELS_OTA_MANIFEST_URL || "").trim();
  const expectedChannel = String(window.SAINT_ANGELS_OTA_CHANNEL || "staging").trim() || "staging";
  const isNative = window.SaintAngelsNative?.isAndroid?.() === true;
  const updater = window.Capacitor?.Plugins?.CapacitorUpdater;
  const stateKey = "dt-ota-staged-version";
  let checking = false;

  // Must run immediately on every launch so a bad bundle rolls back safely.
  updater?.notifyAppReady?.().catch(() => {});
  if (!isNative || !updater || !manifestUrl) return;

  async function checkForUpdate() {
    if (checking || document.getElementById("readingMode")?.classList.contains("hidden") === false) return;
    checking = true;
    try {
      const response = await fetch(`${manifestUrl}${manifestUrl.includes("?") ? "&" : "?"}t=${Date.now()}`, { cache: "no-store" });
      if (!response.ok) throw new Error(`OTA manifest HTTP ${response.status}`);
      const manifest = await response.json();
      if (!/^\d{4}\.\d{2}\.\d{2}(?:[-+][A-Za-z0-9.-]+)?$/.test(String(manifest.version || ""))) throw new Error("Invalid OTA version");
      if (manifest.appId !== "com.saintangelsstories.app" || manifest.channel !== expectedChannel) return;
      if (!/^https:\/\/.+\.zip(?:\?.*)?$/i.test(String(manifest.url || ""))) throw new Error("Invalid OTA bundle URL");
      if (!/^[a-f0-9]{64}$/i.test(String(manifest.sha256 || ""))) throw new Error("Invalid OTA checksum");
      if (localStorage.getItem(stateKey) === manifest.version) return;
      const bundle = await updater.download({ url: manifest.url, version: manifest.version, checksum: manifest.sha256.toLowerCase() });
      if (!bundle?.id) throw new Error("OTA download returned no bundle id");
      await updater.next({ id: bundle.id });
      localStorage.setItem(stateKey, manifest.version);
    } catch (error) {
      console.warn("[OTA] background check skipped:", error?.message || error);
    } finally {
      checking = false;
    }
  }

  // Launch/resume checks are intentionally delayed and never run while the reader is open.
  window.addEventListener("load", () => setTimeout(checkForUpdate, 1500), { once: true });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") setTimeout(checkForUpdate, 800);
  });
  window.Capacitor?.Plugins?.App?.addListener?.("appStateChange", ({ isActive }) => {
    if (isActive) setTimeout(checkForUpdate, 800);
  });
})();
