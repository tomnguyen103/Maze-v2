// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-table.js";

/** A test seam: the live callers pass no successor table, so the mock adds it. */
function mockAdmitWithSuccessors() {
  const admit = vi.fn();
  vi.doMock("../src/game/run-ruleset.js", async (importOriginal) => {
    const actual = /** @type {any} */ (await importOriginal());
    admit.mockImplementation((/** @type {any[]} */ ...args) =>
      actual.admitNewRunRuleset(args[0], args[1], args[2], SUCCESSOR_BY_REVISION)
    );
    // The normalizer does not know successor revisions until the join, so the seam admits them.
    const normalizeRunRuleset = (/** @type {any} */ value, /** @type {number} */ n) =>
      Object.values(SUCCESSOR_BY_REVISION).includes(value?.revision)
        ? { ...value, label: "Successor" }
        : actual.normalizeRunRuleset(value, n);
    return { ...actual, admitNewRunRuleset: admit, normalizeRunRuleset };
  });
  return admit;
}

afterEach(() => {
  vi.doUnmock("../src/game/run-ruleset.js");
  vi.doUnmock("../src/game/shell/engine-load.js");
  vi.doUnmock("../src/game/shell/elements.js");
  vi.resetModules();
});

describe("successor join guards", () => {
  it("startRecordedLabyrinth starts on generation 1 and tells the player when Offer is off", async () => {
    vi.resetModules();
    mockAdmitWithSuccessors();
    const { getQuestRunRuleset } = await import("../src/game/run-ruleset.js");
    const { createLevelPickerShell } = await import("../src/game/shell/level-picker-shell.js");
    const { createQuestProgress } = await import("../src/game/quest-progress.js");
    const gen1 = getQuestRunRuleset(1);
    const successor = {
      atlasRegionId: gen1.atlasRegionId,
      revision: /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[gen1.revision]
    };
    const showEvent = vi.fn();
    const authorizeRunLocator = vi.fn(async () => true);
    const noop = () => {};
    const stub = new Proxy({}, { get: () => ({ addEventListener: noop }) });
    const shell = createLevelPickerShell(/** @type {any} */ ({
      elements: stub,
      applyDeferredCloudQuest: async () => {},
      readRunAccessConfig: async () => {},
      getQuestProgress: () => createQuestProgress("bright-start", 1),
      learningDeckForNewQuest: () => undefined,
      createRunAccessId: () => "run_1234567890ab",
      withRunAccessId: (/** @type {any} */ l) => l,
      authorizeRunLocator,
      setQuestProgress: noop,
      setCurrentLabyrinthNumber: noop,
      loadQuestContinuityController: async () => null,
      beginActiveRunRecovery: async () => {},
      startRun: async () => {},
      showEvent
    }));

    await shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", successor);
    expect(authorizeRunLocator).toHaveBeenCalledWith(
      expect.objectContaining({ rulesetRevision: gen1.revision })
    );
    expect(showEvent).toHaveBeenCalledWith("This Labyrinth starts on the current rules.");

    showEvent.mockClear();
    await shell.startRecordedLabyrinth("bright-start", 1, "SEED-1", gen1);
    expect(showEvent).not.toHaveBeenCalled();
  });

  it("boot guards the share link ruleset before the engine preload", async () => {
    vi.resetModules();
    const admit = mockAdmitWithSuccessors();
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
    expect(admit).toHaveBeenCalledWith(
      expect.objectContaining({ revision: successorRevision }),
      1
    );
    expect(ensureEngine).toHaveBeenCalledWith(gen1.revision);
  });
});
