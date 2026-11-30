import { describe, expect, it, vi } from "vitest";

vi.unmock("../src/game/engine-handle.js");
import {
  ENGINE_GENERATION_BY_REVISION,
  ENGINE_REVISIONS,
  EngineNotLoadedError,
  createEngineHandle
} from "../src/game/engine-handle.js";
import * as engineModule from "../src/game/engine-gen1/game-session.js";
import { getClassicRunRuleset, getQuestRunRuleset } from "../src/game/run-ruleset.js";

const loadedModule = /** @type {typeof engineModule} */ (engineModule);

describe("engine handle", () => {
  it("US-01.4 caches one import per generation", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle({ 1: importFirst });
    const first = handle.loadEngineForRevision("classic-v1");
    const second = handle.loadEngineForRevision("windways-v1");
    expect(await first).toBe(loadedModule);
    expect(await second).toBe(loadedModule);
    expect(importFirst).toHaveBeenCalledTimes(1);
  });

  it("E0d1 loads the engine of the latest call when a Run switches generation and back", async () => {
    const genOne = /** @type {typeof engineModule} */ ({ ...loadedModule });
    const genTwo = /** @type {typeof engineModule} */ ({ ...loadedModule });
    const handle = createEngineHandle(
      { 1: async () => genOne, 2: async () => genTwo },
      { ...ENGINE_GENERATION_BY_REVISION, "warden-bells-v1": 2 }
    );
    await handle.loadEngineForRevision("classic-v1");
    expect(handle.loadedEngine()).toBe(genOne);
    await handle.loadEngineForRevision("warden-bells-v1");
    expect(handle.loadedEngine()).toBe(genTwo);
    await handle.loadEngineForRevision("classic-v1");
    expect(handle.loadedEngine()).toBe(genOne);
    const concurrentTwo = handle.loadEngineForRevision("warden-bells-v1");
    const concurrentOne = handle.loadEngineForRevision("classic-v1");
    await Promise.all([concurrentOne, concurrentTwo]);
    expect(handle.loadedEngine()).toBe(genOne);
  });

  it("E0d1 keeps the latest call's engine when an older import settles last", async () => {
    const genOne = /** @type {typeof engineModule} */ ({ ...loadedModule });
    const genTwo = /** @type {typeof engineModule} */ ({ ...loadedModule });
    /** @type {(module: typeof engineModule) => void} */
    let resolveGenTwo = () => {};
    /** @type {Promise<typeof engineModule>} */
    const genTwoImport = new Promise((resolve) => {
      resolveGenTwo = resolve;
    });
    const handle = createEngineHandle(
      { 1: async () => genOne, 2: () => genTwoImport },
      { ...ENGINE_GENERATION_BY_REVISION, "warden-bells-v1": 2 }
    );
    const older = handle.loadEngineForRevision("warden-bells-v1");
    await handle.loadEngineForRevision("classic-v1");
    expect(handle.loadedEngine()).toBe(genOne);
    resolveGenTwo(genTwo);
    await older;
    expect(handle.loadedEngine()).toBe(genOne);
  });

  it("E0d1 refuses a revision map that names a generation with no importer", () => {
    expect(() =>
      createEngineHandle({ 1: async () => loadedModule }, { ...ENGINE_GENERATION_BY_REVISION, "classic-v1": 2 })
    ).toThrow('Run ruleset revision "classic-v1" maps to engine generation 2, which has no importer.');
  });

  it("E0d1 maps no revision to generation 2 yet", () => {
    expect(Object.values(ENGINE_GENERATION_BY_REVISION).every((generation) => generation === 1)).toBe(true);
    expect(Object.keys(ENGINE_GENERATION_BY_REVISION).sort()).toEqual([...ENGINE_REVISIONS].sort());
  });

  it("US-01.4 drops a rejected entry so the next load imports again", async () => {
    const importFirst = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(loadedModule);
    const handle = createEngineHandle({ 1: importFirst });
    await expect(handle.loadEngineForRevision("classic-v1")).rejects.toThrow("network");
    expect(() => handle.loadedEngine()).toThrow(EngineNotLoadedError);
    expect(await handle.loadEngineForRevision("classic-v1")).toBe(loadedModule);
    expect(handle.loadedEngine()).toBe(loadedModule);
    expect(importFirst).toHaveBeenCalledTimes(2);
  });

  it("US-01.4 rejects an unknown revision without importing", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle({ 1: importFirst });
    await expect(handle.loadEngineForRevision("nope-v9")).rejects.toThrow(
      'No engine is registered for Run ruleset revision "nope-v9".'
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
});
