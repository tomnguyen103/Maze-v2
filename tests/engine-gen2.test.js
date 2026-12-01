import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/game-session.js";
import { parityConfig, parityRules } from "./helpers/engine-parity-rules.js";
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

// The successor table lives beside these two files and names revisions by design.
const REVISION_FREE_FILES = GENERATION_FILES.map((name) => join(GEN2_DIR, name));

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
 * The generation 1 Fog: the radius-2 diamond around a tile, with no wall test.
 *
 * @param {number[][]} labyrinth
 * @param {{ row: number, col: number }} center
 */
function diamondKeys(labyrinth, center) {
  const keys = [];
  for (let row = center.row - 2; row <= center.row + 2; row += 1) {
    for (let col = center.col - 2; col <= center.col + 2; col += 1) {
      if (labyrinth[row]?.[col] !== undefined && Math.abs(row - center.row) + Math.abs(col - center.col) <= 2) {
        keys.push(`${row},${col}`);
      }
    }
  }
  return keys;
}

/**
 * Replays a golden log with the generation 2 engine and returns the Run after
 * each action. The steps mirror the server verifier: a tick for each elapsed
 * delta, and the trusted Question provided before a Challenge answer.
 * Rule 1 (E1) changes the generation 2 Fog on purpose, so each returned state
 * carries the generation 1 diamond in `revealed` for the hash comparison.
 *
 * @param {{ seed: string, log: { actions: Record<string, unknown>[] } } & Parameters<typeof trustedConfig>[0]} golden
 */
function replayOnGenerationTwo(golden) {
  // Rule 7 and the refused bump (E4) change the Tide phase and the Gate bump on
  // purpose. A period of 1 gives the generation 1 toggle, and `bumps` adds back
  // the Move that the generation 1 Gate bump counted.
  let run = createRun(golden.seed, parityConfig(trustedConfig(golden)));
  if (run.tidePeriod) {
    run = { ...run, tidePeriod: 1, tideOffset: 0, tideDoors: run.tideDoors.map((door) => ({ ...door, open: true })) };
  }
  let bumps = 0;
  let elapsedMs = 0;
  const diamond = new Set(diamondKeys(run.labyrinth, run.explorer));
  const states = [];
  for (const entry of golden.log.actions) {
    const deltaMs = /** @type {number} */ (entry.elapsedMs) - elapsedMs;
    if (deltaMs > 0) run = applyAction(run, { type: "tick", deltaMs });
    elapsedMs = /** @type {number} */ (entry.elapsedMs);
    if (run.status === "challenge" && !run.challenge?.question) {
      run = applyAction(run, { type: "provide-question", question: GOLDEN_QUESTION });
    }
    const before = run;
    run = applyAction(run, replayAction(entry));
    if (run.event.type === "gate-warden-challenge" && before.status !== "challenge") {
      bumps += 1;
      // The generation 1 bump also flipped the Tide phase.
      if (run.tidePeriod) {
        run = { ...run, tideOffset: /** @type {number} */ (run.tideOffset) + 1, tideDoors: run.tideDoors.map((door) => ({ ...door, open: !door.open })) };
      }
    }
    for (const key of diamondKeys(run.labyrinth, run.explorer)) diamond.add(key);
    const state = { ...run };
    delete state.tidePeriod;
    delete state.tideOffset;
    states.push({
      ...state,
      moves: run.moves + bumps,
      ...(run.event.type === "gate-warden-challenge" && entry.type === "move"
        ? { lastDirection: /** @type {any} */ (entry.direction) }
        : {}),
      revealed: [...diamond]
    });
  }
  return states;
}

describe("E0d1 engine generation 2", () => {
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

  it("E0d2 generation 2 with the parity row replays each golden log to the equal state hash", () => {
    const files = readdirSync(FIXTURE_DIR).filter((file) => file.endsWith(".json")).sort();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const golden = JSON.parse(readFileSync(join(FIXTURE_DIR, file), "utf8"));
      // Rule 6 (E4) makes a Windway directional on purpose, so a generation 1
      // Windway log cannot replay here. The E4 tests cover the new rule.
      if (golden.revision.startsWith("windways-")) continue;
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

// Each pattern names one way a generation 2 file could branch on a revision.
const REVISION_BRANCH_PATTERNS = [
  /\b(classic|echo-hush|windways|echo-bridges|tide-doors|warden-bells)-v\d+\b/,
  /\b(isWindwaysRevision|CLASSIC_RULESET_REVISION|normalizeKnownRunRuleset)\b|run-ruleset\.js/,
  /\.revision\b/
];

/**
 * @param {string} source
 * @returns {number} How many revision-branch patterns the source matches.
 */
function revisionBranchHits(source) {
  return REVISION_BRANCH_PATTERNS.filter((pattern) => pattern.test(source)).length;
}

describe("E0d2 generation 2 reads its rules from the config row", () => {
  it("E0d2 no generation 2 engine file branches on a revision", () => {
    for (const file of REVISION_FREE_FILES) {
      expect(revisionBranchHits(readFileSync(file, "utf8")), file).toBe(0);
    }
    // The scanner must catch each form, or the check above passes by accident.
    const fabricated = [
      'const a = "windways-v1";',
      'import { isWindwaysRevision } from "../run-ruleset.js";',
      "const b = run.ruleset.revision;"
    ];
    expect(fabricated.map(revisionBranchHits)).toEqual([1, 1, 1]);
    expect(revisionBranchHits(fabricated.join("\n"))).toBe(3);
  });

  const base = () => /** @type {any} */ ({
    ...getLabyrinthConfig("trail-scout", 5),
    ruleset: { atlasRegionId: "developing", revision: "windways-v2", label: "Windways" },
    rules: parityRules("windways-v2")
  });

  it.each([
    ["a missing row", undefined],
    ["a non-object row", "windways"],
    ["a missing twistCounts", { ...parityRules("classic-v1"), twistCounts: undefined }],
    ["a negative count", { ...parityRules("classic-v1"), twistCounts: { windways: -1, tideDoors: 2, signalBells: 2 } }],
    ["a fractional count", { ...parityRules("classic-v1"), twistCounts: { windways: 2, tideDoors: 1.5, signalBells: 2 } }],
    ["a zero hunt distance", { ...parityRules("classic-v1"), huntDistance: 0 }],
    ["a zero Windway count", { ...parityRules("windways-v2"), twistCounts: { windways: 0, tideDoors: 2, signalBells: 2 } }],
    ["a zero Tide Door count", { ...parityRules("tide-doors-v1"), twistCounts: { windways: 2, tideDoors: 0, signalBells: 2 } }],
    ["a fractional hunt distance", { ...parityRules("classic-v1"), huntDistance: 2.5 }],
    ["an unknown twist", { ...parityRules("classic-v1"), twist: "fog" }],
    ["an unknown Windway acceptor", { ...parityRules("windways-v2"), windwayAcceptor: "strict" }],
    ["a twist inside an array", { ...parityRules("tide-doors-v1"), twist: ["tide-doors"] }],
    ["a Windway acceptor inside an array", { ...parityRules("windways-v1"), windwayAcceptor: ["legacy"] }],
    ["a hunt distance as a string", { ...parityRules("classic-v1"), huntDistance: "7" }],
    ["a hunt distance as a boolean", { ...parityRules("classic-v1"), huntDistance: true }]
  ])("E0d2 refuses %s", (_name, /** @type {any} */ rules) => {
    expect(() => createRun("RULES-1", { ...base(), rules })).toThrow("Run rules row is invalid.");
  });

  it("E0d2 refuses a missing or malformed ruleset identity", () => {
    const withoutRuleset = base();
    delete withoutRuleset.ruleset;
    expect(() => createRun("RULES-1", withoutRuleset)).toThrow("Run rules row is invalid.");
    expect(() =>
      createRun("RULES-1", { ...base(), ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    ).toThrow("Run rules row is invalid.");
  });

  it("E0d2 keeps only the known rules fields", () => {
    const run = createRun("RULES-1", { ...base(), rules: { ...parityRules("windways-v2"), extra: "drop me" } });
    expect(run.rules).toEqual(parityRules("windways-v2"));
  });

  it("E0d2 places the twist the row names, not the twist the revision implies", () => {
    const config = (/** @type {any} */ rules) => ({
      ...getLabyrinthConfig("trail-scout", 5),
      ruleset: { atlasRegionId: "foundation", revision: "classic-v1", label: "Classic Rules" },
      rules
    });
    const withDoors = createRun("ROW-TWIST-1", config({ ...parityRules("classic-v1"), twist: "tide-doors" }));
    const without = createRun("ROW-TWIST-1", config(parityRules("classic-v1")));
    expect(withDoors.tideDoors.length).toBeGreaterThan(0);
    expect(without.tideDoors).toEqual([]);
  });

  it("E0d2 stores the rules row on the Run and keeps it through Restart", () => {
    const run = createRun("RULES-1", base());
    expect(run.rules).toEqual(parityRules("windways-v2"));
    expect(applyAction(run, { type: "restart" }).rules).toEqual(run.rules);
  });

  it("E0d2 R-32 huntDistance sets how near a Warden hunts", () => {
    // Search a seed where a Warden sits at path distance 2 from the Explorer.
    const withHunt = (/** @type {number} */ huntDistance) => (/** @type {string} */ seed) =>
      createRun(seed, {
        ...getLabyrinthConfig("trail-scout", 1),
        ruleset: { atlasRegionId: "foundation", revision: "classic-v1", label: "Classic Rules" },
        rules: { ...parityRules("classic-v1"), huntDistance }
      });
    let found = 0;
    for (let n = 0; n < 400 && found < 1; n += 1) {
      const seed = `HUNT-${n}`;
      const far = withHunt(1)(seed);
      const near = withHunt(7)(seed);
      // Take one Move that keeps the Explorer within 2..7 of a Warden, then compare modes.
      for (const direction of /** @type {const} */ (["up", "right", "down", "left"])) {
        const a = applyAction(far, { type: "move", direction });
        const b = applyAction(near, { type: "move", direction });
        if (a.moves === 1 && a.wardens.some((w) => w.mode === "patrol") && b.wardens.some((w) => w.mode === "hunt")) {
          expect(a.wardens.every((w) => w.mode !== "hunt")).toBe(true);
          found += 1;
          break;
        }
      }
    }
    expect(found).toBe(1);
  });
});
