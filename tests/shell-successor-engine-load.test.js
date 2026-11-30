// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forgetRunAccessConfig,
  rememberRunAccessConfig
} from "../src/game/access-config-cache.js";
import { createQuestProgress } from "../src/game/quest-progress.js";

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

/**
 * @param {1 | 2} gen
 * @param {boolean} [authorize] result of the Run access check
 */
async function harness(gen, authorize = false) {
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
  const readConfig = vi.fn(async () => {});
  const beginRecovery = vi.fn(async () => {});
  const loadRecovered = vi.fn(async () => /** @type {any} */ (null));
  vi.doMock("../src/game/shell/player.js", () => ({
    playerController: {},
    readRunAccessConfig: readConfig
  }));
  vi.doMock("../src/game/shell/offline.js", () => ({
    beginActiveRunRecovery: beginRecovery,
    loadClassExpeditionPlay: async () => null,
    loadRecoveredRun: loadRecovered,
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
  const authorizeRunLocator = vi.fn(/** @type {(locator: any) => Promise<boolean>} */ (async () => authorize));
  const initialRun = shellState.run;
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
    return load !== undefined && create !== undefined && load < create;
  };
  /** The next engine load fails once. */
  const failNextLoad = () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    loadSpy.mockRejectedValueOnce(new Error("offline"));
  };
  /** The next engine load waits until the returned function runs. */
  const holdNextLoad = () => {
    /** @type {() => void} */
    let release = () => {};
    const gate = new Promise((resolve) => {
      release = () => resolve(undefined);
    });
    loadSpy.mockImplementationOnce(/** @type {any} */ (() => gate));
    return release;
  };
  return {
    runLoop,
    shellState,
    authorizeRunLocator,
    loaded,
    loadedBeforeCreateRun,
    createSpy,
    loadSpy,
    initialRun,
    engineNotice: /** @type {HTMLElement} */ (own.engineNotice),
    failNextLoad,
    holdNextLoad,
    readConfig,
    beginRecovery,
    loadRecovered
  };
}

/** A promise that resolves when the returned function runs. */
function gate() {
  /** @type {() => void} */
  let release = () => {};
  const promise = new Promise((resolve) => {
    release = () => resolve(undefined);
  });
  return { promise, release };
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
    const h = await harness(2, true);
    await h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678" });
    expect(h.loaded()[0]).toBe(GEN2);
    expect(h.loadedBeforeCreateRun()).toBe(true);
    expect(h.shellState.run).not.toBe(h.initialRun);
    expect(h.shellState.run.ruleset.revision).toBe(GEN2);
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
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    expect(await h.runLoop.startFreshRun()).toBe(true);
    // The path loads the engine, then startRun loads it again from cache.
    expect(new Set(h.loaded())).toEqual(new Set([GEN2]));
    expect(h.loadedBeforeCreateRun()).toBe(true);
    expect(h.shellState.run).not.toBe(h.initialRun);
  });

  it("startSharedRun loads the successor of the share link", async () => {
    const h = await harness(2, true);
    const started = await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, {
      atlasRegionId: "foundation",
      revision: GEN2
    });
    expect(started).toBe(true);
    // The path loads the engine, then startRun loads it again from cache.
    expect(new Set(h.loaded())).toEqual(new Set([GEN2]));
    expect(h.loadedBeforeCreateRun()).toBe(true);
    expect(h.shellState.run).not.toBe(h.initialRun);
  });

  it("startRun starts no Run and keeps Run state when the engine load fails", async () => {
    const h = await harness(2, true);
    h.shellState.currentLabyrinthNumber = 1;
    h.failNextLoad();
    const started = await h.runLoop.startRun(
      { version: 3, runId: "run_1234567890ab", pending: false, seed: "DAILY-2", levelId: "bright-start", labyrinthNumber: 2 },
      /** @type {any} */ ({ date: "2026-12-01", version: 2 })
    );
    expect(started).toBe(false);
    expect(h.createSpy).not.toHaveBeenCalled();
    expect(h.shellState.run).toBe(h.initialRun);
    expect(h.shellState.activeDaily).toBeNull();
    expect(h.shellState.currentLabyrinthNumber).toBe(1);
    expect(h.engineNotice.hidden).toBe(false);
  });

  it("startFreshRun drops an older start that finishes its engine load after a newer start", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    const release = h.holdNextLoad();
    const older = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.loaded()).toHaveLength(1));
    expect(await h.runLoop.startFreshRun()).toBe(true);
    release();
    expect(await older).toBe(false);
    expect(h.authorizeRunLocator).toHaveBeenCalledTimes(1);
  });

  it("startFreshRun builds the locator on the revision whose engine it loaded", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    // Offer turns off while the engine loads; the loaded revision must still win.
    h.loadSpy.mockImplementationOnce(
      /** @type {any} */ (async () => {
        rememberRunAccessConfig(offer(1));
      })
    );
    await h.runLoop.startFreshRun();
    const [locator] = h.authorizeRunLocator.mock.calls[0];
    expect(locator.rulesetRevision).toBe(GEN2);
  });

  it("saveNextBoundaryLocator loads the engine of the next Run", async () => {
    const h = await harness(2);
    vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
    const bridge = await import("../src/game/shell/quest-sync-bridge.js");
    bridge.bindQuestSyncHandlers(/** @type {any} */ ({ createFreshLocator: () => storedLocator(GEN2) }));
    await bridge.saveNextBoundaryLocator();
    expect(h.loaded()).toEqual([GEN2]);
  });

  it("saveNextBoundaryLocator keeps the locator of a newer Run that replaced the finished Run", async () => {
    const h = await harness(2);
    vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
    const bridge = await import("../src/game/shell/quest-sync-bridge.js");
    const createFreshLocator = vi.fn(() => storedLocator(GEN2));
    bridge.bindQuestSyncHandlers(/** @type {any} */ ({ createFreshLocator }));
    const release = h.holdNextLoad();
    const saving = bridge.saveNextBoundaryLocator();
    await vi.waitFor(() => expect(h.loaded()).toHaveLength(1));
    h.shellState.run = { ...h.initialRun };
    release();
    await saving;
    expect(createFreshLocator).not.toHaveBeenCalled();
    expect(h.shellState.activeRunLocator).toBeNull();
  });
});

describe("older starts stop after each later await", () => {
  it("startFreshRun drops an older start that resumes after authorizeRunLocator", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    const hold = gate();
    h.authorizeRunLocator.mockImplementationOnce(async () => {
      await hold.promise;
      return true;
    });
    const older = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.authorizeRunLocator).toHaveBeenCalledTimes(1));
    expect(await h.runLoop.startFreshRun()).toBe(true);
    const createdByNewer = h.createSpy.mock.calls.length;
    hold.release();
    expect(await older).toBe(false);
    expect(h.createSpy).toHaveBeenCalledTimes(createdByNewer);
  });

  it("startFreshRun drops an older start that resumes after beginActiveRunRecovery", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    const hold = gate();
    h.beginRecovery.mockImplementationOnce(async () => {
      await hold.promise;
    });
    const older = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.beginRecovery).toHaveBeenCalledTimes(1));
    expect(await h.runLoop.startFreshRun()).toBe(true);
    const createdByNewer = h.createSpy.mock.calls.length;
    hold.release();
    expect(await older).toBe(false);
    expect(h.createSpy).toHaveBeenCalledTimes(createdByNewer);
  });

  it("startSharedRun drops an older start that resumes after authorizeRunLocator", async () => {
    const h = await harness(2, true);
    const identity = { atlasRegionId: "foundation", revision: GEN2 };
    const hold = gate();
    h.authorizeRunLocator.mockImplementationOnce(async () => {
      await hold.promise;
      return true;
    });
    const older = h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity);
    await vi.waitFor(() => expect(h.authorizeRunLocator).toHaveBeenCalledTimes(1));
    expect(await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity)).toBe(true);
    hold.release();
    expect(await older).toBe(false);
    expect(h.createSpy).toHaveBeenCalledTimes(1);
  });

  it("startSharedRun drops an older start that resumes after loadRecoveredRun", async () => {
    const h = await harness(2, true);
    const identity = { atlasRegionId: "foundation", revision: GEN2 };
    h.shellState.activeRunLocator = /** @type {any} */ (storedLocator(GEN2));
    const hold = gate();
    h.loadRecovered.mockImplementationOnce(async () => {
      await hold.promise;
      return null;
    });
    const older = h.runLoop.startSharedRun(SEED, "bright-start", 1, false, "run_1234567890ab", identity);
    await vi.waitFor(() => expect(h.loadRecovered).toHaveBeenCalledTimes(1));
    expect(await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity)).toBe(true);
    hold.release();
    expect(await older).toBe(false);
    expect(h.createSpy).toHaveBeenCalledTimes(1);
  });

  it("startSharedRun drops an older start that resumes after beginActiveRunRecovery", async () => {
    const h = await harness(2, true);
    const identity = { atlasRegionId: "foundation", revision: GEN2 };
    h.shellState.activeRunLocator = null;
    const hold = gate();
    h.beginRecovery.mockImplementationOnce(async () => {
      await hold.promise;
    });
    const older = h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity);
    await vi.waitFor(() => expect(h.beginRecovery).toHaveBeenCalledTimes(1));
    expect(
      await h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678", labyrinthNumber: 2 })
    ).toBe(true);
    const newerRun = h.shellState.run;
    hold.release();
    expect(await older).toBe(false);
    expect(h.shellState.run).toBe(newerRun);
    expect(h.shellState.currentLabyrinthNumber).toBe(2);
  });

  it("a Quest or Daily startRun supersedes a pending startFreshRun", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    const hold = gate();
    h.authorizeRunLocator.mockImplementationOnce(async () => {
      await hold.promise;
      return true;
    });
    const restore = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.authorizeRunLocator).toHaveBeenCalledTimes(1));
    expect(await h.runLoop.startRun({ ...storedLocator(GEN2), seed: "PICKED-1" })).toBe(true);
    hold.release();
    expect(await restore).toBe(false);
    expect(h.shellState.run.seed).toBe("PICKED-1");
  });
});

describe("boundary locator save", () => {
  it("startFreshRun waits for a pending boundary save before it reads activeRunLocator", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    const hold = gate();
    h.shellState.boundaryLocatorSave = hold.promise.then(() => {
      h.shellState.activeRunLocator = /** @type {any} */ ({ ...storedLocator(GEN2), seed: "BOUNDARY-1" });
    });
    const starting = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.readConfig).toHaveBeenCalled());
    await Promise.resolve();
    expect(h.authorizeRunLocator).not.toHaveBeenCalled();
    hold.release();
    expect(await starting).toBe(true);
    expect(h.shellState.run.seed).toBe("BOUNDARY-1");
  });

  it("startFreshRun starts after a failed boundary save", async () => {
    const h = await harness(2, true);
    h.shellState.activeRunLocator = null;
    // The save fails after it sets the next Run locator; the start must read it only then.
    const hold = gate();
    h.shellState.boundaryLocatorSave = hold.promise.then(() => {
      h.shellState.activeRunLocator = /** @type {any} */ ({ ...storedLocator(GEN2), seed: "AFTER-FAIL-1" });
      throw new Error("save failed");
    });
    const starting = h.runLoop.startFreshRun();
    await vi.waitFor(() => expect(h.readConfig).toHaveBeenCalled());
    await Promise.resolve();
    expect(h.authorizeRunLocator).not.toHaveBeenCalled();
    hold.release();
    expect(await starting).toBe(true);
    expect(h.shellState.run.seed).toBe("AFTER-FAIL-1");
  });

  it("saveNextBoundaryLocator keeps its pending promise in state until it settles", async () => {
    const h = await harness(2);
    vi.doUnmock("../src/game/shell/quest-sync-bridge.js");
    const bridge = await import("../src/game/shell/quest-sync-bridge.js");
    bridge.bindQuestSyncHandlers(/** @type {any} */ ({ createFreshLocator: () => storedLocator(GEN2) }));
    const release = h.holdNextLoad();
    const saving = bridge.saveNextBoundaryLocator();
    expect(h.shellState.boundaryLocatorSave).not.toBeNull();
    release();
    await saving;
    expect(h.shellState.boundaryLocatorSave).toBeNull();
  });
});

describe("share link config read", () => {
  it("startSharedRun reads the Offer config unless boot just read it", async () => {
    const h = await harness(2, true);
    const identity = { atlasRegionId: "foundation", revision: GEN2 };
    await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity, true);
    expect(h.readConfig).not.toHaveBeenCalled();
    await h.runLoop.startSharedRun(SEED, "bright-start", 1, false, undefined, identity);
    expect(h.readConfig).toHaveBeenCalledTimes(1);
  });

  it("startSharedRun returns false and starts no Run when startRun refuses", async () => {
    const h = await harness(2, true);
    // The share link engine loads once in startSharedRun; the second load in startRun fails.
    h.loadSpy.mockImplementationOnce(/** @type {any} */ (async () => {}));
    h.failNextLoad();
    const started = await h.runLoop.startSharedRun(SEED, "bright-start", 1, true, undefined, {
      atlasRegionId: "foundation",
      revision: GEN2
    });
    expect(started).toBe(false);
    expect(h.createSpy).not.toHaveBeenCalled();
  });
});

describe("legacy Windway restart", () => {
  it("startSharedRun resumes the saved legacy Run when the replacement is refused", async () => {
    const h = await harness(2);
    const legacy = {
      ...storedLocator("windways-v1"),
      labyrinthNumber: 5,
      atlasRegionId: "developing",
      questId: "quest_12345678"
    };
    h.shellState.activeRunLocator = /** @type {any} */ (legacy);
    h.shellState.questProgress = createQuestProgress("bright-start", 5);
    // The replacement from startFreshRun is refused; the saved Run is then admitted.
    h.authorizeRunLocator.mockResolvedValueOnce(false).mockResolvedValue(true);
    const started = await h.runLoop.startSharedRun(
      SEED,
      "bright-start",
      5,
      false,
      legacy.runId,
      { atlasRegionId: "developing", revision: "windways-v1" }
    );
    expect(started).toBe(true);
    expect(h.shellState.run.ruleset.revision).toBe("windways-v1");
    expect(h.shellState.activeRunLocator).toMatchObject({ runId: legacy.runId, rulesetRevision: "windways-v1" });
  });
  it("startSharedRun stops when a newer start supersedes the refused replacement", async () => {
    const h = await harness(2, true);
    const legacy = {
      ...storedLocator("windways-v1"),
      labyrinthNumber: 5,
      atlasRegionId: "developing",
      questId: "quest_12345678"
    };
    h.shellState.activeRunLocator = /** @type {any} */ (legacy);
    h.shellState.questProgress = createQuestProgress("bright-start", 5);
    const hold = gate();
    h.authorizeRunLocator
      .mockImplementationOnce(async () => {
        await hold.promise;
        return false;
      })
      .mockResolvedValue(true);
    const older = h.runLoop.startSharedRun(
      SEED,
      "bright-start",
      5,
      false,
      legacy.runId,
      { atlasRegionId: "developing", revision: "windways-v1" }
    );
    await vi.waitFor(() => expect(h.authorizeRunLocator).toHaveBeenCalledTimes(1));
    expect(
      await h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678", labyrinthNumber: 2 })
    ).toBe(true);
    const newerRun = h.shellState.run;
    hold.release();
    expect(await older).toBe(false);
    expect(h.shellState.run).toBe(newerRun);
    expect(h.shellState.currentLabyrinthNumber).toBe(2);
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

describe("startRun supersede", () => {
  it("drops an older start whose engine load resolves after a newer start", async () => {
    const h = await harness(2, true);
    const release = h.holdNextLoad();
    const older = h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678", labyrinthNumber: 1 });
    await vi.waitFor(() => expect(h.loaded()).toHaveLength(1));
    expect(
      await h.runLoop.startRun({ ...storedLocator(GEN2), questId: "quest_12345678", labyrinthNumber: 2 })
    ).toBe(true);
    const newerRun = h.shellState.run;
    release();
    expect(await older).toBe(false);
    expect(h.shellState.run).toBe(newerRun);
    expect(h.shellState.currentLabyrinthNumber).toBe(2);
  });
});
