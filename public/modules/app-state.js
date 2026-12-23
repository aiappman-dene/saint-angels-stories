// =============================================================================
// Shared application state — single mutable object imported by all modules.
// All modules get the same reference; property mutations are visible everywhere.
// =============================================================================

export const state = {
  // Firebase user
  currentUser: null,
  startupState: "loading", // loading | online-ready | offline-cache-ready | profile-unavailable | signed-out

  // Cached Firestore data
  cachedChildren: [],
  cachedStreaks: {},
  cachedLibrary: [],
  cachedSeries: {},         // { [childName]: { nightCount, lastTitle, lastSummary, lastSavedAt } }
  cachedTrial: null,        // { startedAt, storiesUsed, status: "active"|"expired"|"paid" }
  cachedContinuation: null, // { title, summary, childName, mode, savedAt, emotionalTone, recurringCharacters, ageBand }
  cachedEverlastingThreads: {}, // { [childId]: { paused, chapterCount, continuitySummary, chapters[] } }

  // Preferences
  cachedDialect: "en-GB",
  cachedIsPremium: false,
  cachedStoriesRemaining: 0,
  shareAnonymousThemes: false,
  includeClassicTales: true,
  storySensitivity: {
    avoidTopics: [],
    gentleOnly: false,
  },

  // Session
  guestOneoffSessionId: null,
  guestChildMode: false,
  selectedChildIndex: 0,

  // Navigation
  currentPage: "home",
  previousPage: "home",
  readerReturnPage: null,

  // Current story
  currentStoryTitle: "",
  currentStoryText: "",
  currentStoryChildName: "",
  currentStoryMode: "",
  currentStoryAgeBand: "",
  currentStoryIsOneoff: false, // true when generated using a 99p one-off credit (blocks continuation)
  currentStoryUsedSeed: null,

  // Generation guards
  isGenerating: false,
  generationInProgress: false,
  lastGenerationTime: 0,
};
