// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-revisions.js";
import {
  forgetRunAccessConfig,
  rememberRunAccessConfig
} from "../src/game/access-config-cache.js";

const NOTICE = "This Labyrinth starts on the current rules.";
const offer = (/** @type {1 | 2} */ gen) => ({
  rulesetGeneration: gen,
  dailyVersion: 1,
  dailyDate: "2026-12-01"
});

afterEach(() => {
  forgetRunAccessConfig();
  vi.doUnmock("../src/game/shell/engine-load.js");
  vi.doUnmock("../src/game/shell/elements.js");
  vi.unstubAllGlobals();
  vi.resetModules();
});

/** The server answers the public Offer config with this generation. @param {1 | 2} gen */
function stubConfigFetch(gen) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(offer(gen)), { status: 200 }))
  );
}

/** @param {{ authorized?: boolean, startResult?: boolean | undefined }} [options] */
async function pickerHarness({ authorized = true, startResult = undefined } = {}) {
  const { getQuestRunRuleset } = await import("../src/game/run-ruleset.js");
  const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
  const { createQuestProgress } = await import("../src/game/quest-progress.js");
  const { getDefaultLearningDeckOption } = await import("../src/questions/learning-deck-catalog.js");
  const gen1 = getQuestRunRuleset(1);
  const successor = {
    atlasRegionId: gen1.atlasRegionId,
    revision: /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[gen1.revision]
  };
  /** @type {string[]} */
  const order = [];
  const showEvent = vi.fn(() => order.push("showEvent"));
  const announce = vi.fn(() => order.push("announce"));
  const authorizeRunLocator = vi.fn(async () => authorized);
  const ensureEngine = vi.fn(async () => true);
  const startRun = vi.fn(async () => {
    order.push("startRun");
    return startResult;
  });
  const noop = () => {};
  const own = /** @type {Record<string, any>} */ ({
    levelCards: /** @type {HTMLElement} */ (document.createElement("div")),
    practiceIntentionOptions: document.createElement("div"),
    learningDeckOptions: document.createElement("div")
  });
  const stub = new Proxy(own, {
    get: (target, prop) =>
      typeof prop === "string" && prop in target ? target[prop] : { addEventListener: noop, close: noop }
  });
  /** The Quest deck that startNewQuest compares; the recorded start needs none. */
  let currentDeck = /** @type {any} */ (undefined);
  const warnStorageSaveFailed = vi.fn();
  const setMustChooseLevel = vi.fn();
  const shell = createLevelPickerShell(/** @type {any} */ ({
    elements: stub,
    canvas: { focus: noop },
    highestPublishedLevelNumber: 99,
    getDefaultLearningDeckOption,
    isFirstLightHandoff: () => false,
    setMustChooseLevel,
    warnStorageSaveFailed,
    applyDeferredCloudQuest: async () => {},
    readRunAccessConfig: async () => {},
    ensureEngine,
    getQuestProgress: () => createQuestProgress("bright-start", 1),
    learningDeckForNewQuest: () => currentDeck,
    createRunAccessId: () => "run_1234567890ab",
    createFreshLocator: (/** @type {string} */ levelId, /** @type {number} */ labyrinthNumber, /** @type {any} */ ruleset) => ({
      version: 3,
      runId: "run_1234567890ab",
      pending: false,
      seed: "FRESH-1",
      levelId,
      labyrinthNumber,
      atlasRegionId: ruleset.atlasRegionId,
      rulesetRevision: ruleset.revision
    }),
    withRunAccessId: (/** @type {any} */ l) => l,
    authorizeRunLocator,
    setQuestProgress: noop,
    setCurrentLabyrinthNumber: noop,
    loadQuestContinuityController: async () => null,
    beginActiveRunRecovery: async () => {},
    startRun,
    announce,
    showEvent
  }));
  /** Click the first Quest level card, as the player does. */
  const clickLevelCard = async () => {
    currentDeck = getDefaultLearningDeckOption();
    const card = document.createElement("button");
    card.dataset.level = "bright-start";
    own.levelCards.append(card);
    // The picker registers its click handler on levelCards; dispatch a real event.
    card.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await vi.waitFor(() => expect(startRun).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { shell, gen1, successor, showEvent, announce, authorizeRunLocator, ensureEngine, startRun, order, warnStorageSaveFailed, setMustChooseLevel, clickLevelCard };
}

describe("successor join guards", () => {
  it("startRecordedLabyrinth starts the successor with no notice when Offer is on", async () => {
    rememberRunAccessConfig(offer(2));
    const h = await pickerHarness();
    await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.successor);
    expect(h.authorizeRunLocator).toHaveBeenCalledWith(
      expect.objectContaining({ rulesetRevision: h.successor.revision })
    );
    expect(h.ensureEngine).toHaveBeenCalledWith(h.successor.revision);
    expect(h.showEvent).not.toHaveBeenCalled();
    expect(h.announce).not.toHaveBeenCalled();
  });

  it("startRecordedLabyrinth starts generation 1 and tells the player after the Run starts when Offer is off", async () => {
    rememberRunAccessConfig(offer(1));
    const h = await pickerHarness();
    await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.successor);
    expect(h.authorizeRunLocator).toHaveBeenCalledWith(
      expect.objectContaining({ rulesetRevision: h.gen1.revision })
    );
    expect(h.ensureEngine).toHaveBeenCalledWith(h.gen1.revision);
    expect(h.showEvent).toHaveBeenCalledWith(NOTICE);
    expect(h.announce).toHaveBeenCalledWith(NOTICE);
    expect(h.order[0]).toBe("startRun");

    h.showEvent.mockClear();
    await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.gen1);
    expect(h.showEvent).not.toHaveBeenCalled();
  });

  it("startRecordedLabyrinth shows no notice when the admission is refused", async () => {
    rememberRunAccessConfig(offer(1));
    const h = await pickerHarness({ authorized: false });
    await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.successor);
    expect(h.startRun).not.toHaveBeenCalled();
    expect(h.showEvent).not.toHaveBeenCalled();
    expect(h.announce).not.toHaveBeenCalled();
  });

  it("startRecordedLabyrinth starts no Run when the engine does not load", async () => {
    rememberRunAccessConfig(offer(2));
    const h = await pickerHarness();
    h.ensureEngine.mockResolvedValueOnce(false);
    await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.successor);
    expect(h.startRun).not.toHaveBeenCalled();
  });

  it("startRecordedLabyrinth stops and shows no notice when startRun returns false", async () => {
    rememberRunAccessConfig(offer(1));
    const h = await pickerHarness({ startResult: false });
    const started = await h.shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", h.successor);
    expect(started).toBe(false);
    expect(h.startRun).toHaveBeenCalledTimes(1);
    expect(h.showEvent).not.toHaveBeenCalled();
    expect(h.announce).not.toHaveBeenCalled();
  });

  it("a level card Quest start stops when startRun returns false", async () => {
    rememberRunAccessConfig(offer(2));
    const h = await pickerHarness({ startResult: false });
    await h.clickLevelCard();
    expect(h.startRun).toHaveBeenCalledTimes(1);
    expect(h.setMustChooseLevel).not.toHaveBeenCalled();
  });

  /** @param {1 | 2} serverGen @param {boolean} [share] */
  async function bootShareLink(serverGen, share = true) {
    vi.resetModules();
    stubConfigFetch(serverGen);
    const ensureEngine = vi.fn(async () => false);
    vi.doMock("../src/game/shell/elements.js", () => ({
      elements: new Proxy({}, { get: () => ({ addEventListener: () => {} }) }),
      canvas: {},
      renderer: {}
    }));
    vi.doMock("../src/game/shell/engine-load.js", () => ({
      ensureEngineOrShowNotice: ensureEngine
    }));
    const { getQuestRunRuleset } = await import("../src/game/run-ruleset.js");
    const gen1 = getQuestRunRuleset(1);
    const successorRevision = /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[
      gen1.revision
    ];
    window.history.replaceState(
      {},
      "",
      share
        ? `/play?seed=SHARE-1&labyrinth=1&region=${gen1.atlasRegionId}&rules=${successorRevision}`
        : "/play"
    );
    const { boot } = await import("../src/game/shell/boot.js");

    await boot();
    return { ensureEngine, gen1, successorRevision, fetchSpy: vi.mocked(fetch) };
  }

  it("boot guards the share link ruleset before the engine preload", async () => {
    const { ensureEngine, gen1 } = await bootShareLink(1);
    expect(ensureEngine).toHaveBeenCalledWith(gen1.revision);
  });

  it("boot reads the Offer before it admits a share link on a device with no cached config", async () => {
    const { ensureEngine, successorRevision } = await bootShareLink(2);
    expect(ensureEngine).toHaveBeenCalledWith(successorRevision);
  });

  it("boot replaces a share link seed that the successor engine refuses", async () => {
    vi.resetModules();
    stubConfigFetch(2);
    vi.doMock("../src/game/shell/elements.js", () => ({
      elements: new Proxy({}, { get: () => ({ addEventListener: () => {} }) }),
      canvas: {},
      renderer: {}
    }));
    vi.doMock("../src/game/shell/engine-load.js", () => ({
      ensureEngineOrShowNotice: vi.fn(async () => true)
    }));
    // Boot stops right after its first createRun.
    vi.doMock("../src/game/shell/player.js", async (importOriginal) => ({
      ...(await importOriginal()),
      initPlayerController: () => {
        throw new Error("stop after createRun");
      }
    }));
    const { getQuestRunRuleset } = await import("../src/game/run-ruleset.js");
    const gen1 = getQuestRunRuleset(1);
    const successorRevision = /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[
      gen1.revision
    ];
    window.history.replaceState(
      {},
      "",
      `/play?seed=a--b&level=trail-scout&labyrinth=1&region=${gen1.atlasRegionId}&rules=${successorRevision}`
    );
    const engineHandle = await import("../src/game/engine-handle.js");
    const createSpy = vi.mocked(engineHandle.createRun);
    createSpy.mockClear();
    const { boot } = await import("../src/game/shell/boot.js");
    await expect(boot()).rejects.toThrow("stop after createRun");
    const seed = createSpy.mock.calls[0]?.[0];
    expect(seed).not.toBe("A--B");
    expect(seed).toMatch(/^[A-Z0-9]+(-[A-Z0-9]+)*$/);
    vi.doUnmock("../src/game/shell/player.js");
  });

  it("a plain boot does not read or cache the Offer config", async () => {
    window.localStorage.clear();
    const { fetchSpy } = await bootShareLink(2, false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("echo-maze:access-config:v1")).toBeNull();
  });
});
