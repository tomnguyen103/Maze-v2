// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";

const baseBody = () => {
  document.body.innerHTML = `
    <div id="canvas-frame"><canvas id="maze-canvas" tabindex="0"></canvas></div>
    <div id="trail-compass">
      <button id="compass-describe" type="button">Describe</button>
      <button id="compass-listen" type="button">Listen</button>
    </div>
    <button data-move="right" type="button">Right</button>
    <button id="pulse-action" type="button">Pulse</button>
    <button id="bell-action" type="button">Bell</button>
    <button id="pause-run" type="button">Pause</button>
    <button id="trail-compass-discover" type="button">Settings</button>
    <button id="settings-button" type="button">Settings</button>
    <span id="time-value">00:00</span>
  `;
};

afterEach(() => {
  document.body.innerHTML = "";
  vi.resetModules();
  vi.doUnmock("../src/game/shell/elements.js");
  vi.doUnmock("../src/game/shell/run-loop.js");
  vi.doUnmock("../src/game/shell/offline.js");
  vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
  vi.doUnmock("../src/game/shell/hud.js");
  vi.doUnmock("../src/game/shell/audio.js");
  vi.doUnmock("../src/game/shell/player.js");
  vi.doUnmock("../src/game/shell/challenge.js");
  vi.restoreAllMocks();
});

async function setupInputModule() {
  vi.resetModules();
  baseBody();
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
  canvas.setPointerCapture = vi.fn();
  const elements = {
    canvasFrame: document.getElementById("canvas-frame"),
    pulse: document.getElementById("pulse-action"),
    bell: document.getElementById("bell-action"),
    pause: document.getElementById("pause-run"),
    trailCompassDiscover: document.getElementById("trail-compass-discover"),
    settingsButton: document.getElementById("settings-button"),
    time: document.getElementById("time-value")
  };
  const move = vi.fn();
  const usePulse = vi.fn();
  const ringBell = vi.fn();
  const togglePause = vi.fn();

  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.stubGlobal("matchMedia", () => ({ addEventListener() {}, removeEventListener() {} }));

  vi.doMock("../src/game/shell/elements.js", () => ({
    canvas,
    elements,
    renderer: { render: vi.fn(), loadFonts: async () => {} }
  }));
  vi.doMock("../src/game/shell/run-loop.js", () => ({
    move,
    usePulse,
    ringBell,
    scheduleTick: vi.fn(),
    togglePause
  }));
  vi.doMock("../src/game/shell/offline.js", () => ({
    loadOfflineContinuityBridge: async () => ({ online: () => {} })
  }));
  vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
    loadQuestContinuityController: async () => null,
    replayPendingQuestSyncEvent: async () => {}
  }));

  const { initInput } = await import("../src/game/shell/input.js");
  const { shellState } = await import("../src/game/shell/state.js");
  shellState.run = /** @type {any} */ ({ status: "active" });
  initInput();
  return { canvas, elements, move, usePulse, ringBell, togglePause, shellState };
}

describe("P1a input guards (B-01, B-26, B-102)", () => {
  it("permits Arrow movement when focus is on #compass-describe or Play buttons while keeping Space on buttons (B-01)", async () => {
    const { canvas, move, usePulse } = await setupInputModule();
    const describe = /** @type {HTMLButtonElement} */ (document.getElementById("compass-describe"));
    describe.focus();

    describe.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }));
    expect(move).toHaveBeenCalledWith("right");

    describe.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    expect(usePulse).not.toHaveBeenCalled();

    const pulseBtn = /** @type {HTMLButtonElement} */ (document.getElementById("pulse-action"));
    pulseBtn.focus();
    pulseBtn.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true, cancelable: true }));
    expect(move).toHaveBeenCalledWith("left");

    const moveRightBtn = /** @type {HTMLButtonElement} */ (document.querySelector('[data-move="right"]'));
    moveRightBtn.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(document.activeElement).toBe(canvas);
  });

  it("ignores modifier-key shortcuts like Ctrl+P and Alt+ArrowLeft (B-26)", async () => {
    const { canvas, move, togglePause, usePulse } = await setupInputModule();
    canvas.focus();

    const ctrlP = new KeyboardEvent("keydown", { key: "p", ctrlKey: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(ctrlP);
    const metaArrow = new KeyboardEvent("keydown", { key: "ArrowRight", metaKey: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(metaArrow);
    const altArrow = new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true });
    canvas.dispatchEvent(altArrow);

    expect(ctrlP.defaultPrevented).toBe(false);
    expect(metaArrow.defaultPrevented).toBe(false);
    expect(altArrow.defaultPrevented).toBe(false);
    expect(togglePause).not.toHaveBeenCalled();
    expect(move).not.toHaveBeenCalled();
    expect(usePulse).not.toHaveBeenCalled();
  });

  it("tracks a single primary pointerId and clears it on pointercancel (B-102)", async () => {
    const { canvas, move } = await setupInputModule();

    // Secondary or non-primary pointers are ignored.
    canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 2, isPrimary: false, button: 0, clientX: 100, clientY: 100 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 2, isPrimary: false, button: 0, clientX: 200, clientY: 100 }));
    expect(move).not.toHaveBeenCalled();

    // Secondary touch while primary pointer 1 is held cannot hijack or cancel swipe 1, and pointercancel resets cleanly.
    canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, isPrimary: true, button: 0, clientX: 100, clientY: 100 }));
    canvas.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 3, isPrimary: false, button: 0, clientX: 10, clientY: 10 }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 3, isPrimary: false, button: 0, clientX: 150, clientY: 10 }));
    expect(move).not.toHaveBeenCalled();

    canvas.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, isPrimary: true }));
    canvas.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, isPrimary: true, clientX: 220, clientY: 100 }));
    expect(move).not.toHaveBeenCalled();
  });
});

describe("P1a timer & announcements (B-90, B-101, B-103, B-105)", () => {
  it("updates time only when visible second changes, stops rAF while paused, and preserves full active deltaMs (B-90, B-103)", async () => {
    vi.resetModules();
    baseBody();
    const { createRun } = await import("../src/game/engine-gen1/game-session.js");
    const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
    const timeEl = /** @type {HTMLElement} */ (document.getElementById("time-value"));
    let textWrites = 0;
    let currentTime = "00:00";
    Object.defineProperty(timeEl, "textContent", {
      configurable: true,
      get: () => currentTime,
      set: (v) => {
        textWrites += 1;
        currentTime = String(v);
      }
    });
    const elements = {
      canvasFrame: document.getElementById("canvas-frame"),
      pulse: document.getElementById("pulse-action"),
      bell: document.getElementById("bell-action"),
      pause: document.getElementById("pause-run"),
      time: timeEl,
      atlasButton: document.createElement("button"),
      dailyButton: document.createElement("button"),
      journalButton: document.createElement("button"),
      newRun: document.createElement("button"),
      recordsButton: document.createElement("button"),
      settingsButton: document.createElement("button")
    };
    const frames = /** @type {FrameRequestCallback[]} */ ([]);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      frames.push(cb);
      return frames.length;
    });
    vi.doMock("../src/game/shell/elements.js", () => ({ canvas, elements }));
    vi.doMock("../src/game/shell/hud.js", () => ({
      addStory: vi.fn(),
      announce: vi.fn(),
      closeDialogs: vi.fn(),
      lazyShellView: () => () => {},
      loadShellWithFeedback: (/** @type {string} */ _label, /** @type {() => Promise<any>} */ loader) => loader(),
      openDialog: vi.fn(),
      returnToQuest: vi.fn(),
      setSimpleResultCard: vi.fn(),
      showEvent: vi.fn(),
      updateInterface: vi.fn()
    }));
    vi.doMock("../src/game/shell/audio.js", () => ({
      activeRegionTheme: () => null,
      loadRegionTheme: async () => {},
      playEventSound: vi.fn()
    }));

    const { bindRunLoopDeps, tick } = await import("../src/game/shell/run-loop.js");
    const { shellState } = await import("../src/game/shell/state.js");
    bindRunLoopDeps({ now: () => 1000 });
    shellState.run = createRun("TIMER-1", { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
    shellState.lastTick = 0;

    // 500ms: still second 0 -> no redundant textContent write once initialized.
    tick(500);
    expect(currentTime).toBe("00:00");
    const writesAtZero = textWrites;
    tick(900);
    expect(textWrites).toBe(writesAtZero);

    // 3600ms jump (throttled tab > 1000ms): preserves full elapsed time without Math.min(1000) truncation (B-103).
    tick(4500);
    expect(shellState.run.elapsedMs).toBe(4500);
    expect(currentTime).toBe("00:04");

    // Paused Run schedules no idle rAF loop (B-90).
    frames.length = 0;
    shellState.run = { ...shellState.run, status: "paused" };
    tick(5000);
    expect(frames).toHaveLength(0);
  });

  it("clears Echo Lens and joins same-task announcements in startRun (B-101, B-105)", async () => {
    vi.resetModules();
    baseBody();
    const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
    canvas.focus = vi.fn();
    const elements = {
      canvasFrame: document.getElementById("canvas-frame"),
      resultDialog: document.createElement("dialog"),
      recordsDialog: document.createElement("dialog"),
      challengeDialog: document.createElement("dialog"),
      dailyDialog: document.createElement("dialog"),
      time: document.getElementById("time-value")
    };
    const announce = vi.fn();
    const clearPostAnswerEchoLens = vi.fn();

    vi.doMock("../src/game/shell/elements.js", () => ({ canvas, elements }));
    vi.doMock("../src/game/shell/hud.js", () => ({
      addStory: vi.fn(),
      announce,
      closeDialogs: vi.fn(),
      lazyShellView: () => () => {},
      loadShellWithFeedback: (/** @type {string} */ _label, /** @type {() => Promise<any>} */ loader) => loader(),
      openDialog: vi.fn(),
      returnToQuest: vi.fn(),
      setSimpleResultCard: vi.fn(),
      showEvent: vi.fn(),
      updateInterface: vi.fn()
    }));
    vi.doMock("../src/game/shell/audio.js", () => ({
      activeRegionTheme: () => null,
      loadRegionTheme: async () => {},
      playEventSound: vi.fn()
    }));
    vi.doMock("../src/game/shell/player.js", () => ({
      playerController: {
        getAuthenticatedUserId: () => null,
        hasAuthenticatedUser: () => false,
        isAuthenticated: async () => false,
        submitEscapedRun: async () => {}
      }
    }));

    const { bindRunLoopDeps, startRun } = await import("../src/game/shell/run-loop.js");
    const { shellState } = await import("../src/game/shell/state.js");
    shellState.questProgress = /** @type {any} */ ({
      version: 1,
      questId: "quest_12345678",
      levelId: "bright-start",
      labyrinthNumber: 1,
      completedLabyrinths: 0,
      usedMapFingerprints: [],
      usedQuestionIds: [],
      nextQuestionOrdinal: 0,
      complete: false
    });
    shellState.lifetimeReturnConfirmed = true;
    shellState.activeRunRecoveryUnavailableReported = true;

    bindRunLoopDeps({
      now: () => 100,
      hideSkipWarning: vi.fn(),
      clearPostAnswerEchoLens
    });

    await startRun({
      version: 2,
      runId: "run_1234567890ab",
      pending: false,
      seed: "START-1",
      levelId: "bright-start",
      labyrinthNumber: 1,
      questId: "quest_12345678"
    });

    expect(clearPostAnswerEchoLens).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledTimes(1);
    const spoken = String(announce.mock.calls[0][0]);
    expect(spoken).toContain("Labyrinth 1");
    expect(spoken).toContain("Lifetime access unlocked.");
    expect(spoken).toContain("Campfire Resume is unavailable");
  });
});
