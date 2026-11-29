import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as espree from "espree";
import { describe, expect, it } from "vitest";
import { readRequired, shellState } from "../src/game/shell/state.js";

describe("shellState", () => {
  it("US-01.1 keeps zero top-level let bindings in src/main.js", () => {
    const mainSource = readFileSync(
      resolve(process.cwd(), "src/main.js"),
      "utf8"
    );
    const ast = espree.parse(mainSource, {
      ecmaVersion: "latest",
      sourceType: "module"
    });
    const topLevelLets = ast.body.filter(
      (node) =>
        (node.type === "VariableDeclaration" && node.kind === "let") ||
        (node.type === "ExportNamedDeclaration" &&
          node.declaration?.type === "VariableDeclaration" &&
          node.declaration.kind === "let")
    );
    expect(topLevelLets).toEqual([]);
  });

  it("US-01.2 readRequired throws on null or undefined and returns set or falsy valid values", () => {
    const prevLocator = shellState.activeRunLocator;
    const prevTrailPromise = shellState.trailCompassPromise;
    const prevLabyrinth = shellState.currentLabyrinthNumber;
    const prevFinished = shellState.runFinished;
    const prevStatus = shellState.lanternJournalStatus;
    try {
      shellState.activeRunLocator = null;
      expect(() => readRequired("activeRunLocator")).toThrow(
        /activeRunLocator.*not initialized/
      );

      shellState.trailCompassPromise = undefined;
      expect(() => readRequired("trailCompassPromise")).toThrow(
        /trailCompassPromise.*not initialized/
      );

      shellState.currentLabyrinthNumber = 0;
      shellState.runFinished = false;
      shellState.lanternJournalStatus = "";
      expect(readRequired("currentLabyrinthNumber")).toBe(0);
      expect(readRequired("runFinished")).toBe(false);
      expect(readRequired("lanternJournalStatus")).toBe("");

      const stubLocator = /** @type {typeof prevLocator} */ ({
        version: 3,
        runId: "run_1",
        pending: false,
        seed: "ASH-HOLLOW-01",
        levelId: "trail-scout",
        labyrinthNumber: 1,
        atlasRegionId: "foundation",
        rulesetRevision: "classic-v1"
      });
      shellState.activeRunLocator = stubLocator;
      expect(readRequired("activeRunLocator")).toBe(stubLocator);
    } finally {
      shellState.activeRunLocator = prevLocator;
      shellState.trailCompassPromise = prevTrailPromise;
      shellState.currentLabyrinthNumber = prevLabyrinth;
      shellState.runFinished = prevFinished;
      shellState.lanternJournalStatus = prevStatus;
    }
  });
});
