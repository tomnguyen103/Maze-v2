// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRun } from "../src/game/engine-gen1/game-session.js";

function setupP1bDom() {
  document.body.innerHTML = `
    <div id="canvas-frame"><canvas id="maze-canvas" tabindex="0"></canvas></div>
    <button id="pause-run" type="button">Pause</button>
    <button id="new-run" type="button">New Quest</button>
    <button id="atlas-button" type="button">Atlas</button>
    <button id="daily-button" type="button">Daily</button>
    <button id="journal-button" type="button">Journal</button>
    <button id="records-button" type="button">Records</button>
    <button id="settings-button" type="button">Settings</button>
    <button id="theme-button" type="button">Theme</button>
    <button id="sound-button" type="button">Sound</button>
    <button id="pulse-action" type="button">Pulse</button>
    <button id="bell-action" type="button">Bell</button>
    <button id="trail-compass-discover" type="button">Compass</button>
    <span id="run-state"></span>
    <span id="warden-state"></span>
    <span id="warden-readout"></span>
    <span id="warden-guild"></span>
    <span id="field-note"></span>
    <span id="best-run"></span>
    <span id="level-tag"></span>
    <span id="echo-count"></span>
    <span id="moves-value"></span>
    <span id="time-value"></span>
    <span id="score-value"></span>
    <div id="echo-meter"></div>
    <div id="vitality-meter"></div>
    <div id="story-log"></div>
    <div id="event-ribbon"></div>
    <div id="live-region"></div>
    <div id="echo-bridge-legend"></div>
    <div id="tide-door-legend"></div>
    <div id="signal-bell-legend"></div>
    <div id="windway-legend"></div>
    <details id="echo-lens" hidden><div id="echo-lens-content"></div></details>

    <dialog id="result-dialog">
      <p id="result-kicker"></p>
      <h2 id="result-title" tabindex="-1"></h2>
      <p id="result-summary"></p>
      <span id="result-time"></span>
      <span id="result-moves"></span>
      <span id="result-echoes"></span>
      <span id="result-seed"></span>
      <span id="result-rank"></span>
      <p id="result-note"></p>
      <div id="result-sync-choice" hidden>
        <button id="result-sync-accept" type="button"></button>
      </div>
      <div id="result-atlas" hidden>
        <span id="result-atlas-title"></span>
        <span id="result-atlas-note"></span>
        <div id="result-atlas-dots"></div>
      </div>
      <button id="replay-run" type="button">Retry</button>
      <button id="fresh-run" type="button">New Quest</button>
      <button id="result-play-seed" type="button" hidden>Play Seed</button>
      <button id="result-copy-seed" type="button">Copy Seed</button>
    </dialog>

    <dialog id="records-dialog">
      <h2 id="records-title">Run Records</h2>
      <div id="records-summary"></div>
      <div id="run-records"></div>
      <button id="records-close" type="button">Close</button>
    </dialog>

    <dialog id="level-dialog">
      <div id="level-dialog-progress"></div>
      <div class="level-dialog__step" data-step="1"><h2 tabindex="-1">Step 1</h2></div>
      <div class="level-dialog__step" data-step="2"><h2 tabindex="-1">Step 2</h2></div>
      <div class="level-dialog__step" data-step="3"><h2 tabindex="-1">Step 3</h2></div>
      <div id="practice-intention-options">
        <input type="radio" name="practice-intention" value="explore" checked />
      </div>
      <div id="practice-intention-guidance"></div>
      <div id="practice-intention-status"></div>
      <div id="learning-deck-options"></div>
      <div id="level-cards">
        <button type="button" data-level="bright-start">Bright Start</button>
      </div>
      <button id="level-dialog-next-1" type="button">Next</button>
      <button id="level-dialog-back-2" type="button">Back</button>
      <button id="level-dialog-next-2" type="button">Next</button>
      <button id="level-dialog-back-3" type="button">Back</button>
      <button id="first-light-replay" type="button">Replay First Light</button>
      <button id="level-cancel" type="button">Cancel</button>
    </dialog>

    <dialog id="challenge-dialog">
      <p id="challenge-kicker"></p>
      <h2 id="challenge-title"></h2>
      <p id="challenge-question" tabindex="-1"></p>
      <p id="challenge-source"></p>
      <p id="challenge-mixed-notice" hidden></p>
      <div id="challenge-choices"></div>
      <button id="hint-button" type="button">Hint</button>
      <p id="challenge-hint" hidden></p>
      <button id="skip-question" type="button">Skip</button>
      <button id="gate-staging-skip" type="button" hidden>Continue</button>
      <div id="skip-warning" hidden>
        <button id="skip-cancel" type="button">Cancel</button>
        <button id="skip-confirm" type="button">Confirm</button>
      </div>
      <div id="challenge-lens-panel" hidden>
        <details id="challenge-echo-lens" hidden><div id="challenge-echo-lens-content"></div></details>
        <button id="challenge-echo-lens-continue" type="button">Continue</button>
      </div>
    </dialog>

    <dialog id="first-light-dialog"><h2 id="first-light-title" tabindex="-1"></h2><button id="first-light-start" type="button"></button><button id="first-light-skip" type="button"></button></dialog>
    <dialog id="daily-dialog"></dialog>
    <dialog id="journal-dialog"></dialog>
    <dialog id="practice-dialog"></dialog>
    <dialog id="lifetime-dialog"></dialog>
  `;
  document.querySelectorAll("dialog").forEach((dialog) => {
    Object.defineProperty(dialog, "open", {
      configurable: true,
      get: () => dialog.hasAttribute("open"),
      set: (value) => {
        if (value) {
          dialog.setAttribute("open", "");
        } else {
          dialog.removeAttribute("open");
        }
      }
    });
    dialog.showModal = () => {
      dialog.setAttribute("open", "");
    };
    dialog.close = () => {
      dialog.removeAttribute("open");
      dialog.dispatchEvent(new Event("close"));
    };
  });

  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
  const explicit = {
    atlasButton: document.getElementById("atlas-button"),
    best: document.getElementById("best-run"),
    bell: document.getElementById("bell-action"),
    canvasFrame: document.getElementById("canvas-frame"),
    challengeChoices: document.getElementById("challenge-choices"),
    challengeDialog: document.getElementById("challenge-dialog"),
    challengeEchoLens: document.getElementById("challenge-echo-lens"),
    challengeEchoLensContent: document.getElementById("challenge-echo-lens-content"),
    challengeEchoLensContinue: document.getElementById("challenge-echo-lens-continue"),
    challengeFeedback: document.createElement("div"),
    challengeKicker: document.getElementById("challenge-kicker"),
    challengeLensPanel: document.getElementById("challenge-lens-panel"),
    challengeNotice: document.getElementById("challenge-mixed-notice"),
    challengePromise: document.createElement("div"),
    challengeQuestion: document.getElementById("challenge-question"),
    challengeSource: document.getElementById("challenge-source"),
    challengeTitle: document.getElementById("challenge-title"),
    dailyButton: document.getElementById("daily-button"),
    dailyDialog: document.getElementById("daily-dialog"),
    echoCount: document.getElementById("echo-count"),
    echoLens: document.getElementById("echo-lens"),
    echoLensContent: document.getElementById("echo-lens-content"),
    echoMeter: document.getElementById("echo-meter"),
    echoBridgeLegend: document.getElementById("echo-bridge-legend"),
    eventRibbon: document.getElementById("event-ribbon"),
    fieldNote: document.getElementById("field-note"),
    firstLightDialog: document.getElementById("first-light-dialog"),
    firstLightReplay: document.getElementById("first-light-replay"),
    firstLightSkip: document.getElementById("first-light-skip"),
    firstLightStart: document.getElementById("first-light-start"),
    firstLightTitle: document.getElementById("first-light-title"),
    freshRun: document.getElementById("fresh-run"),
    gateStagingSkip: document.getElementById("gate-staging-skip"),
    hintButton: document.getElementById("hint-button"),
    journalButton: document.getElementById("journal-button"),
    journalDialog: document.getElementById("journal-dialog"),
    learningDeckOptions: document.getElementById("learning-deck-options"),
    levelCards: document.getElementById("level-cards"),
    levelDialog: document.getElementById("level-dialog"),
    levelDialogBack2: document.getElementById("level-dialog-back-2"),
    levelDialogBack3: document.getElementById("level-dialog-back-3"),
    levelDialogNext1: document.getElementById("level-dialog-next-1"),
    levelDialogNext2: document.getElementById("level-dialog-next-2"),
    levelDialogProgress: document.getElementById("level-dialog-progress"),
    lifetimeDialog: document.getElementById("lifetime-dialog"),
    liveRegion: document.getElementById("live-region"),
    moves: document.getElementById("moves-value"),
    newRun: document.getElementById("new-run"),
    pause: document.getElementById("pause-run"),
    practiceDialog: document.getElementById("practice-dialog"),
    practiceIntentionGuidance: document.getElementById("practice-intention-guidance"),
    practiceIntentionOptions: document.getElementById("practice-intention-options"),
    practiceIntentionStatus: document.getElementById("practice-intention-status"),
    pulse: document.getElementById("pulse-action"),
    pulseCount: document.createElement("span"),
    questHeadline: document.createElement("span"),
    questLevelName: document.createElement("span"),
    questStage: document.createElement("span"),
    questSyncStatus: document.createElement("span"),
    questionHint: document.getElementById("challenge-hint"),
    recordsButton: document.getElementById("records-button"),
    recordsClose: document.getElementById("records-close"),
    recordsDialog: document.getElementById("records-dialog"),
    replay: document.getElementById("replay-run"),
    resultAccessNote: document.getElementById("result-note"),
    resultAtlas: document.getElementById("result-atlas"),
    resultDialog: document.getElementById("result-dialog"),
    resultEchoes: document.getElementById("result-echoes"),
    resultKicker: document.getElementById("result-kicker"),
    resultMoves: document.getElementById("result-moves"),
    resultPlaySeed: document.getElementById("result-play-seed"),
    resultPractice: document.createElement("button"),
    resultRank: document.getElementById("result-rank"),
    resultSeed: document.getElementById("result-seed"),
    resultSummary: document.getElementById("result-summary"),
    resultTime: document.getElementById("result-time"),
    resultTitle: document.getElementById("result-title"),
    runRecords: document.getElementById("run-records"),
    runState: document.getElementById("run-state"),
    seedCopy: document.createElement("button"),
    seedCopyHint: document.createElement("span"),
    seedValue: document.createElement("span"),
    settingsButton: document.getElementById("settings-button"),
    signalBellLegend: document.getElementById("signal-bell-legend"),
    skipCancel: document.getElementById("skip-cancel"),
    skipConfirm: document.getElementById("skip-confirm"),
    skipQuestion: document.getElementById("skip-question"),
    skipWarning: document.getElementById("skip-warning"),
    skipWarningText: document.createElement("span"),
    sound: document.getElementById("sound-button"),
    storyLog: document.getElementById("story-log"),
    themeButton: document.getElementById("theme-button"),
    tideDoorLegend: document.getElementById("tide-door-legend"),
    time: document.getElementById("time-value"),
    trailCompassDiscover: document.getElementById("trail-compass-discover"),
    vitalityCount: document.createElement("span"),
    vitalityMeter: document.getElementById("vitality-meter"),
    wardenGuild: document.getElementById("warden-guild"),
    wardenReadout: document.getElementById("warden-readout"),
    wardenState: document.getElementById("warden-state"),
    windwayLegend: document.getElementById("windway-legend")
  };
  const elements = new Proxy(explicit, {
    get(target, prop) {
      if (prop in target) return /** @type {any} */ (target)[prop];
      const el = document.createElement("div");
      /** @type {any} */ (target)[prop] = el;
      return el;
    }
  });
  vi.doMock("../src/game/shell/elements.js", () => ({
    canvas,
    elements,
    renderer: { render: vi.fn(), loadFonts: async () => {} }
  }));
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.resetModules();
  vi.doUnmock("../src/game/shell/elements.js");
  vi.doUnmock("../src/game/shell/hud.js");
  vi.doUnmock("../src/game/shell/player.js");
  vi.doUnmock("../src/game/shell/offline.js");
  vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
  vi.doUnmock("../src/game/shell/daily.js");
  vi.doUnmock("../src/game/shell/run-loop.js");
  vi.doUnmock("../src/game/shell/records-shell.js");
  vi.doUnmock("../src/game/shell/level-picker-shell.js");
  vi.doUnmock("../src/player/deck-picker.js");
  vi.doUnmock("../src/player/deck-picker.js?retry=1");
  vi.doUnmock("../src/game/quest-atlas-view.js");
  vi.doUnmock("../src/player/access-settings-view.js");
  vi.restoreAllMocks();
});

describe("P1b challenge stability & fetch recovery (B-27, B-100)", () => {
  it("keeps choice button nodes and focus intact when toggling Hint on an active Challenge (B-100)", async () => {
    vi.resetModules();
    setupP1bDom();
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    const { syncChallengeDialog } = await import("../src/game/shell/challenge.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const baseRun = createRun("CHAL-100", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 1,
        attempt: 1,
        questionId: "q-100",
        hintRevealed: false,
        question: {
          id: "q-100",
          prompt: "Which direction opens the north gate?",
          hint: "Read the compass rose.",
          choices: [
            { id: "a", label: "North" },
            { id: "b", label: "South" }
          ],
          answerId: "a",
          topicId: "t1",
          learningObjectiveId: "lo1",
          difficultyBand: "foundation"
        }
      }
    });

    syncChallengeDialog();
    const firstBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('#challenge-choices button[data-answer="a"]')
    );
    expect(firstBtn).toBeTruthy();
    firstBtn.focus();
    expect(document.activeElement).toBe(firstBtn);

    // Reveal hint: button instance and focus must remain untouched.
    shellState.hintVisible = true;
    shellState.run = /** @type {any} */ ({
      ...shellState.run,
      challenge: { ...shellState.run.challenge, hintRevealed: true }
    });
    syncChallengeDialog();

    const afterBtn = document.querySelector('#challenge-choices button[data-answer="a"]');
    expect(afterBtn).toBe(firstBtn);
    expect(document.activeElement).toBe(firstBtn);
  });

  it("aborts timed-out /api/question fetches, falls back cleanly, and renders Retry/Close when exhausted (B-27)", async () => {
    vi.useFakeTimers();
    vi.resetModules();
    setupP1bDom();
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      },
      recordLearningOutcome: vi.fn()
    }));

    let abortSignals = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn((_url, init) => {
        if (init?.signal) {
          abortSignals += 1;
        }
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        });
      })
    );

    const { loadChallengeQuestion } = await import("../src/game/shell/challenge.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const baseRun = createRun("CHAL-27", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1);
    shellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 1,
        attempt: 1,
        questionId: null,
        hintRevealed: false,
        question: null
      }
    });

    const loadPromise = loadChallengeQuestion();
    // The question loop loads as a lazy chunk, so the fetch starts one hop later.
    await vi.waitFor(() => {
      expect(abortSignals).toBeGreaterThan(0);
    });
    await vi.advanceTimersByTimeAsync(10_000);
    await loadPromise;

    expect(abortSignals).toBeGreaterThan(0);

    // When all candidate questionIds are exhausted, Retry and Close buttons appear.
    shellState.questionRequestKey = "";
    shellState.run = /** @type {any} */ ({
      ...shellState.run,
      challenge: {
        ...shellState.run.challenge,
        question: null
      }
    });
    shellState.questProgress = /** @type {any} */ ({
      ...shellState.questProgress,
      usedQuestionIds: Array.from({ length: 500 }, (_, i) => `fallback-${i}`),
      includes: undefined
    });
    // Override includes only to force exhaustion cleanly without hardcoding bundled IDs.
    shellState.questProgress.usedQuestionIds = /** @type {any} */ ({
      includes: () => true
    });
    const exhaustedPromise = loadChallengeQuestion();
    await vi.advanceTimersByTimeAsync(10_000);
    await exhaustedPromise;

    expect(document.querySelector('#challenge-choices button[data-challenge-retry="true"]')).toBeTruthy();
    expect(document.querySelector('#challenge-choices button[data-challenge-close="true"]')).toBeTruthy();
  });
});

describe("P1b terminal races, Class removal, pause button, & modal guards (B-97, B-98, B-104, B-106)", () => {
  it("disables #pause-run while modal chunk is loading and on terminal runs unless Retry summary applies (B-104, B-106)", async () => {
    vi.resetModules();
    setupP1bDom();
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      }
    }));
    const { updateInterface } = await import("../src/game/shell/hud.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1);
    const pauseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pause-run"));
    const resultDialog = /** @type {HTMLDialogElement} */ (document.getElementById("result-dialog"));

    const wonRun = { ...createRun("TERM-106", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }), status: /** @type {const} */ ("won") };
    shellState.run = wonRun;
    shellState.runFinished = true;
    shellState.terminalOutcomeRemoved = true;
    updateInterface();
    expect(pauseBtn.disabled).toBe(true);

    shellState.terminalOutcomeRemoved = false;
    resultDialog.setAttribute("open", "");
    updateInterface();
    expect(pauseBtn.disabled).toBe(true);

    resultDialog.removeAttribute("open");
    updateInterface();
    expect(pauseBtn.disabled).toBe(false);
    expect(pauseBtn.textContent).toBe("Retry summary");

    // Modal load counter locks pause button and togglePause until all concurrent loads finish.
    shellState.run = createRun("LOAD-104", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.runFinished = false;
    shellState.modalLoadCount = 2;
    updateInterface();
    expect(pauseBtn.disabled).toBe(true);

    const { togglePause } = await import("../src/game/shell/run-loop.js");
    togglePause();
    expect(shellState.run.status).toBe("active");

    shellState.modalLoadCount = 1;
    updateInterface();
    expect(pauseBtn.disabled).toBe(true);
    togglePause();
    expect(shellState.run.status).toBe("active");

    shellState.modalLoadCount = 0;
    updateInterface();
    expect(pauseBtn.disabled).toBe(false);
  });

  it("separates stale run races from Class removal and renders explicit Class removal result card (B-97, B-98)", async () => {
    vi.resetModules();
    setupP1bDom();
    const saveNextLocatorSpy = vi.fn();
    /** @type {((v?: any) => void) | undefined} */
    let resolveDeferred;
    const deferredDone = new Promise((r) => {
      resolveDeferred = r;
    });
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: () => deferredDone,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: saveNextLocatorSpy
    }));
    vi.doMock("../src/game/shell/offline.js", () => ({
      beginActiveRunRecovery: async () => {},
      loadClassExpeditionPlay: () =>
        Promise.resolve({
          recordOutcome: async () => "removed"
        }),
      loadRecoveredRun: async () => null,
      openCampfireResume: async () => {},
      reportActiveRunRecoveryUnavailable: () => {}
    }));
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed" }),
      playerController: {
        getAuthenticatedUserId: () => "user_1",
        hasAuthenticatedUser: () => true,
        isAuthenticated: async () => true,
        submitEscapedRun: async () => {}
      }
    }));

    const { persistTerminalOutcome } = await import("../src/game/shell/run-loop.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const finishedRun = {
      ...createRun("CLASS-98", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    shellState.questProgress = createQuestProgress("bright-start", 1);
    shellState.run = finishedRun;
    shellState.activeRunLocator = /** @type {any} */ ({
      version: 3,
      runId: "run_class_removed_98",
      pending: false,
      seed: "CLASS-98",
      levelId: "bright-start",
      labyrinthNumber: 1
    });

    const removedOutcome = await persistTerminalOutcome();
    expect(removedOutcome.kind).toBe("removed");

    // Verify finishRun in run-finish-shell.js opens the dialog with Class removal notice.
    const { elements } = await import("../src/game/shell/elements.js");
    const { createRunFinishShell } = await import("../src/game/shell/run-finish-shell.js");
    const finishShell = createRunFinishShell(/** @type {any} */ ({
      elements,
      playerController: { hasAuthenticatedUser: () => true },
      getRun: () => shellState.run,
      isRunFinished: () => shellState.runFinished,
      markFirstLightSeen: () => {},
      getRunRecords: () => [],
      ensureDailyShell: async () => null,
      setRunResultState: () => {},
      setPlaySeedTarget: () => {},
      getPlaySeedTarget: () => null,
      runResultCardStart: async (/** @type {any} */ fn) => fn(),
      startSharedRun: async () => true,
      setSimpleResultCard: () => {},
      showDemoAccountGate: () => {},
      updateInterface: () => {},
      formatTime: () => "00:00",
      announce: vi.fn(),
      showEvent: vi.fn(),
      playMotion: () => {},
      clearResultCard: () => {}
    }));

    await finishShell.finishRun(removedOutcome);
    expect(elements.resultDialog.open).toBe(true);
    expect(elements.resultTitle.textContent).toContain("Removed");
    expect(elements.freshRun.dataset.resultAction).toBe("dismiss-access");

    // Stale race after applyPendingDeferredCloudQuest must return "stale" and NOT save next boundary locator.
    vi.resetModules();
    setupP1bDom();
    /** @type {((v?: any) => void) | undefined} */
    let triggerDeferred;
    const deferGate = new Promise((r) => {
      triggerDeferred = r;
    });
    /** @type {((v?: any) => void) | undefined} */
    let signalDeferredReached;
    const deferredReached = new Promise((r) => {
      signalDeferredReached = r;
    });
    const staleBoundarySpy = vi.fn();
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: () => {
        signalDeferredReached?.();
        return deferGate;
      },
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: staleBoundarySpy
    }));
    vi.doMock("../src/game/shell/offline.js", () => ({
      beginActiveRunRecovery: async () => {},
      loadClassExpeditionPlay: () => null,
      loadRecoveredRun: async () => null,
      openCampfireResume: async () => {},
      reportActiveRunRecoveryUnavailable: () => {}
    }));
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed" }),
      playerController: {
        getAuthenticatedUserId: () => "user_1",
        hasAuthenticatedUser: () => true,
        isAuthenticated: async () => true,
        submitEscapedRun: async () => {}
      }
    }));
    const runLoop2 = await import("../src/game/shell/run-loop.js");
    const state2 = (await import("../src/game/shell/state.js")).shellState;
    const { createQuestProgress: makeProg2 } = await import("../src/game/quest-progress.js");
    const { getQuestLevel: getLvl2 } = await import("../src/questions/quest-levels.js");
    state2.currentLevel = getLvl2("bright-start");
    state2.questProgress = makeProg2("bright-start", 1);
    const oldRun = {
      ...createRun("STALE-97", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    state2.run = oldRun;
    const pendingOutcome = runLoop2.persistTerminalOutcome();
    // Wait until persistTerminalOutcome actually enters applyPendingDeferredCloudQuest(), then replace state2.run.
    await deferredReached;
    state2.run = createRun("NEW-RUN-97", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    triggerDeferred?.();
    const staleOutcome = await pendingOutcome;
    expect(staleOutcome.kind).toBe("stale");
    expect(staleBoundarySpy).not.toHaveBeenCalled();
    resolveDeferred?.();
  });

  it("restores focus and updates pause label on #result-dialog Escape close (B-20, B-72)", async () => {
    vi.resetModules();
    setupP1bDom();
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      }
    }));
    const { initFirstLightAndRecordsListeners } = await import("../src/game/shell/first-light-records.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const pauseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pause-run"));
    const resultDialog = /** @type {HTMLDialogElement} */ (document.getElementById("result-dialog"));

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1);
    shellState.run = { ...createRun("ESC-20", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }), status: "won" };
    shellState.runFinished = true;
    shellState.resultDialogOpener = pauseBtn;
    initFirstLightAndRecordsListeners();

    resultDialog.setAttribute("open", "");
    resultDialog.close();
    expect(pauseBtn.textContent).toBe("Retry summary");
    expect(document.activeElement).toBe(pauseBtn);
  });

  it("ignores duplicate record replay clicks before lazy load resolves, moves focus into #records-dialog, and restores opener (B-25, B-72)", async () => {
    vi.resetModules();
    setupP1bDom();
    const { initFirstLightAndRecordsListeners } = await import("../src/game/shell/first-light-records.js");
    const { createRecordsShell } = await import("../src/game/shell/records-shell.js");
    const { elements } = await import("../src/game/shell/elements.js");
    const { shellState } = await import("../src/game/shell/state.js");

    /** @type {((v?: any) => void) | undefined} */
    let resolvePicker;
    const pickerPromise = new Promise((r) => {
      resolvePicker = r;
    });
    const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
    const startRecordedLabyrinth = vi.fn(async () => {
      elements.recordsDialog.close();
      canvas.focus({ preventScroll: true });
      return true;
    });
    const recordsShell = createRecordsShell(/** @type {any} */ ({
      elements,
      shellState,
      playerController: { getAuthenticatedUserId: () => null },
      announce: vi.fn(),
      togglePause: vi.fn(),
      renderRunRecords: async () => true,
      openRunReplay: async () => {},
      loadLevelPickerShell: () => pickerPromise,
      loadRunRecordsView: async () => null,
      lazyShellView: () => async () => ({ renderRunRecords: () => true, copyRecordShareLink: async () => {} }),
      loadShellWithFeedback: async (/** @type {any} */ _el, /** @type {any} */ loader) => loader()
    }));

    shellState.run = createRun("REC-72", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    elements.recordsButton.focus();
    await recordsShell.openRecords();
    expect(elements.recordsDialog.open).toBe(true);
    expect(document.activeElement).toBe(elements.recordsClose);

    // Escape / Close restores focus to opener.
    elements.recordsDialog.close();
    expect(document.activeElement).toBe(elements.recordsButton);

    // Reopen and click Play This Seed: duplicate clicks call once, and closing keeps focus on canvas.
    elements.recordsButton.focus();
    await recordsShell.openRecords();
    const rowBtn = document.createElement("button");
    rowBtn.dataset.seed = "REC-72";
    rowBtn.dataset.recordAction = "replay";
    rowBtn.dataset.recordIndex = "0";
    elements.runRecords.appendChild(rowBtn);

    const firstClick = recordsShell.handleRunRecordClick(/** @type {any} */ ({ target: rowBtn }));
    const secondClick = recordsShell.handleRunRecordClick(/** @type {any} */ ({ target: rowBtn }));
    resolvePicker?.({ startRecordedLabyrinth });
    await Promise.all([firstClick, secondClick]);
    expect(startRecordedLabyrinth).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(canvas);
    void initFirstLightAndRecordsListeners;
  });

  it("pauses active Quest Run on openLevelPicker, resumes on Escape, updates First Light UI, restores opener focus, and sets deck retry (B-21, B-25, B-96, deck-picker)", async () => {
    vi.resetModules();
    setupP1bDom();
    const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
    const { elements, canvas } = await import("../src/game/shell/elements.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");

    let run = createRun("PICK-21", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    let firstLightActive = false;
    const togglePause = vi.fn(() => {
      run = { ...run, status: run.status === "active" ? "paused" : "active" };
    });
    const updateInterface = vi.fn();
    let pickerLoads = 0;
    let retryLoads = 0;
    vi.doMock("../src/player/deck-picker.js", () => {
      pickerLoads += 1;
      throw new Error("Offline deck");
    });
    vi.doMock("../src/player/deck-picker.js?retry=1", () => {
      retryLoads += 1;
      return { renderLearningDeckOptions: vi.fn() };
    });

    const openerBtn = elements.newRun;
    openerBtn.focus();

    const shell = createLevelPickerShell(/** @type {any} */ ({
      elements,
      canvas,
      highestPublishedLevelNumber: 3,
      getDefaultLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed" }),
      getPublishedLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed" }),
      learningDeckForNewQuest: () => ({ deckId: "mixed", revision: "1", label: "Mixed" }),
      getQuestProgress: () => createQuestProgress("bright-start", 1),
      setQuestProgress: () => {},
      setCurrentLabyrinthNumber: () => {},
      setMustChooseLevel: () => {},
      isFirstLightActive: () => firstLightActive,
      clearActiveFirstLight: () => {
        firstLightActive = false;
      },
      isFirstLightHandoff: () => false,
      startFirstLightHandoff: () => {},
      clearFirstLightHandoff: () => {},
      applyDeferredCloudQuest: async () => {},
      clearDeferredCloudQuest: () => {},
      getRun: () => run,
      setRun: (/** @type {any} */ next) => {
        run = next;
      },
      togglePause,
      updateInterface,
      canOpenStartChoice: async () => true,
      authorizeRunLocator: async () => true,
      readRunAccessConfig: async () => {},
      ensureEngine: async () => true,
      createFreshLocator: () => ({}),
      createRunAccessId: () => "run_id",
      withRunAccessId: (/** @type {any} */ l) => l,
      beginActiveRunRecovery: async () => {},
      startRun: async () => {},
      loadQuestContinuityController: async () => null,
      openDialog: (/** @type {HTMLDialogElement} */ d) => d.showModal(),
      closeDialogs: () => {},
      announce: vi.fn()
    }));

    await shell.openLevelPicker(false, openerBtn);
    expect(togglePause).toHaveBeenCalledTimes(1);
    expect(run.status).toBe("paused");
    expect(elements.levelDialog.open).toBe(true);

    // Let failed deck-picker import reject, then close level dialog.
    await vi.waitFor(() => {
      expect(pickerLoads).toBe(1);
    });
    elements.levelDialog.close();
    expect(togglePause).toHaveBeenCalledTimes(2);
    expect(run.status).toBe("active");
    expect(document.activeElement).toBe(openerBtn);

    // First Light path calls updateInterface after pausing, and reopening retries deck-picker (?retry=1).
    firstLightActive = true;
    await shell.openLevelPicker(true, openerBtn);
    await vi.waitFor(() => {
      expect(retryLoads).toBe(1);
    });
    expect(updateInterface).toHaveBeenCalled();
  });

  it("signals modalLoadPending around quest-atlas-opener and access-settings-opener chunk awaits (B-104)", async () => {
    vi.resetModules();
    setupP1bDom();
    /** @type {((v?: any) => void) | undefined} */
    let resolveView;
    const viewGate = new Promise((r) => {
      resolveView = r;
    });
    vi.doMock("../src/game/quest-atlas-view.js", () => ({
      createQuestAtlasView: async () => {
        await viewGate;
        return { show: vi.fn() };
      }
    }));
    vi.doMock("../src/player/access-settings-view.js", () => ({
      createAccessSettingsView: async () => {
        await viewGate;
        return { show: vi.fn(), replaceSavedSettings: vi.fn() };
      }
    }));

    const { showQuestAtlas } = await import("../src/game/shell/quest-atlas-opener.js");
    const { openAccessSettings } = await import("../src/game/shell/access-settings-opener.js");
    const atlasPending = /** @type {boolean[]} */ ([]);
    const settingsPending = /** @type {boolean[]} */ ([]);
    const trigger = document.createElement("button");

    const atlasP = showQuestAtlas(
      /** @type {any} */ ({
        getRun: () => ({ status: "active" }),
        getRunRecords: () => [],
        getQuestProgress: () => ({ completedLabyrinths: 0, regions: {} }),
        togglePause: vi.fn(),
        announce: vi.fn(),
        openRunReplay: vi.fn(),
        openWorkshop: vi.fn(),
        onLoadPending: (/** @type {boolean} */ p) => atlasPending.push(p)
      }),
      trigger
    );
    expect(atlasPending).toEqual([true]);

    const settingsP = openAccessSettings(
      /** @type {any} */ ({
        getRun: () => ({ status: "active" }),
        togglePause: vi.fn(),
        announce: vi.fn(),
        onApply: vi.fn(),
        onSave: async () => ({ close: true }),
        onLoadPending: (/** @type {boolean} */ p) => settingsPending.push(p)
      }),
      trigger
    );
    expect(settingsPending).toEqual([true]);

    resolveView?.();
    await Promise.all([atlasP, settingsP]);
    expect(atlasPending).toEqual([true, false]);
    expect(settingsPending).toEqual([true, false]);
  });

  it("rejects empty or malformed ?daily= query params before marking dailyRequest pending (PR #340)", async () => {
    vi.resetModules();
    setupP1bDom();
    window.history.replaceState({}, "", "/play?daily=not-a-date");
    await import("../src/game/shell/daily.js");
    const { shellState } = await import("../src/game/shell/state.js");
    expect(shellState.dailyRequest).toEqual({ status: "none", requestedDate: null });
    window.history.replaceState({}, "", "/");
  });

  it("exposes enabled Retry challenge on #pause-run after closing unrecoverable Challenge and reopens via togglePause (B-27)", async () => {
    vi.resetModules();
    setupP1bDom();
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      },
      recordLearningOutcome: vi.fn()
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false }))
    );

    const { initChallengeListeners, loadChallengeQuestion, syncChallengeDialog } = await import(
      "../src/game/shell/challenge.js"
    );
    const { bindRunLoopDeps, togglePause } = await import("../src/game/shell/run-loop.js");
    const { elements } = await import("../src/game/shell/elements.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1);
    shellState.questProgress.usedQuestionIds = /** @type {any} */ ({ includes: () => true });
    const baseRun = createRun("CHAL-CLOSE-27", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 1,
        attempt: 1,
        questionId: null,
        hintRevealed: false,
        question: null
      }
    });
    const syncSpy = vi.fn(() => syncChallengeDialog());
    bindRunLoopDeps({ syncChallengeDialog: syncSpy });
    initChallengeListeners();
    elements.challengeDialog.showModal();

    await loadChallengeQuestion();
    const retryBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('#challenge-choices button[data-challenge-retry="true"]')
    );
    const closeBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('#challenge-choices button[data-challenge-close="true"]')
    );
    expect(retryBtn).toBeTruthy();
    expect(closeBtn).toBeTruthy();

    // Retry button disables on click to block duplicate clicks while fetching.
    retryBtn.click();
    expect(retryBtn.disabled).toBe(true);

    // Close unrecoverable Challenge: #pause-run switches to enabled "Retry challenge" and focuses it.
    closeBtn.click();
    expect(elements.challengeDialog.open).toBe(false);
    expect(elements.pause.disabled).toBe(false);
    expect(elements.pause.textContent).toBe("Retry challenge");
    expect(document.activeElement).toBe(elements.pause);

    // togglePause() reopens #challenge-dialog cleanly.
    togglePause();
    expect(syncSpy).toHaveBeenCalledTimes(1);
    expect(elements.challengeDialog.open).toBe(true);
    expect(elements.pause.disabled).toBe(true);
  });

  it("prevents #level-cards double-click races and falls back focus when #result-dialog opener is inside closed dialog (B-25, B-20)", async () => {
    vi.resetModules();
    setupP1bDom();
    const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
    const { elements, canvas } = await import("../src/game/shell/elements.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const {
      getDefaultLearningDeckOption,
      getPublishedLearningDeckOption
    } = await import("../src/questions/learning-deck-catalog.js");
    const { closeDialogs } = await import("../src/game/shell/hud.js");

    /** @type {((v?: any) => void) | undefined} */
    let resolveStart;
    const startGate = new Promise((r) => {
      resolveStart = r;
    });
    const startRunSpy = vi.fn(() => startGate);
    vi.doMock("../src/player/deck-picker.js", () => ({
      renderLearningDeckOptions: vi.fn()
    }));

    const wonRun = {
      ...createRun("LVL-RACE-25", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    let currentRun = /** @type {any} */ (wonRun);
    let admissionBlocked = false;
    let authImpl = async () => true;
    const togglePause = vi.fn(() => {
      if (!admissionBlocked && (currentRun.status === "active" || currentRun.status === "paused")) {
        currentRun = { ...currentRun, status: currentRun.status === "active" ? "paused" : "active" };
      }
    });
    const shell = createLevelPickerShell(/** @type {any} */ ({
      elements,
      canvas,
      highestPublishedLevelNumber: 3,
      getDefaultLearningDeckOption,
      getPublishedLearningDeckOption,
      learningDeckForNewQuest: () => getDefaultLearningDeckOption(),
      getQuestProgress: () => createQuestProgress("bright-start", 1),
      setQuestProgress: () => {},
      setCurrentLabyrinthNumber: () => {},
      setMustChooseLevel: () => {},
      isFirstLightActive: () => false,
      clearActiveFirstLight: () => {},
      isFirstLightHandoff: () => false,
      startFirstLightHandoff: () => {},
      clearFirstLightHandoff: () => {},
      applyDeferredCloudQuest: async () => {},
      clearDeferredCloudQuest: () => {},
      getRun: () => currentRun,
      setRun: (/** @type {any} */ next) => {
        currentRun = next;
      },
      togglePause,
      updateInterface: vi.fn(),
      canOpenStartChoice: async () => true,
      authorizeRunLocator: () => authImpl(),
      readRunAccessConfig: async () => {},
      ensureEngine: async () => true,
      createFreshLocator: () => ({ version: 3, runId: "run_1234567890ab", pending: false, seed: "LVL-1", levelId: "bright-start", labyrinthNumber: 1, atlasRegionId: "sunlit-court", rulesetRevision: "classic-v1" }),
      createRunAccessId: () => "run_1234567890ab",
      withRunAccessId: (/** @type {any} */ l) => l,
      beginActiveRunRecovery: async () => {},
      startRun: startRunSpy,
      loadQuestContinuityController: async () => null,
      openDialog: (/** @type {HTMLDialogElement} */ d) => d.showModal(),
      closeDialogs,
      announce: vi.fn()
    }));

    // Opening Level Picker from #result-dialog's #fresh-run and dismissing returns focus to enabled #pause-run ("Retry summary"), never closed #result-dialog.
    elements.resultDialog.showModal();
    elements.pause.disabled = false;
    elements.pause.textContent = "Retry summary";
    await shell.openLevelPicker(false, elements.freshRun);
    expect(elements.resultDialog.open).toBe(false);
    expect(elements.levelDialog.open).toBe(true);

    elements.levelDialog.close();
    expect(document.activeElement).toBe(elements.pause);

    // If user closes #level-dialog while admission blocks togglePause and admission fails, resume same paused Run.
    currentRun = createRun("ADM-RACE-25", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    /** @type {((v: boolean) => void) | undefined} */
    let resolveAuth;
    authImpl = () => {
      admissionBlocked = true;
      return new Promise((r) => {
        resolveAuth = r;
      });
    };
    await shell.openLevelPicker(false, elements.newRun);
    expect(currentRun.status).toBe("paused");
    const levelBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('#level-cards button[data-level="bright-start"]')
    );
    levelBtn.click();
    await vi.waitFor(() => {
      expect(admissionBlocked).toBe(true);
    });
    elements.levelDialog.close();
    expect(currentRun.status).toBe("paused");
    admissionBlocked = false;
    resolveAuth?.(false);
    await vi.waitFor(() => {
      expect(currentRun.status).toBe("active");
    });

    // Double-clicking #level-cards button fires startRun once while pending.
    authImpl = async () => true;
    await shell.openLevelPicker(false, elements.newRun);
    levelBtn.click();
    levelBtn.click();
    await vi.waitFor(() => {
      expect(startRunSpy).toHaveBeenCalledTimes(1);
    });
    resolveStart?.();
    await vi.waitFor(() => {
      expect(elements.levelDialog.open).toBe(false);
    });
    expect(startRunSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores deferred Cloud Quest when shellState.run changes during loadQuestSyncShell await (PR #340)", async () => {
    vi.resetModules();
    setupP1bDom();
    const applySpy = vi.fn();
    /** @type {((v?: any) => void) | undefined} */
    let resolveSyncShell;
    const syncShellGate = new Promise((r) => {
      resolveSyncShell = r;
    });
    vi.doMock("../src/game/shell/quest-sync-shell.js", () => ({
      createQuestSyncShell: () => {
        throw new Error("Unexpected direct instantiation");
      }
    }));
    vi.doMock("../src/game/shell/hud.js", () => ({
      announce: vi.fn(),
      lazyShellView: () => () => syncShellGate,
      renderQuestSyncStatus: vi.fn(),
      showEvent: vi.fn(),
      updateInterface: vi.fn()
    }));

    const { applyPendingDeferredCloudQuest } = await import(
      "../src/game/shell/quest-sync-bridge.js"
    );
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");

    shellState.run = createRun("DEFER-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.deferredCloudQuest = {
      progress: createQuestProgress("trail-scout", 2),
      source: "cloud"
    };

    const pendingApply = applyPendingDeferredCloudQuest();
    // Simulate a new Run replacing shellState.run before loadQuestSyncShell resolves.
    shellState.run = createRun("DEFER-2", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    resolveSyncShell?.({ applyDeferredCloudQuest: applySpy });
    await pendingApply;

    expect(applySpy).not.toHaveBeenCalled();
  });
});
