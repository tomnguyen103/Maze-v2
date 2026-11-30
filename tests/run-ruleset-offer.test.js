import { afterEach, describe, expect, it, vi } from "vitest";
import {
  dailyVersionFor,
  getQuestRunRuleset,
  currentRunRuleset,
  newRunRuleset
} from "../src/game/run-ruleset.js";
import {
  forgetRunAccessConfig,
  rememberRunAccessConfig
} from "../src/game/access-config-cache.js";
import { SUCCESSOR_BY_REVISION } from "../src/game/engine-gen2/successor-table.js";

const LABYRINTHS = [1, 5, 9, 13, 17];
const offer = (/** @type {1 | 2} */ gen) => ({
  rulesetGeneration: gen,
  dailyVersion: 2,
  dailyDate: "2026-12-01"
});

afterEach(() => forgetRunAccessConfig());

describe("newRunRuleset", () => {
  it("stays on generation 1 when Offer is off", () => {
    for (const config of [undefined, offer(1), { rulesetGeneration: 7 }, "x"]) {
      rememberRunAccessConfig(config);
      for (const n of LABYRINTHS) {
        expect(newRunRuleset(n, SUCCESSOR_BY_REVISION)).toEqual(
          getQuestRunRuleset(n)
        );
      }
    }
  });

  it("stays on generation 1 when Offer is on without a table", () => {
    rememberRunAccessConfig(offer(2));
    for (const n of LABYRINTHS) {
      expect(newRunRuleset(n)).toEqual(getQuestRunRuleset(n));
    }
  });

  it("selects the successor of each Region when Offer is on with the table", () => {
    rememberRunAccessConfig(offer(2));
    for (const n of LABYRINTHS) {
      const old = getQuestRunRuleset(n);
      expect(newRunRuleset(n, SUCCESSOR_BY_REVISION)).toEqual({
        atlasRegionId: old.atlasRegionId,
        label: old.label,
        revision: /** @type {Record<string, string>} */ (SUCCESSOR_BY_REVISION)[
          old.revision
        ]
      });
    }
  });
});

describe("dailyVersionFor", () => {
  it("returns the remembered version for a matching date with the table, with Offer on or off", () => {
    rememberRunAccessConfig(offer(2));
    expect(dailyVersionFor("2026-12-01", SUCCESSOR_BY_REVISION)).toBe(2);
    rememberRunAccessConfig(offer(1));
    expect(dailyVersionFor("2026-12-01", SUCCESSOR_BY_REVISION)).toBe(2);
  });

  it("returns 1 for a stale date, no table, or no config", () => {
    rememberRunAccessConfig(offer(2));
    expect(dailyVersionFor("2026-12-02", SUCCESSOR_BY_REVISION)).toBe(1);
    expect(dailyVersionFor("2026-12-01")).toBe(1);
    forgetRunAccessConfig();
    expect(dailyVersionFor("2026-12-01", SUCCESSOR_BY_REVISION)).toBe(1);
  });

  it("calls onStale only when a refresh can change the version", () => {
    const onStale = vi.fn();
    rememberRunAccessConfig(offer(2));
    dailyVersionFor("2026-12-01", SUCCESSOR_BY_REVISION, onStale);
    dailyVersionFor("2026-12-02", null, onStale);
    expect(onStale).not.toHaveBeenCalled();
    rememberRunAccessConfig(offer(2));
    dailyVersionFor("2026-12-02", SUCCESSOR_BY_REVISION, onStale);
    expect(onStale).toHaveBeenCalledOnce();
  });
});

describe("currentRunRuleset", () => {
  it("keeps a successor ruleset unchanged for Retry and Restart", () => {
    const successor = {
      atlasRegionId: "developing",
      revision: "windways-v3",
      label: "Windways"
    };
    expect(currentRunRuleset(successor)).toBe(successor);
  });
});
