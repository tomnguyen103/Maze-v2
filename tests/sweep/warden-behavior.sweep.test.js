import { describe, expect, it } from "vitest";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../../src/game/run-ruleset.js";
import { cases, runWardenCases } from "./warden-helpers.js";

// Every case, 2 Runs each. The gate runs a sample (tests/warden-behavior.test.js).
describe("Warden behavior sweep", () => {
  it.each([
    ["Quest", getQuestRunRuleset],
    ["Classic", getClassicRunRuleset]
  ])(
    "%s Runs: live Wardens keep every rule and never stop a correct Explorer",
    (_name, rulesetFor) => {
      const { failures, totals } = runWardenCases(cases(rulesetFor));
      expect(failures).toEqual([]);
      expect(totals.boardChallenges).toBeGreaterThan(0);
      expect(totals.gateRuns).toBeGreaterThan(0);
      expect(totals.gateChallenges).toBe(totals.gateRuns);
    },
    300_000
  );
});
