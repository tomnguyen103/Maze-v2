import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createRun } from "../src/game/engine-gen2/game-session.js";
import {
  SUCCESSOR_BY_REVISION,
  SUCCESSOR_REVISIONS,
  successorRulesRow,
  twistFamily
} from "../src/game/engine-gen2/successor-table.js";

const IMPORTS_TABLE = /(?:from\s*|import\s*\(?\s*)["'][^"']*successor-table\.js["']/;
const CALLS_NORMALIZER = /\bnormalize(?:Known)?RunRuleset\b/;

/** @param {string} dir @returns {string[]} */
function sourceFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "node_modules" ? [] : sourceFiles(path);
    }
    return /\.(?:js|mjs)$/.test(entry.name) ? [path] : [];
  });
}

describe("successor table", () => {
  it("matches an import of the table and nothing else", () => {
    expect(IMPORTS_TABLE.test('import { x } from "./engine-gen2/successor-table.js";')).toBe(true);
    expect(IMPORTS_TABLE.test('const m = await import("../successor-table.js");')).toBe(true);
    expect(IMPORTS_TABLE.test('import { x } from "./run-ruleset.js";')).toBe(false);
  });

  it("stays out of the normalizer modules", () => {
    const ruleset = readFileSync("src/game/run-ruleset.js", "utf8");
    expect(ruleset).not.toMatch(new RegExp(SUCCESSOR_REVISIONS.join("|")));
    expect(IMPORTS_TABLE.test(ruleset)).toBe(false);
    for (const file of ["src", "server", "shared"].flatMap(sourceFiles)) {
      const source = readFileSync(file, "utf8");
      if (CALLS_NORMALIZER.test(source)) {
        expect(IMPORTS_TABLE.test(source), file).toBe(false);
      }
    }
  });

  it.each([
    ["classic-v1", "none"],
    ["echo-hush-v1", "echo-hush"],
    ["windways-v1", "windways"],
    ["windways-v2", "windways"],
    ["echo-bridges-v1", "echo-bridges"],
    ["tide-doors-v1", "tide-doors"],
    ["warden-bells-v1", "warden-bells"],
    ["classic-v2", "none"],
    ["echo-hush-v2", "echo-hush"],
    ["windways-v3", "windways"],
    ["echo-bridges-v2", "echo-bridges"],
    ["tide-doors-v2", "tide-doors"],
    ["warden-bells-v2", "warden-bells"]
  ])("gives the family of %s", (revision, family) => {
    expect(twistFamily(revision)).toBe(family);
  });

  it("returns null for an unknown id", () => {
    expect(twistFamily("nope-v1")).toBeNull();
    expect(twistFamily("toString")).toBeNull();
  });

  it("keeps the family across each successor pair", () => {
    for (const [current, successor] of Object.entries(SUCCESSOR_BY_REVISION)) {
      expect(twistFamily(successor), current).toBe(twistFamily(current));
    }
  });

  it.each(SUCCESSOR_REVISIONS)("builds a row that generation 2 accepts for %s", (revision) => {
    const row = successorRulesRow(revision, "bright-start", 5);
    expect(row.ruleset.revision).toBe(revision);
    expect(() => createRun("SUCCESSOR-SEED", row)).not.toThrow();
  });

  it("rejects an unknown successor id", () => {
    expect(() => successorRulesRow("echo-hush-v1", "bright-start", 1)).toThrow();
  });

  it("refuses a twisted successor with no level, but builds classic-v2 without one", () => {
    expect(() => successorRulesRow("tide-doors-v2", undefined, 5)).toThrow("needs a level");
    expect(successorRulesRow("classic-v2", undefined, 5).ruleset.revision).toBe("classic-v2");
  });
});
