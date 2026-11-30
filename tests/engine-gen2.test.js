import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/game-session.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import { offlineReplayConfigFor } from "../server/run-replay.js";
import {
  FIXTURE_DIR,
  GOLDEN_QUESTION,
  goldenRuleset,
  hashRunState
} from "../scripts/generate-golden-run-logs.mjs";

const GEN1_DIR = resolve(fileURLToPath(new URL("../src/game/engine-gen1/", import.meta.url)));
const GEN2_DIR = resolve(fileURLToPath(new URL("../src/game/engine-gen2/", import.meta.url)));
const GENERATION_FILES = ["game-session.js", "helpers.js"];

// Matches `import x from "…"`, `import "…"`, `import("…")`, the re-export
// `export … from "…"`, and the JSDoc `@typedef {import("…")}` form. A block
// comment or a line comment can come before the specifier. Group 1 or group 2 holds the specifier.
const GAP = String.raw`(?:\s|/\*[\s\S]*?\*/|//[^\n]*)*`;
const IMPORT_SPECIFIER = new RegExp(
  String.raw`\bimport${GAP}\(?${GAP}["']([^"']+)["']|\bfrom${GAP}["']([^"']+)["']`,
  "g"
);

/**
 * @param {string} source
 * @param {string} fileDir Directory that holds the file, so relative specifiers resolve from it.
 * @returns {string[]} Every specifier that resolves into the generation 1 engine.
 */
function generationOneSpecifiers(source, fileDir) {
  const found = [];
  for (const match of source.matchAll(IMPORT_SPECIFIER)) {
    const specifier = match[1] ?? match[2];
    if (!specifier.startsWith(".")) continue;
    const target = resolve(fileDir, specifier);
    if (target.startsWith(GEN1_DIR + sep)) found.push(specifier);
  }
  return found;
}

/** @returns {string[]} Every `.js` file path under the generation 2 directory. */
function generationTwoSources() {
  return readdirSync(GEN2_DIR, { recursive: true })
    .map(String)
    .filter((name) => name.endsWith(".js"))
    .map((name) => join(GEN2_DIR, name));
}

/** @param {{ logVersion: number, levelId: string, labyrinthNumber: number, revision: string }} golden */
function trustedConfig(golden) {
  return golden.logVersion === 1
    ? {
        ...getLabyrinthConfig(golden.levelId, golden.labyrinthNumber),
        ruleset: goldenRuleset(golden.revision, golden.labyrinthNumber)
      }
    : offlineReplayConfigFor(golden.levelId, golden.labyrinthNumber, golden.revision);
}

/**
 * @param {Record<string, unknown>} entry
 * @returns {Parameters<typeof applyAction>[1]}
 */
function replayAction(entry) {
  switch (entry.type) {
    case "move":
      return { type: "move", direction: /** @type {"up" | "right" | "down" | "left"} */ (entry.direction) };
    case "answer-question":
      return { type: "answer-question", answerId: /** @type {string} */ (entry.answerId ?? entry.optionId) };
    default:
      return /** @type {Parameters<typeof applyAction>[1]} */ ({ type: entry.type });
  }
}

/**
 * Replays a golden log with the generation 2 engine and returns the Run after
 * each action. The steps mirror the server verifier: a tick for each elapsed
 * delta, and the trusted Question provided before a Challenge answer.
 *
 * @param {{ seed: string, log: { actions: Record<string, unknown>[] } } & Parameters<typeof trustedConfig>[0]} golden
 */
function replayOnGenerationTwo(golden) {
  let run = createRun(golden.seed, trustedConfig(golden));
  let elapsedMs = 0;
  const states = [];
  for (const entry of golden.log.actions) {
    const deltaMs = /** @type {number} */ (entry.elapsedMs) - elapsedMs;
    if (deltaMs > 0) run = applyAction(run, { type: "tick", deltaMs });
    elapsedMs = /** @type {number} */ (entry.elapsedMs);
    if (run.status === "challenge" && !run.challenge?.question) {
      run = applyAction(run, { type: "provide-question", question: GOLDEN_QUESTION });
    }
    run = applyAction(run, replayAction(entry));
    states.push(run);
  }
  return states;
}

describe("E0d1 engine generation 2", () => {
  it("E0d1 generation 2 is a byte-equal copy of generation 1", () => {
    for (const name of GENERATION_FILES) {
      const generationOne = readFileSync(join(GEN1_DIR, name));
      const generationTwo = readFileSync(join(GEN2_DIR, name));
      expect(generationTwo.equals(generationOne), name).toBe(true);
    }
  });

  it("E0d1 no generation 2 file imports a generation 1 file", () => {
    for (const file of generationTwoSources()) {
      const source = readFileSync(file, "utf8");
      expect(generationOneSpecifiers(source, dirname(file)), file).toEqual([]);
    }
    // The scanner must catch a fabricated import, or the check above passes by accident.
    expect(
      generationOneSpecifiers(
        [
          'import { x } from "../engine-gen1/helpers.js";',
          'export { positionKey } from /* shared helper */ "../engine-gen1/helpers.js";',
          'export * as engine from"../engine-gen1/game-session.js";',
          'const lazy = import(/* chunk */ "../engine-gen1/game-session.js");',
          'export { samePosition } from // shared helper\n  "../engine-gen1/helpers.js";'
        ].join("\n"),
        GEN2_DIR
      )
    ).toEqual([
      "../engine-gen1/helpers.js",
      "../engine-gen1/helpers.js",
      "../engine-gen1/game-session.js",
      "../engine-gen1/game-session.js",
      "../engine-gen1/helpers.js"
    ]);
  });

  it("E0d1 generation 2 replays each golden log to the equal state hash", () => {
    const files = readdirSync(FIXTURE_DIR).filter((file) => file.endsWith(".json")).sort();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const golden = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8"));
      const states = replayOnGenerationTwo(golden);
      expect(states, golden.name).toHaveLength(golden.log.actions.length);
      for (const checkpoint of golden.checkpoints) {
        expect(hashRunState(states[checkpoint.at - 1]).hash, `${golden.name} action ${checkpoint.at}`).toBe(
          checkpoint.hash
        );
      }
      expect(hashRunState(states[states.length - 1]).hash, `${golden.name} end`).toBe(
        golden.checkpoints[golden.checkpoints.length - 1].hash
      );
    }
  });
});
