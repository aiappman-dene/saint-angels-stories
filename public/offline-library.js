// Local device cache for saved Library stories.
// Firestore remains the source of truth; this cache is used for fast/offline
// startup and is refreshed whenever the authenticated profile is synchronized.
(function () {
  "use strict";

  const PREFIX = "saint-angels-library:";
  const keyFor = (uid) => `${PREFIX}${uid}`;

  function read(uid) {
    if (!uid) return [];
    try {
      const value = JSON.parse(localStorage.getItem(keyFor(uid)) || "[]");
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  function write(uid, entries) {
    if (!uid || !Array.isArray(entries)) return;
    try {
      localStorage.setItem(keyFor(uid), JSON.stringify(entries));
    } catch (error) {
      console.warn("[OfflineLibrary] cache write unavailable:", error?.message || error);
    }
  }

  window.OfflineLibrary = {
    hydrate(uid) {
      return Promise.resolve(read(uid));
    },
    sync(uid, entries) {
      write(uid, entries);
      return Promise.resolve();
    },
    clear(uid) {
      if (!uid) return;
      try { localStorage.removeItem(keyFor(uid)); } catch {}
    },
  };
})();
