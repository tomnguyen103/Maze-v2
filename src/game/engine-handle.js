/**
 * Async handle to the Run rules engine, keyed by Run ruleset revision.
 *
 * The engine body is a lazy chunk. A caller awaits `loadEngineForRevision`
 * before it starts or replays a Run. After that, the sync wrappers below
 * (`createRun`, `applyAction`, `isCorrectAnswer`) call the loaded engine, so
 * the hot paths and the golden tests stay synchronous. A wrapper called before
 * the load throws `EngineNotLoadedError`.
 *
 * Server code does not use this module. It imports `engine-gen1` directly.
 */

/** Every known ruleset revision runs on the generation 1 engine today. */
export const ENGINE_REVISIONS = Object.freeze([
  "classic-v1",
  "echo-hush-v1",
  "windways-v1",
  "windways-v2",
  "echo-bridges-v1",
  "tide-doors-v1",
  "warden-bells-v1"
]);

/** @typedef {typeof import("./engine-gen1/game-session.js")} EngineModule */

export class EngineNotLoadedError extends Error {
  name = "EngineNotLoadedError";
  message = "The Run engine is not loaded yet.";
}

/**
 * A browser keeps a failed module URL failed for the page lifetime, so the
 * play shell retries a failed load with a page reload, not a second import.
 *
 * @param {() => Promise<EngineModule>} importEngine
 */
export function createEngineHandle(importEngine) {
  /** @type {Map<string, Promise<EngineModule>>} */
  const pending = new Map();
  /** @type {EngineModule | null} */
  let engine = null;

  return {
    /** @param {string} revision */
    loadEngineForRevision(revision) {
      if (!ENGINE_REVISIONS.includes(revision)) {
        return Promise.reject(
          new Error(`No engine is registered for Run ruleset revision "${revision}".`)
        );
      }
      let promise = pending.get(revision);
      if (!promise) {
        promise = Promise.resolve()
          .then(importEngine)
          .then((module) => (engine = module))
          .catch((error) => {
            pending.delete(revision);
            throw error;
          });
        pending.set(revision, promise);
      }
      return promise;
    },
    /** @returns {EngineModule} */
    loadedEngine() {
      if (!engine) {
        throw new EngineNotLoadedError();
      }
      return engine;
    }
  };
}

const handle = createEngineHandle(() => import("./engine-gen1/game-session.js"));

export const loadEngineForRevision = handle.loadEngineForRevision;
export const loadedEngine = handle.loadedEngine;

/** @type {EngineModule["createRun"]} */
export const createRun = (...args) => loadedEngine().createRun(...args);
/** @type {EngineModule["applyAction"]} */
export const applyAction = (...args) => loadedEngine().applyAction(...args);
/** @type {EngineModule["isCorrectAnswer"]} */
export const isCorrectAnswer = (...args) => loadedEngine().isCorrectAnswer(...args);
