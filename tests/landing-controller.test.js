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
});
