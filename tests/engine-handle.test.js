import { describe, expect, it, vi } from "vitest";

vi.unmock("../src/game/engine-handle.js");
import {
  ENGINE_GENERATION_BY_REVISION,
  ENGINE_REVISIONS,
  EngineNotLoadedError,
  createEngineHandle
} from "../src/game/engine-handle.js";
import * as engineModule from "../src/game/engine-gen1/game-session.js";
import * as generationTwoModule from "../src/game/engine-gen2/entry.js";
import { SUCCESSOR_REVISIONS } from "../src/game/engine-gen2/successor-revisions.js";
import { successorConfigRow } from "../src/game/engine-gen2/config-rows.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import { getClassicRunRuleset, getQuestRunRuleset } from "../src/game/run-ruleset.js";

const loadedModule = /** @type {typeof engineModule} */ (engineModule);
/** The generation 1 revisions only, for a handle that has one importer. */
const GENERATION_ONE_MAP = Object.fromEntries(
  Object.entries(ENGINE_GENERATION_BY_REVISION).filter(([, generation]) => generation === 1)
);

describe("engine handle", () => {
  it("US-01.4 caches one import per generation", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle({ 1: importFirst }, GENERATION_ONE_MAP);
    const first = handle.loadEngineForRevision("classic-v1");
    const second = handle.loadEngineForRevision("windways-v1");
    expect(await first).toBe(loadedModule);
    expect(await second).toBe(loadedModule);
    expect(importFirst).toHaveBeenCalledTimes(1);
  });

  it("E0d1 refuses a revision map that names a generation with no importer", () => {
    expect(() =>
      createEngineHandle({ 1: async () => loadedModule }, { ...GENERATION_ONE_MAP, "classic-v1": 2 })
    ).toThrow("No importer for generation 2.");
  });

  it("E0c g1 maps the six successor revisions to generation 2 and the rest to generation 1", () => {
    expect(Object.keys(ENGINE_GENERATION_BY_REVISION).sort()).toEqual([...ENGINE_REVISIONS].sort());
    for (const revision of ENGINE_REVISIONS) {
      expect(ENGINE_GENERATION_BY_REVISION[revision]).toBe(SUCCESSOR_REVISIONS.includes(revision) ? 2 : 1);
    }
    expect(SUCCESSOR_REVISIONS).toHaveLength(6);
    expect(Object.values(GENERATION_ONE_MAP)).toHaveLength(7);
  });

  it("US-01.4 drops a rejected entry so the next load imports again", async () => {
    const importFirst = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(loadedModule);
    const handle = createEngineHandle({ 1: importFirst }, GENERATION_ONE_MAP);
    await expect(handle.loadEngineForRevision("classic-v1")).rejects.toThrow("network");
    expect(() => handle.createRun("SEED")).toThrow(EngineNotLoadedError);
    expect(await handle.loadEngineForRevision("classic-v1")).toBe(loadedModule);
    expect(handle.createRun("SEED").ruleset.revision).toBe("classic-v1");
    expect(importFirst).toHaveBeenCalledTimes(2);
  });

  it("US-01.4 rejects an unknown revision without importing", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle({ 1: importFirst }, GENERATION_ONE_MAP);
    await expect(handle.loadEngineForRevision("nope-v9")).rejects.toThrow(
      'No engine for revision "nope-v9".'
    );
    expect(importFirst).not.toHaveBeenCalled();
  });

  it("E0d1 calls the generation 2 importer when the map gives 2 for a revision", async () => {
    const importGenOne = vi.fn(async () => loadedModule);
    const importGenTwo = vi.fn(async () => loadedModule);
    const handle = createEngineHandle(
      { 1: importGenOne, 2: importGenTwo },
      { ...ENGINE_GENERATION_BY_REVISION, "classic-v1": 2 }
    );
    expect(await handle.loadEngineForRevision("classic-v1")).toBe(loadedModule);
    expect(importGenTwo).toHaveBeenCalledTimes(1);
    expect(importGenOne).not.toHaveBeenCalled();
  });

  it("US-01.4 maps every revision a new Run can start on", () => {
    const revisions = new Set([getClassicRunRuleset(1).revision]);
    for (let level = 1; level <= 20; level += 1) {
      revisions.add(getQuestRunRuleset(level).revision);
    }
    for (const revision of revisions) {
      expect(ENGINE_REVISIONS).toContain(revision);
    }
    expect(ENGINE_REVISIONS).toContain("windways-v1");
  });

  it("E0c g1 dispatches each wrapper by the ruleset revision of the Run", async () => {
    const genOne = {
      ...loadedModule,
      applyAction: vi.fn(loadedModule.applyAction),
      isCorrectAnswer: vi.fn(loadedModule.isCorrectAnswer)
    };
    const genTwo = {
      ...generationTwoModule,
      applyAction: vi.fn(generationTwoModule.applyAction),
      isCorrectAnswer: vi.fn(generationTwoModule.isCorrectAnswer)
    };
    const handle = createEngineHandle({ 1: async () => genOne, 2: async () => genTwo });
    const config = { ...getLabyrinthConfig("bright-start", 1), ruleset: getClassicRunRuleset(1) };
    expect(() => handle.createRun("DISPATCH-SEED", config)).toThrow(EngineNotLoadedError);
    await handle.loadEngineForRevision("classic-v2");
    const successor = handle.createRun("DISPATCH-SEED", {
      ...config,
      ruleset: { ...config.ruleset, revision: "classic-v2" }
    });
    expect(successor.ruleset.revision).toBe("classic-v2");
    expect(/** @type {{ rules?: unknown }} */ (successor).rules).toEqual(
      successorConfigRow("classic-v2", successor.ruleset.atlasRegionId, config).rules
    );
    // Loading generation 1 afterwards must not change the engine of the successor Run.
    await handle.loadEngineForRevision("classic-v1");
    handle.applyAction(successor, { type: "pulse" });
    expect(genTwo.applyAction).toHaveBeenCalledTimes(1);
    expect(genOne.applyAction).not.toHaveBeenCalled();
    const legacy = handle.createRun("DISPATCH-SEED", config);
    expect(/** @type {{ rules?: unknown }} */ (legacy).rules).toBeUndefined();
    handle.applyAction(legacy, { type: "pulse" });
    expect(genOne.applyAction).toHaveBeenCalledTimes(1);
    expect(genTwo.applyAction).toHaveBeenCalledTimes(1);
    expect(handle.isCorrectAnswer({ answerId: "a" }, "a", successor)).toBe(true);
    expect(genTwo.isCorrectAnswer).toHaveBeenCalledTimes(1);
    expect(genOne.isCorrectAnswer).not.toHaveBeenCalled();
    expect(handle.isCorrectAnswer({ answerId: "a" }, "b", legacy)).toBe(false);
    expect(genOne.isCorrectAnswer).toHaveBeenCalledTimes(1);
  });

  it("E0c g1 throws EngineNotLoadedError for a Run whose generation is not loaded", async () => {
    const handle = createEngineHandle({ 1: async () => loadedModule, 2: async () => generationTwoModule });
    await handle.loadEngineForRevision("classic-v2");
    const successor = handle.createRun("DISPATCH-SEED", {
      ...getLabyrinthConfig("bright-start", 1),
      ruleset: { ...getClassicRunRuleset(1), revision: "classic-v2" }
    });
    const legacyRun = engineModule.createRun("DISPATCH-SEED");
    expect(() => handle.applyAction(legacyRun, { type: "pulse" })).toThrow(EngineNotLoadedError);
    expect(() => handle.createRun("DISPATCH-SEED")).toThrow(EngineNotLoadedError);
    expect(() => handle.isCorrectAnswer({ answerId: "a" }, "a", legacyRun)).toThrow(EngineNotLoadedError);
    expect(() => handle.applyAction(successor, { type: "pulse" })).not.toThrow();
  });
});
