/**
 * @param {import("@playwright/test").Page} page
 * @param {{
 *   captureSubmittedScores?: boolean,
 *   submitScoreFailure?: { status: number, error: string, code: string } | null
 * }} [options]
 */
export async function installSignedInQuestPlayer(
  page,
  { captureSubmittedScores = false, submitScoreFailure = null } = {}
) {
  await page.addInitScript((/** @type {{ captureSubmittedScores: boolean, submitScoreFailure: { status: number, error: string, code: string } | null }} */ config) => {
    /** @type {{ id: string } | null} */
    let currentUser = { id: "user_recovery_privacy" };
    /** @type {unknown[]} */
    const submittedScores = [];
    if (config.captureSubmittedScores) {
      Reflect.set(window, "__submittedScores", submittedScores);
    }
    const profile = {
      username: "Moss Runner",
      explorerPalette: "teal",
      playgroundPalette: "daylight"
    };
    Reflect.set(window, "__echoMazePlayerDependencies", {
      clerkBrowser: {
        get user() {
          return currentUser;
        },
        getToken: async () => "e2e-session-token",
        initialize: async () => true,
        openSignIn: async () => true,
        openSignUp: async () => true,
        openUserProfile: async () => true,
        signOut: async () => {
          currentUser = null;
        }
      },
      client: {
        getLeaderboard: async () => ({
          entries: [],
          globalMaxScore: 0
        }),
        getVerifiedDailyLeaderboard: async () => ({
          date: "2026-07-26",
          entries: []
        }),
        getProfile: async () => ({ profile }),
        getQuestProgress: async () => ({ record: null }),
        saveQuestProgress: async (
          /** @type {Record<string, unknown>} */ progress
        ) => ({
          record: { progress, revision: 1 }
        }),
        getAccessSettings: async () => ({ record: null }),
        saveAccessSettings: async (
          /** @type {Record<string, unknown>} */ settings
        ) => ({
          record: { settings, revision: 1 }
        }),
        authorizeRun: async () => ({
          allowed: true,
          duplicate: false,
          freeRunsRemaining: 2,
          state: "free"
        }),
        getRunAccessConfig: async () => ({
          enforcementEnabled: false
        }),
        getRunAccess: async () => ({
          freeRunsRemaining: 3,
          state: "free"
        }),
        getLearningJournal: async () => ({
          journal: { version: 1, events: [] },
          clearGeneration: 0
        }),
        saveLearningJournal: async (
          /** @type {Record<string, unknown>} */ journal
        ) => ({ journal }),
        clearLearningJournal: async () => {},
        submitScore: config.submitScoreFailure
          ? async () => {
              const failure = /** @type {{ status: number, error: string, code: string }} */ (
                config.submitScoreFailure
              );
              throw Object.assign(new Error(failure.error), {
                status: failure.status,
                body: { error: failure.error, code: failure.code }
              });
            }
          : config.captureSubmittedScores
            ? async (/** @type {unknown} */ payload) => {
                submittedScores.push(payload);
                return { entry: {}, duplicate: false, verification: "verified-replay-v2" };
              }
            : async () => ({})
      }
    });
  }, { captureSubmittedScores, submitScoreFailure });
}
