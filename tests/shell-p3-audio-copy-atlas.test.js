// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { createFirstLightRun } from "../src/game/first-light.js";
import { createRun } from "../src/game/engine-gen1/game-session.js";
import { createRun as createGen2Run } from "../src/game/engine-gen2/entry.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";

function setupP3Dom() {
  document.body.innerHTML = `
    <div id="canvas-frame"><canvas id="maze-canvas" tabindex="0"></canvas></div>
    <button id="pause-run" type="button">Pause</button>
    <button id="new-run" type="button">New Quest</button>
    <button id="atlas-button" type="button">Atlas</button>
    <button id="workshop-button" type="button">Workshop</button>
    <button id="daily-button" type="button">Daily</button>
    <button id="journal-button" type="button">Journal</button>
    <button id="records-button" type="button">Records</button>
    <button id="settings-button" type="button">Settings</button>
    <button id="theme-button" type="button">Theme</button>
    <button id="sound-toggle" type="button" aria-pressed="false">Sound off</button>
    <button id="pulse-action" type="button">Pulse</button>
    <button id="bell-action" type="button">Bell</button>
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
    <dialog id="result-dialog"><button id="result-atlas-btn" type="button">Atlas</button></dialog>
    <dialog id="records-dialog">
      <button id="records-close" type="button">Close</button>
      <ol id="run-records"></ol>
    </dialog>
    <dialog id="journal-dialog"></dialog>
    <dialog id="practice-dialog"></dialog>
    <dialog id="atlas-dialog">
      <h2 id="atlas-title" tabindex="-1">Echo Atlas</h2>
      <button id="atlas-close" type="button">Close</button>
      <p id="atlas-progress"></p>
      <div id="atlas-regions"></div>
    </dialog>
  `;
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
  /** @param {string} id */
  const el = (id) => /** @type {any} */ (document.getElementById(id));
  const explicit = {
    atlasButton: /** @type {HTMLButtonElement} */ (el("atlas-button")),
    bell: /** @type {HTMLButtonElement} */ (el("bell-action")),
    best: /** @type {HTMLElement} */ (el("best-run")),
    canvasFrame: /** @type {HTMLElement} */ (el("canvas-frame")),
    dailyButton: /** @type {HTMLButtonElement} */ (el("daily-button")),
    echoBridgeLegend: /** @type {HTMLLIElement} */ (el("echo-bridge-legend")),
    echoCount: /** @type {HTMLElement} */ (el("echo-count")),
    echoMeter: /** @type {HTMLElement} */ (el("echo-meter")),
    eventRibbon: /** @type {HTMLElement} */ (el("event-ribbon")),
    fieldNote: /** @type {HTMLElement} */ (el("field-note")),
    journalButton: /** @type {HTMLButtonElement} */ (el("journal-button")),
    journalDialog: /** @type {HTMLDialogElement} */ (el("journal-dialog")),
    levelTag: /** @type {HTMLElement} */ (el("level-tag")),
    liveRegion: /** @type {HTMLElement} */ (el("live-region")),
    moves: /** @type {HTMLElement} */ (el("moves-value")),
    newRun: /** @type {HTMLButtonElement} */ (el("new-run")),
    pause: /** @type {HTMLButtonElement} */ (el("pause-run")),
    practiceDialog: /** @type {HTMLDialogElement} */ (el("practice-dialog")),
    pulse: /** @type {HTMLButtonElement} */ (el("pulse-action")),
    recordsButton: /** @type {HTMLButtonElement} */ (el("records-button")),
    recordsClose: /** @type {HTMLButtonElement} */ (el("records-close")),
    recordsDialog: /** @type {HTMLDialogElement} */ (el("records-dialog")),
    resultDialog: /** @type {HTMLDialogElement} */ (el("result-dialog")),
    runRecords: /** @type {HTMLOListElement} */ (el("run-records")),
    runState: /** @type {HTMLElement} */ (el("run-state")),
    score: /** @type {HTMLElement} */ (el("score-value")),
    settingsButton: /** @type {HTMLButtonElement} */ (el("settings-button")),
    signalBellLegend: /** @type {HTMLLIElement} */ (el("signal-bell-legend")),
    sound: /** @type {HTMLButtonElement} */ (el("sound-toggle")),
    storyLog: /** @type {HTMLOListElement} */ (el("story-log")),
    themeButton: /** @type {HTMLButtonElement} */ (el("theme-button")),
    tideDoorLegend: /** @type {HTMLLIElement} */ (el("tide-door-legend")),
    time: /** @type {HTMLElement} */ (el("time-value")),
    vitalityMeter: /** @type {HTMLElement} */ (el("vitality-meter")),
    wardenGuild: /** @type {HTMLElement} */ (el("warden-guild")),
    wardenReadout: /** @type {HTMLElement} */ (el("warden-readout")),
    wardenState: /** @type {HTMLElement} */ (el("warden-state")),
    windwayLegend: /** @type {HTMLLIElement} */ (el("windway-legend")),
    workshopButton: /** @type {HTMLButtonElement} */ (el("workshop-button"))
  };
  const elements = /** @type {typeof explicit} */ (
    new Proxy(explicit, {
      get(target, prop) {
        if (prop in target) return /** @type {any} */ (target)[prop];
        const created = document.createElement("div");
        /** @type {any} */ (target)[prop] = created;
        return created;
      }
    })
  );
  vi.doMock("../src/game/shell/elements.js", () => ({
    canvas,
    elements,
    renderer: { render: vi.fn(), loadFonts: async () => {} }
  }));
  return { canvas, elements };
}

afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  vi.resetModules();
  vi.doUnmock("../src/game/shell/elements.js");
  vi.doUnmock("../src/game/shell/audio.js");
  vi.doUnmock("../src/game/shell/player.js");
  vi.doUnmock("../src/game/audio.js");
  vi.doUnmock("../src/learning/lantern-trail-view.js");
  vi.doUnmock("../src/game/quest-atlas-view.js");
  vi.doUnmock("../src/game/quest-atlas.js");
});

describe("P3 Shell fixes: audio, copy parity, Atlas workshop focus, Records focus", () => {
  it("gates playEventSound inside eventChanged and strips First Light rewards on fieldNote and ribbon (B-61/A-34, B-63)", async () => {
    vi.resetModules();
    const { elements } = setupP3Dom();
    const playEventSound = vi.fn();
    vi.doMock("../src/game/shell/player.js", () => ({
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        getVerifiedProofState: () => "local"
      },
      recordLearningOutcome: vi.fn()
    }));
    vi.doMock("../src/game/shell/audio.js", () => ({
      activeRegionTheme: () => null,
      loadAudio: async () => ({}),
      loadRegionTheme: async () => null,
      playEventSound,
      readSoundPreference: () => false,
      writeSoundPreference: vi.fn(),
      setAmbientAudio: vi.fn()
    }));

    const { bindRunLoopDeps, transition } = await import("../src/game/shell/run-loop.js");
    const { updateInterface } = await import("../src/game/shell/hud.js");
    const { shellState } = await import("../src/game/shell/state.js");

    bindRunLoopDeps({
      authorizeRunLocator: async () => true,
      clearPostAnswerEchoLens: vi.fn(),
      hideSkipWarning: vi.fn(),
      loadRunFinishShell: async () => null,
      syncChallengeDialog: vi.fn(),
      syncDemoAccountAction: vi.fn(),
      now: () => 1000
    });

    shellState.activeFirstLight = true;
    const baseRun = createFirstLightRun();
    baseRun.status = "active";
    baseRun.event = {
      type: "warden-defeated",
      message: "Warden outsmarted! You earned +120 points."
    };
    shellState.run = baseRun;
    updateInterface();

    expect(elements.fieldNote.textContent).toBe("Warden outsmarted!");

    // Triggering a no-op transition ("ring-bell" when no signal bell exists) stays silent.
    transition({ type: "ring-bell" });
    expect(playEventSound).not.toHaveBeenCalled();

    // Collecting an Echo in First Light strips Quest reward text across all HUD outputs.
    const nextCol = baseRun.explorer.col + 1;
    const labyrinth = baseRun.labyrinth.map((row) => [...row]);
    labyrinth[baseRun.explorer.row][nextCol] = 1;
    shellState.run = {
      ...baseRun,
      labyrinth,
      wardens: [],
      echoes: [
        {
          ...baseRun.echoes[0],
          row: baseRun.explorer.row,
          col: nextCol,
          collected: false
        }
      ],
      event: {
        type: "warden-defeated",
        message: "Warden outsmarted! You earned +120 points."
      }
    };
    transition({ type: "move", direction: "right" });
    const expectedMessage = "Final Echo recovered. The Gate is open.";
    expect(elements.fieldNote.textContent).toBe(expectedMessage);
    expect(elements.eventRibbon.textContent).toBe(expectedMessage);
    expect(elements.storyLog.textContent).toContain(expectedMessage);
    expect(elements.storyLog.textContent).not.toContain("You earned");
    await vi.waitFor(() => {
      expect(elements.liveRegion.textContent).toBe(expectedMessage);
    });
    expect(playEventSound).toHaveBeenCalledTimes(1);
    expect(playEventSound).toHaveBeenCalledWith("echo-collected");
  });

  it("persists sound preference across boots, serializes #sound-toggle double clicks, and announces unavailable audio (B-65, B-66, B-68)", async () => {
    vi.resetModules();
    localStorage.setItem("echo-maze:sound-enabled:v1", "true");
    const { elements } = setupP3Dom();
    const enable = vi.fn(async () => true);
    const toggle = vi.fn(async () => false);
    const loadAudio = vi.fn(async () => ({
      available: true,
      enabled: true,
      enable,
      toggle
    }));
    vi.doMock("../src/game/shell/audio.js", async (importOriginal) => {
      const actual = /** @type {any} */ (await importOriginal());
      return {
        ...actual,
        loadAudio
      };
    });

    const { initFirstLightAndRecordsListeners } = await import(
      "../src/game/shell/first-light-records.js"
    );
    initFirstLightAndRecordsListeners();

    // Boot restores visual pressed state without eagerly constructing AudioContext.
    expect(elements.sound.textContent).toBe("Sound on");
    expect(elements.sound.getAttribute("aria-pressed")).toBe("true");
    expect(loadAudio).not.toHaveBeenCalled();

    // First user gesture outside #sound-toggle unlocks saved audio.
    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await vi.waitFor(() => {
      expect(loadAudio).toHaveBeenCalledTimes(1);
      expect(enable).toHaveBeenCalledTimes(1);
    });

    // Double-click while enable(true) is in flight only toggles once via enable(true).
    vi.resetModules();
    localStorage.clear();
    const secondSetup = setupP3Dom();
    /** @type {(value: boolean) => void} */
    let releaseEnable = () => {};
    let enableCalls = 0;
    /** @type {boolean[]} */
    const enableConfirmations = [];
    vi.doMock("../src/game/shell/audio.js", async (importOriginal) => {
      const actual = /** @type {any} */ (await importOriginal());
      return {
        ...actual,
        loadAudio: async () => ({
          available: true,
          enabled: false,
          enable: (/** @type {boolean} */ playConfirmation = false) => {
            enableCalls += 1;
            enableConfirmations.push(playConfirmation);
            return new Promise((resolve) => {
              releaseEnable = resolve;
            });
          },
          disable: async () => false,
          toggle: async () => {
            throw new Error("Expected enable(true) instead of toggle() when wantEnable is true");
          }
        })
      };
    });
    const { initFirstLightAndRecordsListeners: initSecond } = await import(
      "../src/game/shell/first-light-records.js"
    );
    initSecond();

    secondSetup.elements.sound.click();
    secondSetup.elements.sound.click();
    await Promise.resolve();
    releaseEnable(true);
    await vi.waitFor(() => {
      expect(secondSetup.elements.sound.textContent).toBe("Sound on");
    });
    expect(enableCalls).toBe(1);
    expect(enableConfirmations).toEqual([true]);
    expect(localStorage.getItem("echo-maze:sound-enabled:v1")).toBe("true");

    // Unavailable Web Audio announces clearly and keeps Sound off.
    vi.resetModules();
    localStorage.clear();
    const unavailableSetup = setupP3Dom();
    vi.doMock("../src/game/shell/audio.js", async (importOriginal) => {
      const actual = /** @type {any} */ (await importOriginal());
      return {
        ...actual,
        loadAudio: async () => ({
          available: false,
          enabled: false,
          enable: async () => false,
          toggle: async () => false
        })
      };
    });
    const { initFirstLightAndRecordsListeners: initThird } = await import(
      "../src/game/shell/first-light-records.js"
    );
    initThird();

    unavailableSetup.elements.sound.click();
    await vi.waitFor(() => {
      expect(unavailableSetup.elements.liveRegion.textContent).toContain("unavailable");
    });
    expect(unavailableSetup.elements.sound.textContent).toBe("Sound off");
    expect(unavailableSetup.elements.sound.getAttribute("aria-pressed")).toBe("false");
  });

  it("preserves original Atlas opener when returning from Workshop (B-71)", async () => {
    vi.resetModules();
    const { elements } = setupP3Dom();
    /** @type {HTMLElement[]} */
    const atlasTriggers = [];
    /** @type {(sel: any, target: HTMLElement) => void} */
    let onWorkshop = () => {};

    vi.doMock("../src/game/quest-atlas-view.js", () => ({
      createQuestAtlasView: (/** @type {any} */ opts) => {
        onWorkshop = opts.onWorkshop;
        return {
          show: (/** @type {any} */ _atlas, /** @type {HTMLElement} */ trigger) => {
            atlasTriggers.push(trigger);
          }
        };
      }
    }));
    vi.doMock("../src/game/quest-atlas.js", () => ({
      projectAtlas: async () => ({})
    }));
    /** @type {(dest: "play" | "journal" | "atlas", target: HTMLElement | null) => void} */
    let onNavigate = () => {};
    let workshopShown = false;
    vi.doMock("../src/learning/lantern-trail-view.js", () => ({
      createLanternTrailView: (/** @type {any} */ opts) => {
        onNavigate = opts.onNavigate;
        return {
          show: () => {
            workshopShown = true;
          }
        };
      }
    }));

    const { showQuestAtlas } = await import("../src/game/shell/quest-atlas-opener.js");
    const { openWorkshop } = await import("../src/game/shell/workshop-opener.js");

    const internalLandmarkWorkshopButton = document.createElement("button");
    document.body.append(internalLandmarkWorkshopButton);

    const atlasDeps = /** @type {any} */ ({
      getRun: () => ({ status: "paused" }),
      getRunRecords: () => [],
      getQuestProgress: () => ({ questId: "q1", levelId: "trail-scout" }),
      togglePause: vi.fn(),
      announce: vi.fn(),
      openRunReplay: vi.fn(),
      openWorkshop: (/** @type {any} */ sel) => openWorkshop({
        getRun: () => ({ status: "paused" }),
        togglePause: vi.fn(),
        announce: vi.fn(),
        journalDialog: elements.journalDialog,
        practiceDialog: elements.practiceDialog,
        workshopButton: elements.workshopButton,
        setReopenJournal: vi.fn(),
        openLanternJournal: async () => {},
        showQuestAtlas: (/** @type {HTMLElement} */ t, /** @type {any} */ o) =>
          showQuestAtlas(atlasDeps, t, o),
        recordLearningOutcome: vi.fn()
      }, sel)
    });

    await showQuestAtlas(atlasDeps, elements.atlasButton);
    onWorkshop(
      { difficultyBand: "foundation", levelId: "trail-scout" },
      internalLandmarkWorkshopButton
    );
    await vi.waitFor(() => expect(workshopShown).toBe(true));
    onNavigate("atlas", null);
    await vi.waitFor(() => expect(atlasTriggers).toHaveLength(2));

    expect(atlasTriggers[0]).toBe(elements.atlasButton);
    expect(atlasTriggers[1]).toBe(elements.atlasButton);
  });

  it("falls back to non-disabled controls or canvas when closing #records-dialog from a closed dialog opener (C1 watch item #1)", async () => {
    vi.resetModules();
    const { canvas, elements } = setupP3Dom();
    const { createRecordsShell } = await import("../src/game/shell/records-shell.js");
    const { shellState } = await import("../src/game/shell/state.js");

    shellState.run = createRun("REC-C1", {
      size: 7,
      echoCount: 1,
      wardenCount: 1,
      vitality: 3,
      pulses: 1
    });

    const recordsShell = createRecordsShell(/** @type {any} */ ({
      elements,
      canvas,
      shellState,
      playerController: { getAuthenticatedUserId: () => null },
      announce: vi.fn(),
      formatTime: () => "00:00",
      formatRunRulesetLabel: () => "Classic",
      lazyShellView: () => async () => ({
        renderRunRecords: () => true,
        copyRecordShareLink: async () => {}
      }),
      loadShellWithFeedback: async (/** @type {any} */ _el, /** @type {any} */ loader) => loader(),
      loadLevelPickerShell: async () => null,
      openRunReplay: async () => {},
      togglePause: vi.fn()
    }));

    const resultBtn = /** @type {HTMLButtonElement} */ (
      document.getElementById("result-atlas-btn")
    );
    // Simulate opener living inside closed #result-dialog while #pause-run and #new-run are disabled.
    elements.resultDialog.open = false;
    elements.pause.disabled = true;
    elements.newRun.disabled = true;
    resultBtn.focus();

    await recordsShell.openRecords();
    elements.recordsDialog.close();

    expect(document.activeElement).toBe(canvas);
  });

  it("plays repeated blocked audio cues even when moves and event.type stay unchanged, and aborts pending unlock on mute", async () => {
    vi.resetModules();
    setupP3Dom();
    const playEventSound = vi.fn();
    vi.doMock("../src/game/shell/player.js", () => ({
      playerController: {
        updateScore: vi.fn(),
        getAuthenticatedUserId: () => null,
        getVerifiedProofState: () => "local"
      },
      recordLearningOutcome: vi.fn()
    }));
    vi.doMock("../src/game/shell/audio.js", () => ({
      activeRegionTheme: () => null,
      loadAudio: async () => ({}),
      loadRegionTheme: async () => null,
      playEventSound,
      readSoundPreference: () => false,
      writeSoundPreference: vi.fn(),
      setAmbientAudio: vi.fn()
    }));

    const { bindRunLoopDeps, transition } = await import("../src/game/shell/run-loop.js");
    const { shellState } = await import("../src/game/shell/state.js");
    bindRunLoopDeps({
      authorizeRunLocator: async () => true,
      clearPostAnswerEchoLens: vi.fn(),
      hideSkipWarning: vi.fn(),
      loadRunFinishShell: async () => null,
      syncChallengeDialog: vi.fn(),
      syncDemoAccountAction: vi.fn(),
      now: () => 1000
    });

    const run = createFirstLightRun();
    run.status = "active";
    shellState.activeFirstLight = true;
    shellState.run = run;
    // Find a blocked direction relative to Explorer position (1 = passage, 0 = wall).
    /** @type {Array<{ key: "up" | "down" | "left" | "right", dr: number, dc: number }>} */
    const directions = [
      { key: "up", dr: -1, dc: 0 },
      { key: "down", dr: 1, dc: 0 },
      { key: "left", dr: 0, dc: -1 },
      { key: "right", dr: 0, dc: 1 }
    ];
    const blockedDir = directions.find(({ dr, dc }) => {
      const r = run.explorer.row + dr;
      const c = run.explorer.col + dc;
      return run.labyrinth[r]?.[c] !== 1;
    });
    if (!blockedDir) throw new Error("Expected at least one adjacent wall");

    transition({ type: "move", direction: blockedDir.key });
    transition({ type: "move", direction: blockedDir.key });
    expect(playEventSound).toHaveBeenCalledTimes(2);
    expect(playEventSound).toHaveBeenNthCalledWith(1, "blocked");
    expect(playEventSound).toHaveBeenNthCalledWith(2, "blocked");

    // Pending unlockSavedAudio aborts cleanly if user mutes before loadAudio() settles.
    vi.resetModules();
    localStorage.setItem("echo-maze:sound-enabled:v1", "true");
    const muteSetup = setupP3Dom();
    const enable = vi.fn(async () => true);
    const disable = vi.fn(async () => false);
    /** @type {(value: any) => void} */
    let releaseLoad = () => {};
    vi.doMock("../src/game/shell/audio.js", async (importOriginal) => {
      const actual = /** @type {any} */ (await importOriginal());
      return {
        ...actual,
        loadAudio: () =>
          new Promise((resolve) => {
            releaseLoad = resolve;
          })
      };
    });
    const { initFirstLightAndRecordsListeners } = await import(
      "../src/game/shell/first-light-records.js"
    );
    initFirstLightAndRecordsListeners();

    document.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    muteSetup.elements.sound.click();
    releaseLoad({ available: true, enabled: false, enable, disable, toggle: async () => false });
    await vi.waitFor(() => {
      expect(muteSetup.elements.sound.textContent).toBe("Sound off");
    });

    expect(enable).not.toHaveBeenCalled();
    expect(localStorage.getItem("echo-maze:sound-enabled:v1")).toBe("false");
  });

  it("A-21 shows Ring Bell for a gen2 Bell in sight and keeps adjacency for gen1", async () => {
    vi.resetModules();
    const { canvas, elements } = setupP3Dom();
    vi.doMock("../src/game/shell/player.js", () => ({
      currentLearningDeckOption: () => ({ deckId: "mixed", revision: "1", label: "Mixed Trail" }),
      playerController: { updateScore: vi.fn(), getAuthenticatedUserId: () => null, getVerifiedProofState: () => "local" },
      recordLearningOutcome: vi.fn()
    }));
    vi.doMock("../src/game/shell/audio.js", () => ({
      activeRegionTheme: () => null,
      setAmbientAudio: vi.fn()
    }));
    const { updateInterface } = await import("../src/game/shell/hud.js");
    const { shellState } = await import("../src/game/shell/state.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const { getQuestLevel } = await import("../src/questions/quest-levels.js");
    shellState.activeFirstLight = false;
    shellState.currentLevel = getQuestLevel("bright-start");
    shellState.questProgress = createQuestProgress("bright-start", 1, "quest_hud_test");
    shellState.currentLabyrinthNumber = 1;

    const gen2 = createGen2Run("HUD-BELL", offlineReplayConfigFor("trail-scout", 18, "warden-bells-v2"));
    const { row, col } = gen2.explorer;
    const bell = { id: 0, row, col: col + 2, spent: false };
    shellState.run = /** @type {any} */ ({ ...gen2, status: "active", signalBells: [bell], inSight: [`${row},${col + 2}`] });
    updateInterface();
    expect(elements.bell.hidden).toBe(false);
    expect(canvas.getAttribute("aria-label")).toContain("Bell is in sight");

    const gen1 = createRun("HUD-BELL", { size: 9, echoCount: 1, wardenCount: 0, vitality: 3, pulses: 1 });
    shellState.run = {
      ...gen1,
      status: "active",
      signalBells: [{ id: 0, row: gen1.explorer.row, col: gen1.explorer.col + 2, spent: false }]
    };
    updateInterface();
    expect(elements.bell.hidden).toBe(true);
    expect(canvas.getAttribute("aria-label")).toContain("appears only while adjacent");
  });
});
