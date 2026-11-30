// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetRunAccessConfig,
  rememberRunAccessConfig
} from "../src/game/access-config-cache.js";

// With Offer on, each new-Run path loads the engine of the successor revision
// before `createRun` builds a Run. The setup mock of the engine handle returns
// generation 1 for every revision, so only a call spy proves the load.

const SEED = "SUCCESSOR-LOAD-1";
const GEN1 = "echo-hush-v1";
const GEN2 = "echo-hush-v2";
const offer = (/** @type {1 | 2} */ gen) => ({
  rulesetGeneration: gen,
  dailyVersion: 1,
  dailyDate: "2026-12-01"
});

afterEach(() => {
  forgetRunAccessConfig();
  document.body.innerHTML = "";
  vi.resetModules();
  vi.unstubAllGlobals();
  for (const path of ["elements", "hud", "audio", "player", "offline", "quest-sync-bridge"]) {
    vi.doUnmock(`../src/game/shell/${path}.js`);
  }
  vi.restoreAllMocks();
});

/** @param {1 | 2} gen */
async function harness(gen) {
  vi.resetModules();
  document.body.innerHTML = `<div id="frame"><canvas id="maze-canvas" tabindex="0"></canvas></div>`;
  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
  canvas.focus = vi.fn();
  vi.stubGlobal("requestAnimationFrame", () => 1);
  /** @type {Record<string, unknown>} */
  const own = {
    engineNotice: document.createElement("div"),
    engineRetryButton: document.createElement("button")
  };
  const elements = new Proxy(own, {
    get: (target, prop) =>
      typeof prop === "string" && prop in target ? target[prop] : document.createElement("dialog")
  });
  vi.doMock("../src/game/shell/elements.js", () => ({ canvas, elements }));
  vi.doMock("../src/game/shell/hud.js", () => ({
    addStory: vi.fn(),
    announce: vi.fn(),
    closeDialogs: vi.fn(),
    formatStorageSaveWarning: () => "",
    lazyShellView: () => () => {},
    renderQuestSyncStatus: vi.fn(),
    showEvent: vi.fn(),
    updateInterface: vi.fn(),
    warnStorageSaveFailed: vi.fn()
  }));
  vi.doMock("../src/game/shell/audio.js", () => ({
    activeRegionTheme: () => null,
    loadRegionTheme: async () => {},
    playEventSound: vi.fn()
  }));
  vi.doMock("../src/game/shell/player.js", () => ({
    playerController: {},
    readRunAccessConfig: async () => {}
  }));
  vi.doMock("../src/game/shell/offline.js", () => ({
    beginActiveRunRecovery: async () => {},
    loadClassExpeditionPlay: async () => null,
    loadRecoveredRun: async () => null,
    openCampfireResume: async () => {},
    reportActiveRunRecoveryUnavailable: vi.fn()
  }));
  vi.doMock("../src/game/shell/quest-sync-bridge.js", () => ({
    applyPendingDeferredCloudQuest: async () => {},
    loadQuestContinuityController: async () => null,
    saveNextBoundaryLocator: async () => {}
  }));
  rememberRunAccessConfig(offer(gen));
  const engineHandle = await import("../src/game/engine-handle.js");
  const runLoop = await import("../src/game/shell/run-loop.js");
  const { shellState } = await import("../src/game/shell/state.js");
  const { createQuestProgress } = await import("../src/game/quest-progress.js");
  shellState.questProgress = createQuestProgress("bright-start", 1);
  shellState.run = engineHandle.createRun(SEED, { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1 });
  const authorizeRunLocator = vi.fn(/** @type {(locator: any) => Promise<boolean>} */ (async () => false));
  runLoop.bindRunLoopDeps({ authorizeRunLocator, now: () => 0 });
  const loadSpy = vi.mocked(engineHandle.loadEngineForRevision);
  const createSpy = vi.mocked(engineHandle.createRun);
  loadSpy.mockClear();
  createSpy.mockClear();
  const loaded = () => loadSpy.mock.calls.map(([revision]) => revision);
  /** True when the first engine load precedes the first `createRun`. */
  const loadedBeforeCreateRun = () => {
    const load = loadSpy.mock.invocationCallOrder[0];
    const create = createSpy.mock.invocationCallOrder[0];
    return load !== undefined && (create === undefined || load < create);
  };
  return { runLoop, shellState, authorizeRunLocator, loaded, loadedBeforeCreateRun };
}

/** @param {string} revision */
const storedLocator = (revision) => ({
  version: /** @type {const} */ (3),
  runId: "run_1234567890ab",
  pending: false,
  seed: SEED,
  levelId: "bright-start",
  labyrinthNumber: 1,
  atlasRegionId: "foundation",
  rulesetRevision: revision
});

describe("successor engine load before createRun", () => {
  it("startRun loads the successor revision", async () => {
    const h = await harness(2);
    await h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678" });
    expect(h.loaded()[0]).toBe(GEN2);
    expect(h.loadedBeforeCreateRun()).toBe(true);
  });

  it("startRun loads classic-v2 for a version 2 Daily", async () => {
    const h = await harness(2);
    await h.runLoop.startRun(
      { version: 3, runId: "run_1234567890ab", pending: false, seed: "DAILY-1", levelId: "bright-start", labyrinthNumber: 1 },
      /** @type {any} */ ({ date: "2026-12-01", version: 2 })
    );
    expect(h.loaded()[0]).toBe("classic-v2");
    expect(h.loadedBeforeCreateRun()).toBe(true);
  });

  it("ensureNewRunEngine loads the successor before startFreshRun builds the fresh Run", async () => {
    const h = await harness(2);
    h.shellState.activeRunLocator = null;
    await h.runLoop.startFreshRun();
    expect(h.loaded()).toEqual([GEN2]);
    expect(h.loadedBeforeCreateRun()).toBe(true);
  });

  it("startSharedRun loads the successor of the share link", async () => {
    const h = await harness(2);
    await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, {
      atlasRegionId: "foundation",
      revision: GEN2
    });
    expect(h.loaded()).toEqual([GEN2]);
    expect(h.loadedBeforeCreateRun()).toBe(true);
  });

  it("saveNextBoundaryLocator loads the engine of the next Run", async () => {
    const h = await harness(2);
    vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
    const bridge = await import("../src/game/shell/quest-sync-bridge.js");
    bridge.bindQuestSyncHandlers(/** @type {any} */ ({ createFreshLocator: () => storedLocator(GEN2) }));
    await bridge.saveNextBoundaryLocator();
    expect(h.loaded()).toEqual([GEN2]);
  });
});

describe("Restart and Retry admission (N-07)", () => {
  it("moves a stored successor to generation 1 under a new Run ID while Offer is off", async () => {
    const h = await harness(1);
    h.shellState.activeRunLocator = /** @type {any} */ (storedLocator(GEN2));
    await h.runLoop.startFreshRun(true);
    const [locator] = h.authorizeRunLocator.mock.calls[0];
    expect(locator).toMatchObject({ rulesetRevision: GEN1, atlasRegionId: "foundation" });
    expect(locator.runId).not.toBe("run_1234567890ab");
    expect(h.loaded()).toEqual([GEN1]);
  });

  it("keeps Classic Rules when a stored classic-v2 Run restarts while Offer is off", async () => {
    const h = await harness(1);
    h.shellState.activeRunLocator = /** @type {any} */ (storedLocator("classic-v2"));
    await h.runLoop.startFreshRun(true);
    const [locator] = h.authorizeRunLocator.mock.calls[0];
    expect(locator.rulesetRevision).toBe("classic-v1");
    expect(h.loaded()).toEqual(["classic-v1"]);
  });

  it("keeps a stored successor under a new Run ID while Offer is on", async () => {
    const h = await harness(2);
    h.shellState.activeRunLocator = /** @type {any} */ (storedLocator(GEN2));
    await h.runLoop.startFreshRun(true);
    const [locator] = h.authorizeRunLocator.mock.calls[0];
    expect(locator.rulesetRevision).toBe(GEN2);
    expect(h.loaded()).toEqual([GEN2]);
  });

  it("keeps a stored successor and its Run ID on a plain resume while Offer is off", async () => {
    const h = await harness(1);
    h.shellState.activeRunLocator = /** @type {any} */ (storedLocator(GEN2));
    await h.runLoop.startFreshRun(false);
    const [locator] = h.authorizeRunLocator.mock.calls[0];
    expect(locator).toMatchObject({ rulesetRevision: GEN2, runId: "run_1234567890ab" });
    expect(h.loaded()).toEqual([GEN2]);
  });
});
