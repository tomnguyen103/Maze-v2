// The sync engine wrappers need a loaded engine, and many shell tests call
// `vi.resetModules()`, which drops a handle that loaded once. This mock keeps
// the engine loaded for every module graph. tests/engine-handle.test.js
// unmocks it to test the real handle.
import { vi } from "vitest";

vi.mock("../src/game/engine-handle.js", async (importOriginal) => {
  const actual = /** @type {Record<string, unknown>} */ (await importOriginal());
  const engine = await import("../src/game/engine-gen1/game-session.js");
  return {
    ...actual,
    // vi.fn so a test can assert which revision each path loads, and when.
    loadEngineForRevision: vi.fn(async () => engine),
    createRun: vi.fn(engine.createRun),
    applyAction: engine.applyAction,
    isCorrectAnswer: engine.isCorrectAnswer
  };
});
