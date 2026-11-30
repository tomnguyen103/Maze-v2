import { describe, expect, it, vi } from "vitest";

vi.unmock("../src/game/engine-handle.js");
import {
  ENGINE_REVISIONS,
  EngineNotLoadedError,
  createEngineHandle
} from "../src/game/engine-handle.js";
import * as engineModule from "../src/game/engine-gen1/game-session.js";
import { getClassicRunRuleset, getQuestRunRuleset } from "../src/game/run-ruleset.js";

const loadedModule = /** @type {typeof engineModule} */ (engineModule);

describe("engine handle", () => {
  it("US-01.4 caches one import per revision", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle(importFirst);
    const first = handle.loadEngineForRevision("classic-v1");
    const second = handle.loadEngineForRevision("classic-v1");
    expect(second).toBe(first);
    expect(await first).toBe(loadedModule);
    expect(importFirst).toHaveBeenCalledTimes(1);
  });

  it("US-01.4 drops a rejected entry and retries on the retry import", async () => {
    const importFirst = vi.fn(async () => {
      throw new Error("network");
    });
    const importRetry = vi.fn(async () => loadedModule);
    const handle = createEngineHandle(importFirst, importRetry);
    await expect(handle.loadEngineForRevision("classic-v1")).rejects.toThrow("network");
    expect(() => handle.loadedEngine()).toThrow(EngineNotLoadedError);
    expect(await handle.loadEngineForRevision("classic-v1")).toBe(loadedModule);
    expect(handle.loadedEngine()).toBe(loadedModule);
    expect(importFirst).toHaveBeenCalledTimes(1);
    expect(importRetry).toHaveBeenCalledTimes(1);
  });

  it("US-01.4 rejects an unknown revision without importing", async () => {
    const importFirst = vi.fn(async () => loadedModule);
    const handle = createEngineHandle(importFirst);
    await expect(handle.loadEngineForRevision("nope-v9")).rejects.toThrow(
      'No engine is registered for Run ruleset revision "nope-v9".'
    );
    expect(importFirst).not.toHaveBeenCalled();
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
