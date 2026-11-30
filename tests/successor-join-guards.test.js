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

/** @param {{ authorized?: boolean }} [options] */
async function pickerHarness({ authorized = true } = {}) {
  const { getQuestRunRuleset } = await import("../src/game/run-ruleset.js");
  const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
  const { createQuestProgress } = await import("../src/game/quest-progress.js");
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
  });
  const noop = () => {};
  const stub = new Proxy({}, { get: () => ({ addEventListener: noop }) });
  const shell = createLevelPickerShell(/** @type {any} */ ({
    elements: stub,
    applyDeferredCloudQuest: async () => {},
    readRunAccessConfig: async () => {},
    ensureEngine,
    getQuestProgress: () => createQuestProgress("bright-start", 1),
    learningDeckForNewQuest: () => undefined,
    createRunAccessId: () => "run_1234567890ab",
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
  return { shell, gen1, successor, showEvent, announce, authorizeRunLocator, ensureEngine, startRun, order };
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

  /** @param {1 | 2} serverGen */
  async function bootShareLink(serverGen) {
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
      `/play?seed=SHARE-1&labyrinth=1&region=${gen1.atlasRegionId}&rules=${successorRevision}`
    );
    const { boot } = await import("../src/game/shell/boot.js");

    await boot();
    return { ensureEngine, gen1, successorRevision };
  }

  it("boot guards the share link ruleset before the engine preload", async () => {
    const { ensureEngine, gen1 } = await bootShareLink(1);
    expect(ensureEngine).toHaveBeenCalledWith(gen1.revision);
  });

  it("boot reads the Offer before it admits a share link on a device with no cached config", async () => {
    const { ensureEngine, successorRevision } = await bootShareLink(2);
    expect(ensureEngine).toHaveBeenCalledWith(successorRevision);
  });
});
