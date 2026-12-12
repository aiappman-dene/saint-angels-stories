/**
 * story-cache.js — Offline story cache for Saint Angels Stories
 *
 * Pre-generates AI stories when online and stores them in IndexedDB so
 * Medium / Long / Hero modes work on airplane mode.
 *
 * Attaches to window.StoryCache — loaded as a plain script before app.js.
 */
(function () {
  "use strict";

  // ============================================================
  // Config
  // ============================================================

  const DB_NAME = "saint-angels-stories-cache";
  const DB_VERSION = 1;
  const STORE_NAME = "stories";
  const TARGET_PER_SLOT = 1;          // stories to keep ready per child+mode
  const BG_REQUEST_DELAY_MS = 10000;  // gap between background API calls
  const MAX_CHILDREN = 3;             // only pre-cache for first 3 children
  const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;  // 7 days
  const USED_TTL_MS = 24 * 60 * 60 * 1000;        // 1 day for used entries
  // Modes to pre-cache (skip hero — too speculative without a custom idea)
  const CACHE_MODES = ["medium", "long"];

  // ============================================================
  // DB bootstrap
  // ============================================================

  function currentContext() {
    return window._sasStoryContext?.() || { language: "en-GB", uid: null };
  }
  function languageOf(entry) { return entry.language || entry.dialect || entry.payload?.language || null; }
  function matchesContext(entry, language, uid) {
    return Boolean(uid) && entry.uid === uid && languageOf(entry) === language
      && Date.now() - entry.timestamp <= CACHE_TTL_MS;
  }
  const translate = (key, params) => window._sasStoryT?.(key, params) || "";
  let contextEpoch = 0;
  window.addEventListener("sas:languagechange", () => { contextEpoch += 1; void updateOfflineIndicator(); });

  let dbPromise = null;
  let dbAvailable = true;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VERSION);

        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            const store = db.createObjectStore(STORE_NAME, {
              keyPath: "id",
              autoIncrement: true,
            });
            store.createIndex("by_child_mode", ["childName", "mode"], {
              unique: false,
            });
            store.createIndex("by_used", "used", { unique: false });
            store.createIndex("by_timestamp", "timestamp", { unique: false });
          }
        };

        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => {
          dbAvailable = false;
          reject(e.target.error);
        };
        req.onblocked = () => {
          dbAvailable = false;
          reject(new Error("IndexedDB blocked"));
        };
      } catch (err) {
        dbAvailable = false;
        reject(err);
      }
    });
    return dbPromise;
  }

  // ============================================================
  // Helpers
  // ============================================================

  function idbRequest(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = (e) => resolve(e.target.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  // ============================================================
  // Write a story to the cache
  // ============================================================

  // Called by app.js to receive every story the background fill generates.
  // Set this to auto-save bonus stories to the Firestore library.
  let onBonusStoryGenerated = null;

  async function writeStory(entry) {
    if (!dbAvailable) return;
    const db = await openDB();
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const storyEntry = {
      childName: entry.childName || "",
      mode: entry.mode || "medium",
      length: entry.length || "medium",
      title: entry.title || translate("your_story"),
      text: entry.text || "",
      language: entry.language || entry.dialect || "en-GB",
      dialect: entry.language || entry.dialect || "en-GB",
      uid: entry.uid || null,
      timestamp: Date.now(),
      used: false,
      payload: entry.payload || {},
    };
    await idbRequest(store.add(storyEntry));
    // Fire the bonus-story callback so app.js can save it to the library immediately
    if (typeof onBonusStoryGenerated === "function") {
      try { onBonusStoryGenerated(storyEntry); } catch {}
    }
  }

  // ============================================================
  // Claim one unused cached story (atomic get + mark used)
  // ============================================================

  async function claimCachedStory(childName, mode, language = currentContext().language, uid = currentContext().uid) {
    if (!dbAvailable) return null;
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const index = tx.objectStore(STORE_NAME).index("by_child_mode");
        const range = IDBKeyRange.only([childName, mode]);
        const req = index.openCursor(range);
        let found = null;

        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) {
            resolve(found);
            return;
          }
          if (!cursor.value.used && matchesContext(cursor.value, language, uid)) {
            found = { ...cursor.value };
            cursor.update({ ...cursor.value, used: true });
            resolve(found);
          } else {
            cursor.continue();
          }
        };
        req.onerror = (e) => reject(e.target.error);
        tx.onerror = (e) => reject(e.target.error);
      });
    } catch (err) {
      console.warn("[StoryCache] claimCachedStory error:", err);
      return null;
    }
  }

  // ============================================================
  // Count unused cached stories for a child+mode slot
  // ============================================================

  async function countUnused(childName, mode, language = currentContext().language, uid = currentContext().uid) {
    if (!dbAvailable) return 0;
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const index = tx.objectStore(STORE_NAME).index("by_child_mode");
        const range = IDBKeyRange.only([childName, mode]);
        const req = index.openCursor(range);
        let count = 0;

        req.onsuccess = (e) => {
          const cursor = e.target.result;
          if (!cursor) {
            resolve(count);
            return;
          }
          if (!cursor.value.used && matchesContext(cursor.value, language, uid)) count++;
          cursor.continue();
        };
        req.onerror = (e) => reject(e.target.error);
      });
    } catch {
      return 0;
    }
  }

  // ============================================================
  // Count total unused stories across all children+modes
  // ============================================================

  async function countAllUnused(language = currentContext().language, uid = currentContext().uid) {
    if (!dbAvailable) return 0;
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = (e) => resolve(e.target.result.filter((entry) => !entry.used && matchesContext(entry, language, uid)).length);
        req.onerror = (e) => reject(e.target.error);
      });
    } catch {
      return 0;
    }
  }

  // ============================================================
  // Prune stale and used-old entries
  // ============================================================

  async function pruneOldEntries() {
    if (!dbAvailable) return;
    try {
      const db = await openDB();
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const allReq = store.getAll();
      allReq.onsuccess = (e) => {
        const now = Date.now();
        for (const entry of e.target.result) {
          const tooOld = (now - entry.timestamp) > CACHE_TTL_MS;
          const usedAndStale = entry.used && (now - entry.timestamp) > USED_TTL_MS;
          if (tooOld || usedAndStale) {
            store.delete(entry.id);
          }
        }
      };
    } catch (err) {
      console.warn("[StoryCache] pruneOldEntries error:", err);
    }
  }

  // ============================================================
  // Update the offline-ready pill in the UI
  // ============================================================

  async function updateOfflineIndicator() {
    const pill = document.getElementById("offlineReadyPill");
    if (!pill) return;
    try {
      const context = currentContext();
      const epoch = contextEpoch;
      const count = await countAllUnused(context.language, context.uid);
      if (epoch !== contextEpoch || context.language !== currentContext().language || context.uid !== currentContext().uid) return;
      if (count > 0) {
        pill.textContent = translate(count === 1 ? "story_offline_ready_one" : "story_offline_ready_many", { count });
        pill.classList.remove("hidden");
        // Small delay so it fades in rather than popping
        setTimeout(() => { if (epoch === contextEpoch) pill.classList.add("visible"); }, 50);
      } else {
        pill.classList.remove("visible");
        setTimeout(() => { if (epoch === contextEpoch) pill.classList.add("hidden"); }, 400);
      }
    } catch {
      pill.classList.add("hidden");
    }
  }

  // ============================================================
  // Background fill — generates stories while browser is idle
  // ============================================================

  const BG_LOCK_KEY      = "saint-angels-stories-bg-fill-running";
  const BG_COOLDOWN_KEY  = "saint-angels-stories-bg-fill-cooldown";
  const BG_COOLDOWN_MS   = 15 * 60 * 1000; // 15 minutes after a 429
  const BG_POLL_INTERVAL = 3000;            // poll job status every 3 s
  const BG_POLL_TIMEOUT  = 120 * 1000;     // abandon a job after 2 minutes
  let bgFillRunning = false;

  // Poll /api/job/:jobId until the job reaches a terminal state or times out.
  // Returns { story, title } on success, null on failure/timeout.
  async function pollJob(jobId, getToken, context) {
    const deadline = Date.now() + BG_POLL_TIMEOUT;
    while (Date.now() < deadline) {
      // Abort if user started their own generation
      if (window._dtGenerationInProgress?.() || context.language !== currentContext().language || context.uid !== currentContext().uid) return null;
      if (!navigator.onLine) return null;

      await new Promise((r) => setTimeout(r, BG_POLL_INTERVAL));

      let token;
      try { token = await getToken(); } catch { return null; }
      if (!token) return null;

      let pollRes;
      try {
        pollRes = await fetch(`${String(window.API_BASE_URL || "").replace(/\/$/, "")}/api/job/${jobId}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Network hiccup — keep polling until timeout
        continue;
      }

      if (!pollRes.ok) return null;

      const job = await pollRes.json().catch(() => null);
      if (!job) return null;

      if (job.status === "done" && job.story) {
        return { story: job.story, title: job.title || null, language: job.language || context.language };
      }
      if (job.status === "failed" || job.status === "expired" || job.status === "forbidden") {
        return null;
      }
      // status "pending" or "running" — keep polling
    }
    return null; // timed out
  }

  async function scheduleBackgroundFill(children, getToken, dialect, getAppCheckToken) {
    if (!dbAvailable) return;
    const context = { ...currentContext(), language: dialect || currentContext().language };
    if (!context.uid) return;
    if (!navigator.onLine) return;
    if (bgFillRunning) return;
    if (sessionStorage.getItem(BG_LOCK_KEY)) return;
    // Respect 429 cooldown — don't hammer the API after a rate limit
    const cooldownUntil = Number(localStorage.getItem(BG_COOLDOWN_KEY) || 0);
    if (Date.now() < cooldownUntil) return;

    const run = async () => {
      // Don't run during user-initiated generation
      if (window._dtGenerationInProgress?.()) return;

      bgFillRunning = true;
      sessionStorage.setItem(BG_LOCK_KEY, "1");

      try {
        const targets = (children || []).slice(0, MAX_CHILDREN);

        for (const child of targets) {
          const childName = child.name || "";
          if (!childName) continue;

          for (const mode of CACHE_MODES) {
            const unused = await countUnused(childName, mode, context.language, context.uid);
            if (unused >= TARGET_PER_SLOT) continue;

            const needed = TARGET_PER_SLOT - unused;
            for (let i = 0; i < needed; i++) {
              if (window._dtGenerationInProgress?.()) break;
              if (!navigator.onLine) break;

              try {
                const token = await getToken();
                if (!token) break;

                const payload = buildCachePayload(child, mode, dialect);
                const bgHeaders = {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                };
                if (getAppCheckToken) {
                  const acToken = await getAppCheckToken().catch(() => null);
                  if (acToken) bgHeaders["X-Firebase-AppCheck"] = acToken;
                }
                const res = await fetch(`${String(window.API_BASE_URL || "").replace(/\/$/, "")}/generate`, {
                  method: "POST",
                  headers: bgHeaders,
                  body: JSON.stringify(payload),
                });

                if (res.status === 429) {
                  localStorage.setItem(BG_COOLDOWN_KEY, String(Date.now() + BG_COOLDOWN_MS));
                  console.warn("[StoryCache] 429 — background fill paused 15 min");
                  return;
                }

                if (!res.ok) continue;

                const initData = await res.json().catch(() => null);
                const jobId = initData?.jobId;
                if (!jobId) continue;

                // Poll the durable job until it completes or times out
                const result = await pollJob(jobId, getToken, context);
                if (!result || context.language !== currentContext().language || context.uid !== currentContext().uid || result.language !== context.language) continue;

                await writeStory({
                  childName,
                  mode,
                  length: payload.length,
                  title: result.title || translate("story_for", { name: childName }),
                  text: result.story,
                  dialect: context.language,
                  language: context.language,
                  uid: context.uid,
                  payload,
                });

                // Pause between background generations to stay polite
                await new Promise((r) => setTimeout(r, BG_REQUEST_DELAY_MS));
              } catch (err) {
                console.warn("[StoryCache] background generation error:", err);
                break;
              }
            }
          }
        }

        await updateOfflineIndicator();
      } finally {
        bgFillRunning = false;
        sessionStorage.removeItem(BG_LOCK_KEY);
      }
    };

    // Background pre-caching disabled to reduce backend load and console noise.
    // To re-enable, uncomment the block below.
    /*
    if (typeof requestIdleCallback === "function") {
      requestIdleCallback(() => run(), { timeout: 3000 });
    } else {
      setTimeout(() => run(), 2000);
    }
    */
  }

  // ============================================================
  // Build a /generate payload for background pre-caching
  // ============================================================

  function buildCachePayload(child, mode, dialect) {
    const name = child.name || "a little one";
    const age = String(child.age || 5);
    const interests = Array.isArray(child.interests) && child.interests.length
      ? child.interests.join(", ")
      : "adventure, animals, magic";

    const length = mode === "long" ? "long" : "medium";

    // `dialect` here is actually the full language code (e.g. "fr").
    // Send it as `language` so the server uses the correct non-English prompt.
    // `dialect` must be en-GB or en-US only (server validator requirement).
    const langCode = dialect || "en-GB";
    const dialectCode = (langCode === "en-US") ? "en-US" : "en-GB";
    return {
      name,
      age,
      interests,
      length,
      mode: "random",
      language: langCode,
      dialect: dialectCode,
    };
  }

  // ============================================================
  // List all unused cached stories (without marking them used)
  // Used by app.js to auto-save bonus stories to the library.
  // ============================================================

  async function listAllUnused(language = currentContext().language, uid = currentContext().uid) {
    if (!dbAvailable) return [];
    try {
      const db = await openDB();
      return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = (e) => resolve((e.target.result || []).filter((entry) => !entry.used && matchesContext(entry, language, uid)));
        req.onerror = (e) => reject(e.target.error);
      });
    } catch {
      return [];
    }
  }

  // ============================================================
  // Public API
  // ============================================================

  window.StoryCache = {
    claimCachedStory,
    scheduleBackgroundFill,
    updateOfflineIndicator,
    pruneOldEntries,
    listAllUnused,
    countUnused,
    countAllUnused,
    // Deterministic context predicate exposed for cache diagnostics/tests.
    matchesContext,
    // app.js sets this to a function(entry) to receive bonus stories as they're generated
    set onBonusStory(fn) { onBonusStoryGenerated = fn; },
  };

  // Open the DB eagerly so it's ready when needed
  openDB().catch(() => {
    console.warn("[StoryCache] IndexedDB unavailable — offline cache disabled.");
  });
})();
