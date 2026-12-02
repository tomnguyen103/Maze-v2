// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createRun } from "../src/game/engine-gen1/game-session.js";

function setupP2Dom() {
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
      <p id="result-access-note" hidden></p>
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
      <ol id="run-records"></ol>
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
    resultAccessNote: document.getElementById("result-access-note"),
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
  return { canvas, elements };
}

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("P2 shell storage, recovery, and access contracts", () => {
  it("rolls back !previousLocator on denied admission, avoids overwriting mid-await locator/auth changes, and gives feedback on freeRunsRemaining === 1 chunk failure (B-03)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();

    let currentUserId = /** @type {string | null} */ ("user_alice");
    let authDeferredResolve = /** @type {((value: any) => void) | undefined} */ (undefined);
    let getRunAccessDeferred = () => ({ state: "paid", freeRunsRemaining: 0 });
    const mockAuthorizeRun = vi.fn(
      () =>
        new Promise((resolve) => {
          authDeferredResolve = resolve;
        })
    );
    let failLifetimeChunk = true;

    vi.doMock("../src/game/shell/lifetime-shell.js", () => {
      if (failLifetimeChunk) {
        return Promise.reject(new Error("chunk unavailable"));
      }
      return {
        createLifetimeShell: () => ({
          confirmLastFreeRun: vi.fn(async () => true),
          showRunAccessGate: vi.fn(),
          showDemoAccountGate: vi.fn(),
          resolveLifetimeReturn: vi.fn(async () => true),
          resumePendingRun: vi.fn(async () => false),
          requestDemoAccount: vi.fn(async () => {})
        })
      };
    });
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        auth: () => currentUserId !== null,
        getAuthenticatedUserId: () => currentUserId,
        hasAuthenticatedUser: () => currentUserId !== null,
        isAuthenticated: async () => currentUserId !== null,
        getRunAccessConfig: async () => ({
          enforcementEnabled: true,
          guestDemoEnforcementEnabled: true
        }),
        getRunAccess: async () => getRunAccessDeferred(),
        authorizeRun: mockAuthorizeRun,
        updateScore: vi.fn()
      }
    }));

    const accessAuth = await import("../src/game/shell/access-auth.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { clearActiveRunLocator, loadActiveRunLocator } = await import(
      "../src/game/active-run-locator.js"
    );

    // 1. No previous locator + denied admission clears BOTH shellState and storage.
    shellState.activeRunLocator = null;
    clearActiveRunLocator();
    const locator1 = {
      version: /** @type {const} */ (3),
      runId: "run_denied_clean_1234",
      pending: /** @type {const} */ (false),
      seed: "DENY-1",
      levelId: /** @type {const} */ ("bright-start"),
      labyrinthNumber: 1,
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1"
    };
    const p1 = accessAuth.authorizeRunLocator(locator1);
    await vi.waitFor(() => {
      expect(mockAuthorizeRun).toHaveBeenCalledTimes(1);
    });
    failLifetimeChunk = false;
    authDeferredResolve?.({ allowed: false, state: "blocked", freeRunsRemaining: 0 });
    expect(await p1).toBe(false);
    expect(shellState.activeRunLocator).toBeNull();
    expect(loadActiveRunLocator()).toBeNull();

    // 2. Auth change mid-await must not restore the prior Explorer's locator.
    const previousLocator = {
      version: /** @type {const} */ (3),
      runId: "run_prev_alice_1234",
      pending: /** @type {const} */ (false),
      seed: "PREV-ALICE",
      levelId: /** @type {const} */ ("bright-start"),
      labyrinthNumber: 1,
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1"
    };
    shellState.activeRunLocator = previousLocator;
    const locator2 = {
      ...locator1,
      runId: "run_mid_auth_switch_12"
    };
    const p2 = accessAuth.authorizeRunLocator(locator2);
    await vi.waitFor(() => {
      expect(mockAuthorizeRun).toHaveBeenCalledTimes(2);
    });
    currentUserId = "user_bob";
    shellState.activeRunLocator = null;
    clearActiveRunLocator();
    authDeferredResolve?.({ allowed: false, state: "blocked", freeRunsRemaining: 0 });
    expect(await p2).toBe(false);
    expect(shellState.activeRunLocator).toBeNull();
    expect(loadActiveRunLocator()).toBeNull();

    // 3. freeRunsRemaining === 1 shows feedback when Lifetime shell fails to load.
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    vi.doMock("../src/game/shell/lifetime-shell.js", () => {
      throw new Error("network down");
    });
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        auth: () => true,
        getAuthenticatedUserId: () => "user_last_free",
        hasAuthenticatedUser: () => true,
        isAuthenticated: async () => true,
        getRunAccessConfig: async () => ({
          enforcementEnabled: true,
          guestDemoEnforcementEnabled: true
        }),
        getRunAccess: async () => ({ state: "free", freeRunsRemaining: 1 }),
        authorizeRun: vi.fn(),
        updateScore: vi.fn()
      }
    }));
    const accessAuth2 = await import("../src/game/shell/access-auth.js");
    const { elements: el2 } = await import("../src/game/shell/elements.js");
    const { shellState: state2 } = await import("../src/game/shell/state.js");
    state2.activeRunLocator = null;
    const ok = await accessAuth2.authorizeRunLocator(locator1);
    expect(ok).toBe(false);
    expect(el2.eventRibbon.textContent).toContain("Lifetime Membership is unavailable.");
  });

  it("retries loading active-run-recovery after an import rejection (B-74) and surfaces limit reason warnings cleanly (B-75)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    let failImport = true;
    const mockController = {
      begin: vi.fn(() => ({ status: "active" })),
      record: vi.fn(() => ({ status: "unavailable", reason: "action-limit" })),
      load: vi.fn(() => ({ status: "none" })),
      clear: vi.fn(() => ({ status: "cleared" }))
    };
    vi.doMock("../src/game/active-run-recovery.js", () => {
      if (failImport) {
        return Promise.reject(new Error("chunk failed"));
      }
      return {
        createActiveRunRecoveryController: () => mockController
      };
    });
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false,
        updateScore: vi.fn()
      }
    }));

    const offline = await import("../src/game/shell/offline.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { elements } = await import("../src/game/shell/elements.js");

    expect(await offline.loadActiveRunRecoveryModule()).toBeNull();
    expect(shellState.activeRunRecoveryModulePromise).toBeNull();

    failImport = false;
    const loaded = await offline.loadActiveRunRecoveryModule();
    expect(loaded).not.toBeNull();
    expect(shellState.activeRunRecoveryController).toBe(mockController);

    offline.reportActiveRunRecoveryUnavailable(false, "Moved right.", "action-limit");
    expect(elements.eventRibbon.textContent).toContain("2,048 actions");
    await vi.waitFor(() => {
      expect(elements.liveRegion.textContent).toContain("2,048 actions");
    });

    offline.reportActiveRunRecoveryUnavailable(true, "", "size-limit");
    expect(elements.eventRibbon.textContent).toContain("256 KiB");
    await vi.waitFor(() => {
      expect(elements.liveRegion.textContent).toContain("256 KiB");
    });
  });

  it("displays quota warning inside #result-dialog when local storage rejects record/quest saves (B-18, B-19)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "echo-maze:run-records:v1" || key === "echo-maze:quest-progress:v1") {
        throw Object.assign(new Error("QuotaExceededError"), {
          name: "QuotaExceededError"
        });
      }
      return origSetItem(key, value);
    });
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => "user_quota",
        hasAuthenticatedUser: () => true,
        isAuthenticated: async () => true,
        submitEscapedRun: vi.fn(async () => {}),
        updateScore: vi.fn()
      }
    }));
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: async () => false,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: vi.fn()
    }));

    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { elements } = await import("../src/game/shell/elements.js");
    const runLoop = await import("../src/game/shell/run-loop.js");
    const { createRunFinishShell } = await import("../src/game/shell/run-finish-shell.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_quota_test");
    shellState.currentLabyrinthNumber = 1;
    shellState.activeRunLocator = {
      version: 3,
      runId: "run_quota_win_1234",
      pending: false,
      seed: "QUOTA-18",
      levelId: "bright-start",
      labyrinthNumber: 1,
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1",
      questId: "quest_quota_test"
    };
    shellState.run = {
      ...createRun("QUOTA-18", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: "won"
    };
    shellState.runFinished = true;

    const outcome = await runLoop.persistTerminalOutcome();
    expect(outcome.kind).toBe("quest");
    const finishShell = createRunFinishShell(/** @type {any} */ ({
      elements,
      playerController: { hasAuthenticatedUser: () => true },
      getRun: () => shellState.run,
      getRunRecords: () => shellState.runRecords,
      isRunFinished: () => shellState.runFinished,
      activeRegionTheme: () => null,
      setRunResultState: vi.fn(),
      setPlaySeedTarget: vi.fn(),
      showDemoAccountGate: async () => {},
      runResultCardStart: async () => {},
      startSharedRun: async () => true,
      loadDailyShell: async () => null,
      updateInterface: vi.fn(),
      formatTime: () => "00:10",
      announce: (/** @type {string} */ msg) => {
        elements.liveRegion.textContent = msg;
      },
      showEvent: (/** @type {string} */ msg) => {
        elements.eventRibbon.textContent = msg;
      },
      playMotion: vi.fn()
    }));

    await finishShell.finishRun(outcome);
    expect(elements.resultDialog.open).toBe(true);
    expect(elements.resultAccessNote.hidden).toBe(false);
    expect(elements.resultAccessNote.textContent).toMatch(/storage is full|could not save/i);
    expect(elements.eventRibbon.textContent).toMatch(/storage is full|could not save/i);
    await vi.waitFor(() => {
      expect(elements.liveRegion.textContent).toMatch(/storage is full|could not save/i);
    });
  });

  it("does not resume paused Run from #level-dialog when another modal dialog stays open and falls back to canvas focus (C1 follow-up)", async () => {
    vi.resetModules();
    const { canvas, elements } = setupP2Dom();
    const {
      getDefaultLearningDeckOption,
      getPublishedLearningDeckOption
    } = await import("../src/questions/learning-deck-catalog.js");
    const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
    const defaultDeck = getDefaultLearningDeckOption();

    let run = { ...createRun("LVL-OPEN-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }), status: "active" };
    const togglePause = vi.fn(() => {
      run = { ...run, status: run.status === "paused" ? "active" : "paused" };
    });

    const levelDialog = /** @type {HTMLDialogElement} */ (elements.levelDialog);
    const resultDialog = /** @type {HTMLDialogElement} */ (elements.resultDialog);
    const pauseBtn = /** @type {HTMLButtonElement} */ (elements.pause);
    const newRunBtn = /** @type {HTMLButtonElement} */ (elements.newRun);

    const picker = createLevelPickerShell(/** @type {any} */ ({
      elements,
      canvas,
      highestPublishedLevelNumber: 3,
      shellState: { completedQuestIdle: false },
      getRun: () => run,
      setRun: (/** @type {any} */ next) => {
        run = next;
      },
      getQuestProgress: () => ({
        questId: "quest_lvl_picker",
        levelId: "bright-start",
        labyrinthNumber: 1,
        learningDeckId: defaultDeck.deckId,
        learningDeckRevision: defaultDeck.revisionId
      }),
      getDefaultLearningDeckOption,
      getPublishedLearningDeckOption,
      learningDeckForNewQuest: () => defaultDeck,
      setQuestProgress: vi.fn(),
      setCurrentLevel: vi.fn(),
      setCurrentLabyrinthNumber: vi.fn(),
      setCompletedQuestIdle: vi.fn(),
      setMustChooseLevel: vi.fn(),
      updateInterface: vi.fn(),
      readRunAccessConfig: async () => {},
      ensureEngine: async () => true,
      authorizeRunLocator: async () => {
        resultDialog.showModal();
        return false;
      },
      canOpenStartChoice: async () => true,
      createFreshLocator: () => ({}),
      createRunAccessId: () => "run_lvl_access_12",
      withRunAccessId: (/** @type {any} */ l) => l,
      beginActiveRunRecovery: async () => {},
      startRun: async () => {},
      clearActiveRunLocatorRef: vi.fn(),
      clearActiveRunLocator: vi.fn(),
      applyDeferredCloudQuest: async () => {},
      clearDeferredCloudQuest: vi.fn(),
      loadQuestContinuityController: async () => null,
      isFirstLightHandoff: () => false,
      startFirstLightHandoff: vi.fn(),
      clearFirstLightHandoff: vi.fn(),
      isFirstLightActive: () => false,
      clearActiveFirstLight: vi.fn(),
      openFirstLightEntry: async () => {},
      loadLevelDialogDeckPicker: async () => null,
      announce: vi.fn(),
      showEvent: vi.fn(),
      openDialog: (/** @type {HTMLDialogElement} */ dlg) => dlg.showModal(),
      closeDialogs: vi.fn(),
      togglePause,
      now: () => 0
    }));

    pauseBtn.disabled = true;
    newRunBtn.disabled = true;

    await picker.openLevelPicker(false, null);
    expect(togglePause).toHaveBeenCalledTimes(1);
    expect(run.status).toBe("paused");

    const startButton = /** @type {HTMLElement} */ (elements.levelCards?.querySelector("button[data-level='bright-start']"));
    startButton.click();
    await vi.waitFor(() => {
      expect(resultDialog.open).toBe(true);
    });

    // Closing #level-dialog while #result-dialog is open must keep the Run paused.
    levelDialog.close();
    expect(togglePause).toHaveBeenCalledTimes(1);
    expect(run.status).toBe("paused");

    // Closing with no modal open and pause+newRun disabled focuses canvas cleanly.
    resultDialog.close();
    await picker.openLevelPicker(false, null);
    levelDialog.close();
    expect(document.activeElement).toBe(canvas);
  });

  it("lets Escape cancel an unanswered Challenge during Retry question and ignores late post-await fetch resolutions (C1 follow-up)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();

    let resolveFetch = /** @type {((value: any) => void) | undefined} */ (undefined);
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      },
      recordCurrentSkip: vi.fn(),
      recordLearningOutcome: vi.fn()
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve;
          })
      )
    );

    const { elements } = await import("../src/game/shell/elements.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const challenge = await import("../src/game/shell/challenge.js");
    const { updateInterface } = await import("../src/game/shell/hud.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_esc_retry");
    shellState.currentLabyrinthNumber = 1;
    const baseRun = createRun("CHAL-ESC-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 0,
        attempt: 1,
        question: null,
        hintRevealed: false,
        feedback: null
      }
    });

    challenge.initChallengeListeners();
    elements.challengeDialog.showModal();
    const loadingPromise = challenge.loadChallengeQuestion();
    // The question loop loads as a lazy chunk, so the fetch starts one hop later.
    await vi.waitFor(() => {
      expect(resolveFetch).toBeDefined();
    });

    // Explorer presses Escape while question is loading / missing.
    elements.challengeDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    expect(elements.challengeDialog.open).toBe(false);
    expect(elements.pause.textContent).toBe("Retry challenge");
    expect(document.activeElement).toBe(elements.pause);

    // Late fetch resolves with valid card after dialog closed: must be ignored!
    resolveFetch?.({
      ok: true,
      json: async () => ({
        question: {
          id: "late-card-1",
          prompt: "2 + 2?",
          choices: [
            { id: "a", label: "3" },
            { id: "b", label: "4" },
            { id: "c", label: "5" }
          ],
          answerId: "b",
          hint: "Count pairs.",
          explanation: "Two pairs make four.",
          difficultyBand: "foundation",
          difficultyRank: 1,
          topicId: "arithmetic",
          learningObjectiveId: "scout-equal-groups"
        },
        source: "bundled"
      })
    });
    await loadingPromise;
    updateInterface();
    expect(elements.challengeDialog.open).toBe(false);
    expect(shellState.run.challenge?.question).toBeNull();
    expect(shellState.questProgress.usedQuestionIds).toEqual([]);
  });

  it("ignores settled earlier Challenge fetches after Escape -> Retry challenge with the same key and guards activeDaily post-await (Round 1)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();

    const resolvers = /** @type {Array<(value: any) => void>} */ ([]);
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false
      },
      recordCurrentSkip: vi.fn(),
      recordLearningOutcome: vi.fn()
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise((resolve) => {
            resolvers.push(resolve);
          })
      )
    );

    const { elements } = await import("../src/game/shell/elements.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const challenge = await import("../src/game/shell/challenge.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_seq_guard");
    shellState.currentLabyrinthNumber = 1;
    const baseRun = createRun("CHAL-SEQ-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 0,
        attempt: 1,
        question: null,
        hintRevealed: false,
        feedback: null
      }
    });

    challenge.initChallengeListeners();
    elements.challengeDialog.showModal();
    const firstPromise = challenge.loadChallengeQuestion();

    // Press Escape, then immediately reopen Retry challenge before firstPromise resolves (same key!).
    elements.challengeDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    elements.challengeDialog.showModal();
    const secondPromise = challenge.loadChallengeQuestion();
    await vi.waitFor(() => {
      expect(resolvers.length).toBe(2);
    });

    // Stale first fetch arrives first with a wrong-card id -> must be dropped by monotonic questionRequestSeq.
    const makeCard = (/** @type {string} */ id, /** @type {string} */ prompt) => ({
      ok: true,
      json: async () => ({
        question: {
          id,
          prompt,
          choices: [
            { id: "a", label: "1" },
            { id: "b", label: "2" },
            { id: "c", label: "3" }
          ],
          answerId: "b",
          hint: "Hint",
          explanation: "Explanation",
          difficultyBand: "foundation",
          difficultyRank: 1,
          topicId: "arithmetic",
          learningObjectiveId: "scout-equal-groups"
        },
        source: "bundled"
      })
    });
    resolvers[0](makeCard("stale-first-card", "Old prompt?"));
    await firstPromise;
    expect(shellState.run.challenge?.question).toBeNull();

    resolvers[1](makeCard("fresh-second-card", "New prompt?"));
    await secondPromise;
    expect(shellState.questProgress.usedQuestionIds).toEqual(["fresh-second-card"]);

    // Verify activeDaily guards elements.challengeDialog.open post-await as well.
    let resolveDailyShell = /** @type {((value: any) => void) | undefined} */ (undefined);
    vi.doMock("../src/game/shell/daily.js", () => ({
      ensureDailyShell: () =>
        new Promise((resolve) => {
          resolveDailyShell = resolve;
        })
    }));
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    const dailyModuleElements = (await import("../src/game/shell/elements.js")).elements;
    const dailyShellState = (await import("../src/game/shell/state.js")).shellState;
    const dailyChallenge = await import("../src/game/shell/challenge.js");
    dailyShellState.currentLevel = getQuestLevel("bright-start");
    dailyShellState.questProgress = createQuestProgress("bright-start", 1, "quest_daily_guard");
    dailyShellState.activeDaily = /** @type {any} */ ({ date: "2026-07-26" });
    dailyShellState.run = /** @type {any} */ ({
      ...baseRun,
      status: "challenge",
      challenge: {
        kind: "warden",
        wardenId: 0,
        attempt: 1,
        question: null,
        hintRevealed: false,
        feedback: null
      }
    });
    dailyChallenge.initChallengeListeners();
    dailyModuleElements.challengeDialog.showModal();
    const dailyReq = dailyChallenge.loadChallengeQuestion();
    dailyModuleElements.challengeDialog.dispatchEvent(new Event("cancel", { cancelable: true }));
    const nextQuestionSpy = vi.fn();
    resolveDailyShell?.({ nextQuestion: nextQuestionSpy });
    await dailyReq;
    expect(nextQuestionSpy).not.toHaveBeenCalled();
    expect(dailyModuleElements.challengeDialog.open).toBe(false);
  });

  it("surfaces localStorage warnings when installCloudQuestProgress has startRecoveredRun === false, scopes resultStandingFor by questId, and survives throwing localStorage across boot modules (Round 1)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();

    // 1. active-run-locator, demo-access, daily-labyrinth, region-ceremony survive throwing globalStorage getter.
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw Object.assign(new Error("Access denied"), { name: "SecurityError" });
      }
    });
    try {
      const locatorMod = await import("../src/game/active-run-locator.js");
      const demoMod = await import("../src/game/demo-access.js");
      const dailyMod = await import("../src/game/daily-labyrinth.js");
      const ceremonyMod = await import("../src/game/region-ceremony.js");

      expect(locatorMod.loadActiveRunLocator()).toBeNull();
      expect(() =>
        locatorMod.saveActiveRunLocator({
          version: 3,
          runId: "run_boot_safe_1234",
          pending: false,
          seed: "SAFE-BOOT",
          levelId: "bright-start",
          labyrinthNumber: 1,
          atlasRegionId: "foundation",
          rulesetRevision: "classic-v1"
        })
      ).not.toThrow();
      expect(() => locatorMod.clearActiveRunLocator()).not.toThrow();
      expect(demoMod.hasCompletedGuestDemo()).toBe(false);
      expect(demoMod.requiresDemoAccount(false)).toBe(false);
      expect(() => demoMod.markGuestDemoComplete()).not.toThrow();
      expect(() => demoMod.markGuestDemoPendingAuthentication()).not.toThrow();
      expect(() => demoMod.clearPendingGuestDemo()).not.toThrow();
      expect(dailyMod.loadDailyRecord("2026-07-26")).toBeNull();
      expect(ceremonyMod.claimRegionCeremony("quest_safe_1234", "foundation")).toBe("full");
    } finally {
      if (descriptor) {
        Object.defineProperty(globalThis, "localStorage", descriptor);
      } else {
        Reflect.deleteProperty(globalThis, "localStorage");
      }
    }

    // 2. installCloudQuestProgress warns even when startRecoveredRun === false.
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    const { elements: el2 } = await import("../src/game/shell/elements.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { createQuestSyncShell } = await import("../src/game/shell/quest-sync-shell.js");
    const { warnStorageSaveFailed } = await import("../src/game/shell/hud.js");

    const origSetItem = localStorage.setItem.bind(localStorage);
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (key === "echo-maze:quest-progress:v1") {
        throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      }
      return origSetItem(key, value);
    });

    let activeProgress = createQuestProgress("bright-start", 1, "quest_cloud_warn");
    const deferredProgress = createQuestProgress("trail-scout", 2, "quest_cloud_warn");
    let deferredQuest = /** @type {{ progress: typeof activeProgress, source: "cloud" } | null} */ ({
      progress: deferredProgress,
      source: "cloud"
    });
    const syncShell = createQuestSyncShell(/** @type {any} */ ({
      elements: el2,
      getRun: () => createRun("SYNC-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      isRunFinished: () => false,
      getQuestProgress: () => activeProgress,
      setQuestProgress: (/** @type {any} */ p) => {
        activeProgress = p;
      },
      setCurrentLevel: vi.fn(),
      setCurrentLabyrinthNumber: vi.fn(),
      setMustChooseLevel: vi.fn(),
      clearActiveRunLocatorRef: vi.fn(),
      clearActiveRunLocator: vi.fn(),
      setCompletedQuestIdle: vi.fn(),
      getDeferredCloudQuest: () => deferredQuest,
      setDeferredCloudQuest: (/** @type {any} */ next) => {
        deferredQuest = next;
      },
      isFirstLightActiveOrPending: () => false,
      isDailyActiveOrRequested: () => false,
      isTerminalPresentationPending: () => false,
      isSyncSessionCurrent: () => true,
      hasActiveRun: () => false,
      togglePause: vi.fn(),
      updateInterface: vi.fn(),
      announce: (/** @type {string} */ msg) => {
        el2.liveRegion.textContent = msg;
      },
      showEvent: (/** @type {string} */ msg) => {
        el2.eventRibbon.textContent = msg;
      },
      warnStorageSaveFailed,
      startFreshRun: vi.fn(async () => true),
      saveNextBoundaryLocator: vi.fn(),
      loadQuestContinuityController: async () => null
    }));

    syncShell.applyDeferredCloudQuest();
    expect(el2.eventRibbon.textContent).toMatch(/storage is full/i);

    // 3. resultStandingFor scopes by questId and uses accurate unranked label when unmatched.
    const { createRunFinishShell } = await import("../src/game/shell/run-finish-shell.js");
    const otherQuestRecord = {
      elapsedMs: 1000,
      moves: 5,
      seed: "SHARED-QUEST-SEED",
      outcome: "escaped",
      echoesCollected: 1,
      questId: "quest_other_abc",
      questLevelId: "bright-start",
      labyrinthNumber: 1,
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1"
    };
    const currentProgress = createQuestProgress("bright-start", 1, "quest_active_xyz");
    const run = {
      ...createRun("SHARED-QUEST-SEED", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won"),
      elapsedMs: 1000,
      moves: 5
    };
    const finishShell = createRunFinishShell(/** @type {any} */ ({
      elements: el2,
      playerController: { hasAuthenticatedUser: () => true },
      getRun: () => run,
      getRunRecords: () => [otherQuestRecord],
      isRunFinished: () => true,
      activeRegionTheme: () => null,
      setRunResultState: vi.fn(),
      setPlaySeedTarget: vi.fn(),
      showDemoAccountGate: async () => {},
      runResultCardStart: async () => {},
      startSharedRun: async () => true,
      loadDailyShell: async () => null,
      updateInterface: vi.fn(),
      formatTime: () => "00:01",
      announce: vi.fn(),
      showEvent: vi.fn(),
      playMotion: vi.fn()
    }));
    await finishShell.finishRun({
      kind: "quest",
      run,
      won: true,
      finishedProgress: currentProgress,
      progress: currentProgress,
      levelId: "bright-start",
      levelName: getQuestLevel("bright-start").name,
      labyrinthNumber: 1,
      echoesCollected: 1,
      regionTheme: null,
      oneFreeRunRemaining: false
    });
    expect(el2.resultRank.textContent).not.toBe("Personal #1");
    expect(el2.resultRank.textContent).toBe("Not in saved records");
  });

  it("tags guest escaped runs with GUEST_REPLAY_OWNER_ID in submitEscapedRun payload (4733483131)", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    const submitEscapedRun = vi.fn(async () => {});
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false,
        submitEscapedRun,
        updateScore: vi.fn()
      }
    }));
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: async () => false,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: vi.fn()
    }));

    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { GUEST_REPLAY_OWNER_ID } = await import("../src/game/storage.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const runLoop = await import("../src/game/shell/run-loop.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
    shellState.currentLabyrinthNumber = 1;
    shellState.activeRunLocator = {
      version: 3,
      runId: "run_guest_escape_1234",
      pending: false,
      seed: "GUEST-18",
      levelId: "bright-start",
      labyrinthNumber: 1,
      atlasRegionId: "foundation",
      rulesetRevision: "classic-v1",
      questId: "quest_guest_test"
    };
    shellState.run = {
      ...createRun("GUEST-18", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: "won"
    };
    shellState.pendingRunActionLogV2 = {
      version: 2,
      actions: [{ type: "move", direction: "right", elapsedMs: 120 }]
    };
    shellState.runFinished = true;

    const outcome = await runLoop.persistTerminalOutcome();
    expect(outcome.kind).toBe("quest");
    expect(submitEscapedRun).toHaveBeenCalledTimes(1);
    expect(submitEscapedRun).toHaveBeenCalledWith(
      expect.objectContaining({
        runId: "run_guest_escape_1234",
        replayOwnerId: GUEST_REPLAY_OWNER_ID
      }),
      "bright-start",
      1
    );
  });

  it("persistTerminalOutcome does not wait for the next-Run engine preload", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    const saveNextBoundaryLocator = vi.fn(() => new Promise(() => {}));
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false,
        submitEscapedRun: vi.fn(async () => {}),
        updateScore: vi.fn()
      }
    }));
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: async () => false,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator
    }));

    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const runLoop = await import("../src/game/shell/run-loop.js");

    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
    shellState.currentLabyrinthNumber = 1;
    shellState.run = {
      ...createRun("GUEST-18", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: "won"
    };
    shellState.runFinished = true;

    const outcome = await Promise.race([
      runLoop.persistTerminalOutcome(),
      new Promise((resolve) => setTimeout(() => resolve({ kind: "blocked" }), 200))
    ]);
    expect(outcome).toMatchObject({ kind: "quest" });
    expect(saveNextBoundaryLocator).toHaveBeenCalledTimes(1);
  });

  it("persistTerminalOutcome loads the retry chunk when the first outcome import fails", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    vi.doMock("../src/game/shell/terminal-outcome.js", () => {
      throw new Error("chunk failed");
    });
    const retryLoaded = vi.fn();
    vi.doMock("../src/game/shell/terminal-outcome.js?retry=1", async () => {
      retryLoaded();
      return vi.importActual("../src/game/shell/terminal-outcome.js");
    });
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false,
        submitEscapedRun: vi.fn(async () => {}),
        updateScore: vi.fn()
      }
    }));
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: async () => false,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: async () => {}
    }));

    try {
      const { createQuestProgress } = await import("../src/game/quest-progress.js");
      const { getQuestLevel } = await import("../src/questions/quest-levels.js");
      const { shellState } = await import("../src/game/shell/state.js");
      const runLoop = await import("../src/game/shell/run-loop.js");

      shellState.currentLevel = getQuestLevel("bright-start");
      shellState.questProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
      shellState.currentLabyrinthNumber = 1;
      shellState.run = {
        ...createRun("GUEST-RETRY", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
        status: "won"
      };
      shellState.runFinished = true;

      const outcome = await runLoop.persistTerminalOutcome();
      expect(retryLoaded).toHaveBeenCalledTimes(1);
      expect(outcome).toMatchObject({ kind: "quest", labyrinthNumber: 1 });
    } finally {
      vi.doUnmock("../src/game/shell/terminal-outcome.js");
      vi.doUnmock("../src/game/shell/terminal-outcome.js?retry=1");
    }
  });

  it("persistOutcome writes a failed Run Record and Quest Progress save again on a retry", async () => {
    vi.resetModules();
    setupP2Dom();
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { createTerminalRunReplay } = await import("../src/game/run-replay-contract.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { persistOutcome } = await import("../src/game/shell/terminal-outcome.js");
    const currentProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
    const baseRun = createRun("GUEST-RETRY", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    const run = {
      ...baseRun,
      status: /** @type {const} */ ("won"),
      moves: 1,
      elapsedMs: 100,
      echoes: baseRun.echoes.map((echo) => ({ ...echo, collected: true }))
    };
    const replay = createTerminalRunReplay([{ type: "move", direction: "right", elapsedMs: 100 }], run);
    expect(replay).not.toBeNull();
    shellState.run = run;
    shellState.questProgress = currentProgress;
    shellState.runRecords = [];
    shellState.pendingRunReplay = replay;
    const finished = {
      activeFirstLight: false,
      activeDaily: null,
      currentLabyrinthNumber: 1,
      currentLevel: getQuestLevel("bright-start"),
      questProgress: currentProgress,
      activeRunLocator: null,
      replayOwnerId: null
    };
    const shell = {
      shellState,
      bestEscape: () => null,
      loadClassExpeditionPlay: () => null,
      applyPendingDeferredCloudQuest: async () => false,
      saveNextBoundaryLocator: async () => {},
      loadQuestContinuityController: async () => null,
      formatStorageSaveWarning: () => "storage warning",
      markGuestDemoPendingAuthentication: () => {},
      markGuestDemoComplete: () => {},
      clearPendingGuestDemo: () => {},
      activeRegionTheme: () => "foundation",
      runLoopDeps: { syncDemoAccountAction: () => {} },
      playerController: { hasAuthenticatedUser: () => true, submitEscapedRun: vi.fn() }
    };

    let failWrites = true;
    // An earlier test can leave a spy on localStorage.setItem, so the real write goes through Storage.prototype.
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (failWrites) throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      return Storage.prototype.setItem.call(localStorage, key, value);
    });

    try {
      const first = await persistOutcome(run, finished, /** @type {any} */ (shell));
      expect(shellState.pendingRunReplay).toEqual(replay);
      failWrites = false;
      const callsAfterFirst = setItem.mock.calls.length;
      // The real retry reads the Quest Progress again from the shell.
      const retried = await persistOutcome(
        run,
        { ...finished, questProgress: shellState.questProgress },
        /** @type {any} */ (shell)
      );

      expect(first).toHaveProperty("storageWarning");
      const retryKeys = setItem.mock.calls.slice(callsAfterFirst).map(([key]) => key);
      expect(retryKeys).toEqual([
        "echo-maze:run-records:v1",
        "echo-maze:best-run:v1",
        "echo-maze:quest-progress:v1"
      ]);
      expect(shellState.runRecords).toHaveLength(1);
      expect(shellState.runRecords[0].replay).toEqual(replay);
      expect(shellState.pendingRunReplay).toBeNull();
      expect(shellState.questProgress.labyrinthNumber).toBe(2);
      expect(retried).not.toHaveProperty("storageWarning");
    } finally {
      setItem.mockRestore();
    }
  });

  it("persistOutcome keeps pendingRunReplay on a failed lost-Run save and writes replay on retry without advancing Quest", async () => {
    vi.resetModules();
    setupP2Dom();
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { createTerminalRunReplay } = await import("../src/game/run-replay-contract.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { persistOutcome } = await import("../src/game/shell/terminal-outcome.js");
    const currentProgress = createQuestProgress("bright-start", 1, "quest_guest_lost");
    const baseRun = createRun("GUEST-LOST-RETRY", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    const run = {
      ...baseRun,
      status: /** @type {const} */ ("lost"),
      moves: 1,
      elapsedMs: 100,
      explorer: { ...baseRun.explorer, vitality: 0 }
    };
    const replay = createTerminalRunReplay([{ type: "move", direction: "right", elapsedMs: 100 }], run);
    expect(replay).not.toBeNull();
    shellState.run = run;
    shellState.questProgress = currentProgress;
    shellState.runRecords = [];
    shellState.pendingRunReplay = replay;
    const finished = {
      activeFirstLight: false,
      activeDaily: null,
      currentLabyrinthNumber: 1,
      currentLevel: getQuestLevel("bright-start"),
      questProgress: currentProgress,
      activeRunLocator: null,
      replayOwnerId: null
    };
    const shell = {
      shellState,
      bestEscape: () => null,
      clearActiveRunLocator: () => {},
      loadClassExpeditionPlay: () => null,
      applyPendingDeferredCloudQuest: async () => false,
      saveNextBoundaryLocator: async () => {},
      loadQuestContinuityController: async () => null,
      formatStorageSaveWarning: () => "storage warning",
      markGuestDemoPendingAuthentication: () => {},
      markGuestDemoComplete: () => {},
      clearPendingGuestDemo: () => {},
      activeRegionTheme: () => "foundation",
      runLoopDeps: { syncDemoAccountAction: () => {} },
      playerController: { hasAuthenticatedUser: () => true, submitEscapedRun: vi.fn() }
    };

    let failWrites = true;
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (failWrites) throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      return Storage.prototype.setItem.call(localStorage, key, value);
    });

    try {
      const first = await persistOutcome(run, finished, /** @type {any} */ (shell));
      expect(first).toHaveProperty("storageWarning");
      expect(shellState.pendingRunReplay).toEqual(replay);

      failWrites = false;
      const callsAfterFirst = setItem.mock.calls.length;
      const retried = await persistOutcome(
        run,
        { ...finished, questProgress: shellState.questProgress },
        /** @type {any} */ (shell)
      );

      const retryKeys = setItem.mock.calls.slice(callsAfterFirst).map(([key]) => key);
      expect(retryKeys).toEqual(["echo-maze:run-records:v1"]);
      expect(shellState.runRecords).toHaveLength(1);
      expect(shellState.runRecords[0].outcome).toBe("defeated");
      expect(shellState.runRecords[0].replay).toEqual(replay);
      expect(shellState.pendingRunReplay).toBeNull();
      expect(shellState.questProgress.labyrinthNumber).toBe(1);
      expect(retried).not.toHaveProperty("storageWarning");
    } finally {
      setItem.mockRestore();
    }
  });

  it("persistOutcome does not overwrite applied deferred cloud Quest on retry after a failed Quest write and later throw", async () => {
    vi.resetModules();
    setupP2Dom();
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { persistOutcome } = await import("../src/game/shell/terminal-outcome.js");
    const currentProgress = createQuestProgress("bright-start", 1, "quest_local_before_cloud");
    const cloudProgress = createQuestProgress("trail-scout", 3, "quest_cloud_applied");
    const run = {
      ...createRun("CLOUD-RETRY", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    shellState.run = run;
    shellState.questProgress = currentProgress;
    shellState.runRecords = [];
    const finished = {
      activeFirstLight: false,
      activeDaily: null,
      currentLabyrinthNumber: 1,
      currentLevel: getQuestLevel("bright-start"),
      questProgress: currentProgress,
      activeRunLocator: null,
      replayOwnerId: null
    };
    let throwOnBoundary = true;
    const shell = {
      shellState,
      bestEscape: () => null,
      loadClassExpeditionPlay: () => null,
      applyPendingDeferredCloudQuest: async () => {
        shellState.questProgress = cloudProgress;
        return true;
      },
      saveNextBoundaryLocator: () => {
        if (throwOnBoundary) {
          throw new Error("boundary locator failed");
        }
        return Promise.resolve();
      },
      loadQuestContinuityController: async () => null,
      formatStorageSaveWarning: () => "storage warning",
      markGuestDemoPendingAuthentication: () => {},
      markGuestDemoComplete: () => {},
      clearPendingGuestDemo: () => {},
      activeRegionTheme: () => "foundation",
      runLoopDeps: { syncDemoAccountAction: () => {} },
      playerController: { hasAuthenticatedUser: () => true, submitEscapedRun: vi.fn() }
    };

    let failQuestWrite = true;
    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (failQuestWrite && key === "echo-maze:quest-progress:v1") {
        throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      }
      return Storage.prototype.setItem.call(localStorage, key, value);
    });

    try {
      await expect(persistOutcome(run, finished, /** @type {any} */ (shell))).rejects.toThrow(
        "boundary locator failed"
      );
      expect(shellState.questProgress).toBe(cloudProgress);

      failQuestWrite = false;
      throwOnBoundary = false;
      const callsAfterFirst = setItem.mock.calls.length;
      const retried = await persistOutcome(
        run,
        { ...finished, questProgress: shellState.questProgress },
        /** @type {any} */ (shell)
      );

      expect(setItem.mock.calls.slice(callsAfterFirst)).toEqual([]);
      expect(shellState.questProgress).toBe(cloudProgress);
      expect(shellState.questProgress.levelId).toBe("trail-scout");
      expect(shellState.questProgress.labyrinthNumber).toBe(3);
      expect(retried).toMatchObject({ kind: "quest", progress: cloudProgress });
    } finally {
      setItem.mockRestore();
    }
  });

  it("persistOutcome shares idempotency state between primary and ?retry=1 module instances", async () => {
    vi.resetModules();
    setupP2Dom();
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const primary = await import("../src/game/shell/terminal-outcome.js");
    const retryMod = await import(
      // @ts-expect-error Vite treats the query as a distinct retry chunk.
      "../src/game/shell/terminal-outcome.js?retry=1"
    );
    expect(retryMod.persistOutcome).not.toBe(primary.persistOutcome);

    const currentProgress = createQuestProgress("bright-start", 1, "quest_retry_chunk");
    const run = {
      ...createRun("RETRY-CHUNK", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    shellState.run = run;
    shellState.questProgress = currentProgress;
    shellState.runRecords = [];
    const finished = {
      activeFirstLight: false,
      activeDaily: null,
      currentLabyrinthNumber: 1,
      currentLevel: getQuestLevel("bright-start"),
      questProgress: currentProgress,
      activeRunLocator: null,
      replayOwnerId: null
    };
    const shell = {
      shellState,
      bestEscape: () => null,
      loadClassExpeditionPlay: () => null,
      applyPendingDeferredCloudQuest: async () => false,
      saveNextBoundaryLocator: async () => {},
      loadQuestContinuityController: async () => null,
      formatStorageSaveWarning: () => "storage warning",
      markGuestDemoPendingAuthentication: () => {},
      markGuestDemoComplete: () => {},
      clearPendingGuestDemo: () => {},
      activeRegionTheme: () => "foundation",
      runLoopDeps: { syncDemoAccountAction: () => {} },
      playerController: { hasAuthenticatedUser: () => true, submitEscapedRun: vi.fn() }
    };

    const setItem = vi.spyOn(localStorage, "setItem").mockImplementation((key, value) =>
      Storage.prototype.setItem.call(localStorage, key, value)
    );

    try {
      await primary.persistOutcome(run, finished, /** @type {any} */ (shell));
      const callsAfterFirst = setItem.mock.calls.length;
      const retried = await retryMod.persistOutcome(
        run,
        { ...finished, questProgress: shellState.questProgress },
        /** @type {any} */ (shell)
      );

      expect(setItem.mock.calls.slice(callsAfterFirst)).toEqual([]);
      expect(shellState.runRecords).toHaveLength(1);
      expect(shellState.questProgress.labyrinthNumber).toBe(2);
      expect(retried).toMatchObject({ kind: "quest", progress: { labyrinthNumber: 2 } });
    } finally {
      setItem.mockRestore();
    }
  });

  it("persistOutcome writes the Run Record and the Quest Progress once for one Run", async () => {
    vi.resetModules();
    setupP2Dom();
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { persistOutcome } = await import("../src/game/shell/terminal-outcome.js");
    const currentProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
    const run = {
      ...createRun("GUEST-ONCE", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
      status: /** @type {const} */ ("won")
    };
    shellState.run = run;
    shellState.questProgress = currentProgress;
    shellState.runRecords = [];
    const finished = {
      activeFirstLight: false,
      activeDaily: null,
      currentLabyrinthNumber: 1,
      currentLevel: getQuestLevel("bright-start"),
      questProgress: currentProgress,
      activeRunLocator: null,
      replayOwnerId: null
    };
    const shell = {
      shellState,
      bestEscape: () => null,
      loadClassExpeditionPlay: () => null,
      applyPendingDeferredCloudQuest: async () => false,
      saveNextBoundaryLocator: async () => {},
      loadQuestContinuityController: async () => null,
      formatStorageSaveWarning: () => "storage warning",
      markGuestDemoPendingAuthentication: () => {},
      markGuestDemoComplete: () => {},
      clearPendingGuestDemo: () => {},
      activeRegionTheme: () => "foundation",
      runLoopDeps: { syncDemoAccountAction: () => {} },
      playerController: { hasAuthenticatedUser: () => true, submitEscapedRun: vi.fn() }
    };

    await persistOutcome(run, finished, /** @type {any} */ (shell));
    // The real retry reads the Quest Progress again from the shell.
    const retried = await persistOutcome(
      run,
      { ...finished, questProgress: shellState.questProgress },
      /** @type {any} */ (shell)
    );

    expect(shellState.runRecords).toHaveLength(1);
    expect(shellState.questProgress.labyrinthNumber).toBe(2);
    expect(retried).toMatchObject({ kind: "quest", progress: { labyrinthNumber: 2 } });
    expect(retried).not.toHaveProperty("storageWarning");
  });

  it("finishRun reports an unavailable Run summary when both outcome imports fail", async () => {
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();
    for (const specifier of ["../src/game/shell/terminal-outcome.js", "../src/game/shell/terminal-outcome.js?retry=1"]) {
      vi.doMock(specifier, () => {
        throw new Error("chunk failed");
      });
    }
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: { getAuthenticatedUserId: () => null, updateScore: vi.fn() }
    }));

    try {
      const { createQuestProgress } = await import("../src/game/quest-progress.js");
      const { getQuestLevel } = await import("../src/questions/quest-levels.js");
      const { shellState } = await import("../src/game/shell/state.js");
      const runLoop = await import("../src/game/shell/run-loop.js");
      shellState.currentLevel = getQuestLevel("bright-start");
      shellState.questProgress = createQuestProgress("bright-start", 1, "quest_guest_test");
      shellState.currentLabyrinthNumber = 1;
      shellState.run = {
        ...createRun("GUEST-FAIL", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 }),
        status: "won"
      };

      const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
      await expect(runLoop.finishRun()).resolves.toBeUndefined();
      expect(errorSpy).toHaveBeenCalledWith(expect.any(Error));
      expect(document.getElementById("event-ribbon")?.textContent).toBe("Run summary is unavailable. Try again.");
      expect(shellState.terminalPresentationPending).toBe(false);
      expect(shellState.terminalOutcomePromise).toBeNull();
    } finally {
      vi.doUnmock("../src/game/shell/terminal-outcome.js");
      vi.doUnmock("../src/game/shell/terminal-outcome.js?retry=1");
    }
  });

  it("still submits full actionLogV2 to /api/scores when Campfire Resume hits QuotaExceededError and surfaces refusal notices (V1 PR 3)", async () => {
    const { readFileSync } = await import("node:fs");
    const golden = JSON.parse(
      readFileSync(
        "tests/fixtures/golden-run-logs/echo-hush-v1-1.json",
        "utf8"
      )
    );
    vi.resetModules();
    vi.doUnmock("../src/game/active-run-recovery.js");
    setupP2Dom();

    const origSetItem = localStorage.setItem.bind(localStorage);
    let failRecoveryWrites = false;
    vi.spyOn(localStorage, "setItem").mockImplementation((key, value) => {
      if (failRecoveryWrites && key === "echo-maze:active-run-recovery:v1") {
        throw Object.assign(new Error("QuotaExceededError"), {
          name: "QuotaExceededError"
        });
      }
      return origSetItem(key, value);
    });

    const submitEscapedRun = vi.fn(async () => ({
      submitted: false,
      code: "client-outdated",
      message: "Reload this page to update the game client and submit your score."
    }));
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: {
        getAuthenticatedUserId: () => "user_quota_v2",
        hasAuthenticatedUser: () => true,
        isAuthenticated: async () => true,
        submitEscapedRun,
        updateScore: vi.fn()
      }
    }));
    vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
      applyPendingDeferredCloudQuest: async () => false,
      loadQuestContinuityController: async () => null,
      replayPendingQuestSyncEvent: async () => {},
      saveNextBoundaryLocator: vi.fn()
    }));

    const { createActiveRunRecoveryController } = await import("../src/game/active-run-recovery.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { normalizeKnownRunRuleset } = await import("../src/game/run-ruleset.js");
    const { getLabyrinthConfig, getQuestLevel } = await import("../src/questions/quest-levels.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { elements } = await import("../src/game/shell/elements.js");
    const runLoop = await import("../src/game/shell/run-loop.js");
    const { createRunFinishShell } = await import("../src/game/shell/run-finish-shell.js");

    const ruleset = normalizeKnownRunRuleset({
      atlasRegionId: golden.atlasRegionId,
      revision: golden.revision
    });
    if (!ruleset) {
      throw new Error("Expected golden ruleset");
    }
    const config = {
      ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
      ruleset
    };
    shellState.currentLevel = getQuestLevel(golden.levelId);
    shellState.questProgress = createQuestProgress(golden.levelId, golden.labyrinthNumber, "quest_quota_v2");
    shellState.currentLabyrinthNumber = golden.labyrinthNumber;
    shellState.activeRunLocator = {
      version: 3,
      runId: "run_quota_submit_1234",
      pending: false,
      seed: golden.seed,
      levelId: golden.levelId,
      labyrinthNumber: golden.labyrinthNumber,
      atlasRegionId: golden.atlasRegionId,
      rulesetRevision: golden.revision,
      questId: "quest_quota_v2"
    };
    const initialRun = createRun(golden.seed, config);
    shellState.run = initialRun;
    shellState.activeRunRecoveryController = createActiveRunRecoveryController({ storage: localStorage });
    shellState.activeRunRecoveryController.begin(shellState.activeRunLocator);

    failRecoveryWrites = true;
    for (const action of golden.log.actions) {
      if (action.type === "answer-question") {
        const question = {
          id: action.questionRevisionId,
          reviewedRevisionId: action.questionRevisionId,
          prompt: "Choose",
          choices: [
            { id: action.optionId, text: "A" },
            { id: "b", text: "B" }
          ],
          answerId: action.optionId,
          explanation: "Because.",
          topicId: "arithmetic",
          learningObjectiveId: "obj",
          difficultyBand: "foundation"
        };
        runLoop.transition({
          type: "provide-question",
          question: /** @type {any} */ (question)
        });
      }
      runLoop.transition(
        action.type === "answer-question"
          ? {
              type: "answer-question",
              answerId: action.optionId,
              elapsedMs: action.elapsedMs
            }
          : action
      );
    }

    expect(shellState.run.status).toBe("won");
    const outcome = await runLoop.persistTerminalOutcome();
    expect(outcome.kind).toBe("quest");
    expect(submitEscapedRun).toHaveBeenCalledTimes(1);
    const submittedArg = /** @type {any} */ (submitEscapedRun.mock.calls[0])[0];
    expect(submittedArg.actionLog.version).toBe(2);
    expect(submittedArg.actionLog.actions.length).toBeGreaterThanOrEqual(golden.log.actions.length);

    const finishShell = createRunFinishShell(/** @type {any} */ ({
      elements,
      playerController: { hasAuthenticatedUser: () => true },
      getRun: () => shellState.run,
      getRunRecords: () => shellState.runRecords,
      isRunFinished: () => shellState.runFinished,
      activeRegionTheme: () => null,
      setRunResultState: vi.fn(),
      setPlaySeedTarget: vi.fn(),
      showDemoAccountGate: async () => {},
      runResultCardStart: async () => {},
      startSharedRun: async () => true,
      loadDailyShell: async () => null,
      updateInterface: vi.fn(),
      formatTime: () => "00:10",
      announce: (/** @type {string} */ msg) => {
        elements.liveRegion.textContent = msg;
      },
      showEvent: (/** @type {string} */ msg) => {
        elements.eventRibbon.textContent = msg;
      },
      playMotion: vi.fn()
    }));
    await finishShell.finishRun(outcome);
    await vi.waitFor(() => {
      expect(elements.resultAccessNote.hidden).toBe(false);
      expect(elements.resultAccessNote.textContent).toContain(
        "Reload this page to update the game client and submit your score."
      );
    });
    expect(elements.eventRibbon.textContent).toContain(
      "Reload this page to update the game client and submit your score."
    );
  });
});
