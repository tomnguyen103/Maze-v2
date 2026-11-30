/**
 * Async handle to the Run rules engine, keyed by Run ruleset revision.
 *
 * The engine body is a lazy chunk, one per generation. A caller awaits
 * `loadEngineForRevision` before it starts or replays a Run. After that, the
 * sync wrappers below (`createRun`, `applyAction`, `isCorrectAnswer`) call the
 * engine of the Run's own ruleset revision, so the hot paths and the golden
 * tests stay synchronous, and a Run keeps its engine while another generation
 * loads. A wrapper for a generation that is not loaded throws
 * `EngineNotLoadedError`.
 *
 * Server code does not use this module. It imports the engines directly.
 */
import { CLASSIC_RULESET_REVISION } from "./run-ruleset.js";
import { SUCCESSOR_BY_REVISION, SUCCESSOR_REVISIONS } from "./engine-gen2/successor-revisions.js";

/** Every generation 1 revision has a successor, so the successor map keys list generation 1. */
const GENERATION_ONE_REVISIONS = Object.keys(SUCCESSOR_BY_REVISION);

/** Every known ruleset revision, generation 1 first. */
export const ENGINE_REVISIONS = Object.freeze([...GENERATION_ONE_REVISIONS, ...SUCCESSOR_REVISIONS]);

/** The engine generation that runs each revision. */
export const ENGINE_GENERATION_BY_REVISION = Object.freeze(
  Object.fromEntries(ENGINE_REVISIONS.map((revision, index) => [revision, index < GENERATION_ONE_REVISIONS.length ? 1 : 2]))
);

/**
 * The shape both generations share, written with method syntax so a generation
 * 2 Run, which adds a rules row, still fits.
 *
 * @typedef {typeof import("./engine-gen1/game-session.js")} GenerationOneModule
 * @typedef {{
 *   createRun(seed: string, config?: Parameters<GenerationOneModule["createRun"]>[1]): ReturnType<GenerationOneModule["createRun"]>,
 *   applyAction(run: ReturnType<GenerationOneModule["createRun"]>, action: Parameters<GenerationOneModule["applyAction"]>[1]): ReturnType<GenerationOneModule["applyAction"]>,
 *   isCorrectAnswer(question: Parameters<GenerationOneModule["isCorrectAnswer"]>[0], answerId: unknown): boolean
 * }} EngineModule
 */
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
  for (const generation of Object.values(generationByRevision)) {
    if (typeof importers[generation] !== "function") {
      throw new Error(`No importer for generation ${generation}.`);
    }
  }
  /** One import per generation; a failed import is dropped so a later call can try again. */
  /** @type {Map<number, Promise<EngineModule>>} */
  const pending = new Map();
  /** Each loaded generation stays loaded, so a Run never switches engine. */
  /** @type {Map<number, EngineModule>} */
  const loaded = new Map();

  /**
   * The engine of a Run, or of a Run config. A holder with no ruleset is Classic Rules, as in generation 1.
   *
   * @param {{ ruleset?: { revision: string } } | undefined} holder
   */
  function engineFor(holder) {
    const engine = loaded.get(generationByRevision[holder?.ruleset?.revision ?? CLASSIC_RULESET_REVISION]);
    if (!engine) {
      throw new EngineNotLoadedError();
    }
    return engine;
  }

  return {
    /** @param {string} revision */
    loadEngineForRevision(revision) {
      if (!Object.hasOwn(generationByRevision, revision)) {
        return Promise.reject(
          new Error(`No engine for revision "${revision}".`)
        );
      }
      const generation = generationByRevision[revision];
      let promise = pending.get(generation);
      if (!promise) {
        promise = Promise.resolve()
          .then(importers[generation])
          .then((module) => {
            loaded.set(generation, module);
            return module;
          })
          .catch((error) => {
            pending.delete(generation);
            throw error;
          });
        pending.set(generation, promise);
      }
      return promise;
    },
    /** @type {EngineModule["createRun"]} */
    createRun: (seed, config) => engineFor(config).createRun(seed, config),
    /** @type {EngineModule["applyAction"]} */
    applyAction: (run, action) => engineFor(run).applyAction(run, action),
    /**
     * The check is the same on every generation. A caller that holds the Run
     * passes it, so the engine of the Run answers.
     *
     * @param {Parameters<EngineModule["isCorrectAnswer"]>[0]} question
     * @param {unknown} answerId
     * @param {{ ruleset?: { revision: string } }} [run]
     */
    isCorrectAnswer: (question, answerId, run) => engineFor(run).isCorrectAnswer(question, answerId)
  };
}

const handle = createEngineHandle({
  1: () => import("./engine-gen1/game-session.js"),
  2: () => import("./engine-gen2/entry.js")
});

export const loadEngineForRevision = handle.loadEngineForRevision;
export const createRun = handle.createRun;
export const applyAction = handle.applyAction;
export const isCorrectAnswer = handle.isCorrectAnswer;
