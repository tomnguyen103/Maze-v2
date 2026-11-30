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

/**
 * The engine generation that runs each revision. Generation 2 has no revision
 * yet: no entry maps to 2 until a successor revision arrives in a later slice.
 */
export const ENGINE_GENERATION_BY_REVISION = Object.freeze(
  Object.fromEntries(ENGINE_REVISIONS.map((revision) => [revision, 1]))
);

/** @typedef {typeof import("./engine-gen1/game-session.js")} EngineModule */
/** @typedef {Record<number, () => Promise<EngineModule>>} EngineImporters */

export class EngineNotLoadedError extends Error {
  name = "EngineNotLoadedError";
  message = "The Run engine is not loaded yet.";
}

/**
 * A browser keeps a failed module URL failed for the page lifetime, so the
 * play shell retries a failed load with a page reload, not a second import.
 *
 * @param {EngineImporters} importers Each engine generation's dynamic import, keyed by generation.
 * @param {Record<string, number>} [generationByRevision] Defaults to ENGINE_GENERATION_BY_REVISION.
 */
export function createEngineHandle(importers, generationByRevision = ENGINE_GENERATION_BY_REVISION) {
  for (const revision of ENGINE_REVISIONS) {
    const generation = generationByRevision[revision];
    if (typeof importers[generation] !== "function") {
      throw new Error(`Run ruleset revision "${revision}" maps to engine generation ${generation}, which has no importer.`);
    }
  }
  /** One import per generation; a failed import is dropped so a later call can try again. */
  /** @type {Map<number, Promise<EngineModule>>} */
  const pending = new Map();
  /** @type {EngineModule | null} */
  let engine = null;
  /** The latest load call wins the engine slot, so a Run never runs on a stale generation. */
  let latestCall = 0;

  return {
    /** @param {string} revision */
    loadEngineForRevision(revision) {
      if (!ENGINE_REVISIONS.includes(revision)) {
        return Promise.reject(
          new Error(`No engine is registered for Run ruleset revision "${revision}".`)
        );
      }
      const generation = generationByRevision[revision];
      let promise = pending.get(generation);
      if (!promise) {
        promise = Promise.resolve()
          .then(() => importers[generation]())
          .catch((error) => {
            pending.delete(generation);
            throw error;
          });
        pending.set(generation, promise);
      }
      const call = ++latestCall;
      return promise.then((module) => {
        if (call === latestCall) {
          engine = module;
        }
        return module;
      });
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

const handle = createEngineHandle({
  1: () => import("./engine-gen1/game-session.js"),
  // shortcut: generation 2 takes a rules row that EngineModule callers do not pass yet; E0c maps the first revision to generation 2, gives callers the row, and replaces this cast.
  2: () => /** @type {Promise<EngineModule>} */ (/** @type {unknown} */ (import("./engine-gen2/game-session.js")))
});

export const loadEngineForRevision = handle.loadEngineForRevision;
export const loadedEngine = handle.loadedEngine;

/** @type {EngineModule["createRun"]} */
export const createRun = (...args) => loadedEngine().createRun(...args);
/** @type {EngineModule["applyAction"]} */
export const applyAction = (...args) => loadedEngine().applyAction(...args);
/** @type {EngineModule["isCorrectAnswer"]} */
export const isCorrectAnswer = (...args) => loadedEngine().isCorrectAnswer(...args);
