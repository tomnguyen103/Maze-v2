// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

const QUEST_KEY = "echo-maze:quest-progress:v1";

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  vi.resetModules();
  vi.doUnmock("../src/player/clerk-browser.js");
  vi.doUnmock("../src/player/player-client.js");
  vi.doUnmock("../src/landing/visit-beacon.js");
  vi.doUnmock("../src/game/quest-progress.js");
});

describe("Landing controller P3 fixes", () => {
  it("shows Continue Quest only when stored Quest progress is incomplete (B-77)", async () => {
    vi.resetModules();
    localStorage.setItem(
      QUEST_KEY,
      JSON.stringify({
        version: 1,
        questId: "quest_complete_1",
        levelId: "trail-scout",
        labyrinthNumber: 20,
        completedLabyrinths: 20,
        usedMapFingerprints: ["map-a"],
        usedQuestionIds: ["question-a"],
        nextQuestionOrdinal: 1,
        complete: true
      })
    );
    vi.doMock("../src/landing/visit-beacon.js", () => ({
      sendVisitBeacon: vi.fn()
    }));

    const { renderLanding } = await import("../src/landing/landing-controller.js");
    const root = document.createElement("div");
    document.body.append(root);
    renderLanding(root);
    await vi.dynamicImportSettled();

    expect(document.getElementById("landing-primary-action")?.textContent).toBe(
      "Enter the Maze"
    );

    vi.resetModules();
    document.body.innerHTML = "";
    localStorage.setItem(
      QUEST_KEY,
      JSON.stringify({
        version: 1,
        questId: "quest_active_1",
        levelId: "trail-scout",
        labyrinthNumber: 4,
        completedLabyrinths: 3,
        usedMapFingerprints: ["map-a"],
        usedQuestionIds: ["question-a"],
        nextQuestionOrdinal: 1,
        complete: false
      })
    );
    const { renderLanding: renderActiveLanding } = await import(
      "../src/landing/landing-controller.js"
    );
    const activeRoot = document.createElement("div");
    document.body.append(activeRoot);
    renderActiveLanding(activeRoot);

    await vi.waitFor(() => {
      expect(document.getElementById("landing-primary-action")?.textContent).toBe(
        "Continue Quest"
      );
    });
  });

  it("sets clerkReady only after initialize() succeeds and avoids racing concurrent sign-in clicks (B-78)", async () => {
    vi.resetModules();
    /** @type {(value: boolean) => void} */
    let resolveInit = () => {};
    let initCalls = 0;
    const openSignIn = vi.fn(async () => true);

    vi.doMock("../src/landing/visit-beacon.js", () => ({
      sendVisitBeacon: vi.fn()
    }));
    vi.doMock("../src/player/clerk-browser.js", () => ({
      createClerkBrowser: () => ({
        initialize: () => {
          initCalls += 1;
          return new Promise((resolve) => {
            resolveInit = resolve;
          });
        },
        getToken: async () => null,
        get user() {
          return null;
        },
        openSignIn,
        openUserProfile: async () => true
      })
    }));
    vi.doMock("../src/player/player-client.js", () => ({
      createPlayerApiClient: () => ({
        getProfile: async () => ({ profile: null })
      })
    }));

    const { renderLanding } = await import("../src/landing/landing-controller.js");
    const root = document.createElement("div");
    document.body.append(root);
    renderLanding(root);

    const headerSignIn = /** @type {HTMLButtonElement} */ (
      document.getElementById("landing-sign-in")
    );
    const heroSignIn = /** @type {HTMLButtonElement} */ (
      document.getElementById("landing-sign-in-hero")
    );

    // Click header Sign in, then immediately click hero Sign in while init is still pending.
    headerSignIn.click();
    heroSignIn.click();
    await Promise.resolve();

    expect(initCalls).toBe(1);
    expect(openSignIn).not.toHaveBeenCalled();

    resolveInit(true);
    await vi.waitFor(() => {
      expect(openSignIn).toHaveBeenCalledTimes(2);
    });
  });

  it("re-syncs account presentation when onChange fires mid-profile fetch, clears aria-busy on failure, and keeps configured sign-in clickable for retry", async () => {
    vi.resetModules();
    document.cookie = "__client_uat=1712345678";
    /** @type {any} */
    let currentUser = { id: "user_1" };
    /** @type {() => void} */
    let onChange = () => {};
    /** @type {(value: { profile: { username: string } | null }) => void} */
    let resolveProfile = () => {};
    let shouldFailInit = true;
    let initAttempt = 0;

    vi.doMock("../src/landing/visit-beacon.js", () => ({
      sendVisitBeacon: vi.fn()
    }));
    vi.doMock("../src/player/clerk-browser.js", () => ({
      createClerkBrowser: (/** @type {any} */ opts) => {
        onChange = opts.onChange;
        return {
          configured: true,
          initialize: async () => {
            initAttempt += 1;
            if (shouldFailInit) {
              throw new Error("Transient Clerk load error");
            }
            return true;
          },
          getToken: async () => null,
          get user() {
            return currentUser;
          },
          openSignIn: async () => true,
          openUserProfile: async () => true
        };
      }
    }));
    vi.doMock("../src/player/player-client.js", () => ({
      createPlayerApiClient: () => ({
        getProfile: () =>
          new Promise((resolve) => {
            resolveProfile = resolve;
          })
      })
    }));

    try {
      const { renderLanding } = await import("../src/landing/landing-controller.js");
      const root = document.createElement("div");
      document.body.append(root);
      renderLanding(root);

      const headerSignIn = /** @type {HTMLButtonElement} */ (
        document.getElementById("landing-sign-in")
      );
      const heroSignIn = /** @type {HTMLButtonElement} */ (
        document.getElementById("landing-sign-in-hero")
      );

      // Boot syncAccount fails transiently -> clears aria-busy and leaves retry enabled.
      await vi.waitFor(() => expect(initAttempt).toBe(1));
      expect(headerSignIn.disabled).toBe(false);
      expect(heroSignIn.disabled).toBe(false);
      expect(headerSignIn.hasAttribute("aria-busy")).toBe(false);

      // Recovery attempt succeeds, loads profile, and re-runs when onChange fires mid-fetch.
      shouldFailInit = false;
      headerSignIn.click();
      await vi.waitFor(() => expect(initAttempt).toBe(2));
      currentUser = null;
      onChange();
      resolveProfile({ profile: { username: "OldExplorer" } });

      await vi.waitFor(() => {
        expect(headerSignIn.textContent).toBe("Sign in");
        expect(heroSignIn.textContent).toBe("Sign in");
      });
    } finally {
      document.cookie = "__client_uat=0; expires=Thu, 01 Jan 1970 00:00:00 GMT";
    }
  });
});
