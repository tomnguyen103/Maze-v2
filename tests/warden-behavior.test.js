import { describe, expect, it } from "vitest";
import { applyAction, createRun } from "../src/game/game-session.js";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../src/questions/quest-levels.js";
import {
  answer,
  cases,
  planWithoutWardens,
  runWardenCases,
  withoutWardens
} from "./sweep/warden-helpers.js";

/** @typedef {{ type: "move", direction: import("../src/game/game-session.js").Direction } | { type: "pulse" }} PlanStep */

// Gate sample: every 7th case, 2 Runs each. A stride coprime to the 5 Quest
// levels rotates through every level. `npm run sweep` plays all 50 cases per
// ruleset (tests/sweep/warden-behavior.sweep.test.js).
const SAMPLE_STRIDE = 7;

describe("Warden behavior harness", () => {
  it.each([
    ["Quest", getQuestRunRuleset],
    ["Classic", getClassicRunRuleset]
  ])(
    "%s Runs: live Wardens keep every rule and never stop a correct Explorer",
    (_name, rulesetFor) => {
      const { failures, totals } = runWardenCases(
        cases(rulesetFor).filter((_case, at) => at % SAMPLE_STRIDE === 0)
      );
      expect(failures).toEqual([]);
      // The harness must exercise both Challenge kinds to prove anything.
      expect(totals.boardChallenges).toBeGreaterThan(0);
      expect(totals.gateRuns).toBeGreaterThan(0);
      expect(totals.gateChallenges).toBe(totals.gateRuns);
    },
    120_000
  );

  it("a Gate Warden holds the open Gate until its Challenge is won", () => {
    const start = createRun("WARDEN-GATE-8", {
      ...getLabyrinthConfig("bright-start", 8),
      ruleset: getQuestRunRuleset(8)
    });
    expect(start.gateWarden?.defeated).toBe(false);
    expect(start.gate.sealed).toBe(true);
    const plan = planWithoutWardens(start);
    expect(plan).not.toBeNull();
    let run = withoutWardens(start);
    for (const step of /** @type {PlanStep[]} */ (plan)) {
      run = applyAction(run, step);
      if (run.status === "challenge") break;
    }
    expect(run.status).toBe("challenge");
    expect(run.challenge?.kind).toBe("gate-warden");
    expect(run.gate.open).toBe(true);
    // The Explorer waits beside the Gate, not on it.
    expect(run.explorer.row === run.gate.row && run.explorer.col === run.gate.col).toBe(false);

    const resolved = answer(run, "a");
    expect(resolved.gate.sealed).toBe(false);
    expect(resolved.status).toBe("active");
    const lastStep = /** @type {PlanStep[]} */ (plan).at(-1);
    expect(applyAction(resolved, /** @type {PlanStep} */ (lastStep)).status).toBe("won");
  });
});
