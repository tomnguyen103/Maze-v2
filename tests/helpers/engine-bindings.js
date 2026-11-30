import * as gen1 from "../../src/game/engine-gen1/game-session.js";
import { normalizeSeed } from "../../src/game/engine-gen1/helpers.js";
import * as gen2 from "../../src/game/engine-gen2/game-session.js";
import { parityConfig } from "./engine-parity-rules.js";

/**
 * Engine bindings for `describe.each`. Generation 2 receives the parity row,
 * so each test body stays the same on both engines. Generation 2 refuses a
 * seed outside the stored pattern, so the binding gives it the generation 1
 * canonical seed, which names the same Labyrinth. E0e deletes this file.
 */
/** @type {{ name: string, createRun: typeof gen1.createRun, applyAction: typeof gen1.applyAction }[]} */
export const ENGINES = [
  { name: "generation 1", createRun: gen1.createRun, applyAction: gen1.applyAction },
  {
    name: "generation 2",
    /** @type {typeof gen1.createRun} */
    createRun: (seed, config) => gen2.createRun(normalizeSeed(seed), parityConfig(config)),
    // The two engines share one test-facing shape; gen2 additionally keeps a rules row.
    applyAction: /** @type {typeof gen1.applyAction} */ (/** @type {unknown} */ (gen2.applyAction))
  }
];
