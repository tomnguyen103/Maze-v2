import { describe, expect, it, vi } from "vitest";
import {
  DAILY_RULESET_REVISIONS,
  acceptsRevision,
  dailyRulesetRevision,
  createRulesetGeneration2Gate,
  dailyVersion,
  loadRulesetGeneration2Config
} from "../server/ruleset-generation-2.js";
import { createGeneration2StartCheck } from "../server/generation-2-start-check.js";

const PRESENT_ROW = {
  score_check_lists_successors: true,
  daily_tables_exist: true,
  daily_version_limited: false
};

function loggerDouble() {
  return { warn: vi.fn() };
}

/**
 * @param {Record<string, string>} env
 * @param {{ rows: Array<Record<string, unknown>> }} answer
 * @param {string} [nowIso]
 */
function gateWith(env, answer, nowIso = "2026-12-01T00:00:00.000Z") {
  const query = vi.fn(async () => answer);
  const config = loadRulesetGeneration2Config(env);
  const gate = createRulesetGeneration2Gate({
    config,
    startCheck: createGeneration2StartCheck({ query }),
    now: () => new Date(nowIso)
  });
  return { gate, query };
}

describe("loadRulesetGeneration2Config", () => {
  it("reads nothing as off without a warning", () => {
    const logger = loggerDouble();
    expect(loadRulesetGeneration2Config({}, { logger })).toEqual({
      from: null,
      offerOff: false,
      dailyFrom: null
    });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("reads valid dates and OFFER=off", () => {
    expect(
      loadRulesetGeneration2Config({
        RULESET_GENERATION_2_FROM: "2026-12-05",
        RULESET_GENERATION_2_OFFER: "off",
        RULESET_GENERATION_2_DAILY_FROM: "2026-12-10"
      })
    ).toEqual({ from: "2026-12-05", offerOff: true, dailyFrom: "2026-12-10" });
  });

  it.each(["2026-02-30", "2026-1-05", "2026-13-01", "20261205", "2026-12-05T00:00:00Z", "tomorrow"])(
    "treats %s as off and warns once per variable",
    (value) => {
      const logger = loggerDouble();
      const config = loadRulesetGeneration2Config(
        { RULESET_GENERATION_2_FROM: value, RULESET_GENERATION_2_DAILY_FROM: value },
        { logger }
      );
      expect(config.from).toBeNull();
      expect(config.dailyFrom).toBeNull();
      expect(logger.warn).toHaveBeenCalledTimes(2);
    }
  );

  it("treats an OFFER value other than off as unset and warns once", () => {
    const logger = loggerDouble();
    const config = loadRulesetGeneration2Config({ RULESET_GENERATION_2_OFFER: "on" }, { logger });
    expect(config.offerOff).toBe(false);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it.each(["OFF", " off ", "Off"])("reads OFFER %j as off without a warning", (value) => {
    const logger = loggerDouble();
    const config = loadRulesetGeneration2Config({ RULESET_GENERATION_2_OFFER: value }, { logger });
    expect(config.offerOff).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("logs only at load: the gate and dailyVersion take the parsed config", async () => {
    const logger = loggerDouble();
    const config = loadRulesetGeneration2Config({ RULESET_GENERATION_2_FROM: "bad" }, { logger });
    const gate = createRulesetGeneration2Gate({ config, startCheck: { read: async () => "present" } });
    await gate.accept();
    dailyVersion("2026-12-01", config);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

describe("dailyVersion", () => {
  const config = { dailyFrom: "2026-12-10" };
  it("is 1 before, 2 on and after DAILY_FROM", () => {
    expect(dailyVersion("2026-12-09", config)).toBe(1);
    expect(dailyVersion("2026-12-10", config)).toBe(2);
    expect(dailyVersion("2027-01-01", config)).toBe(2);
  });
  it("is 1 for every date when DAILY_FROM is unset", () => {
    expect(dailyVersion("2099-01-01", { dailyFrom: null })).toBe(1);
  });
  it.each(["2026-1-05", "2026-02-30", "", "2027-01-01T00:00"])("throws on the invalid date %j", (value) => {
    expect(() => dailyVersion(value, config)).toThrow(TypeError);
  });
});

describe("createRulesetGeneration2Gate", () => {
  it("is off and never reads the start check with FROM unset", async () => {
    const { gate, query } = gateWith({}, { rows: [PRESENT_ROW] });
    expect(await gate.accept()).toBe("off");
    expect(await gate.offer()).toBe("off");
    expect(query).not.toHaveBeenCalled();
  });

  it("is off and never reads the start check before FROM", async () => {
    const { gate, query } = gateWith(
      { RULESET_GENERATION_2_FROM: "2026-12-05" },
      { rows: [PRESENT_ROW] },
      "2026-12-04T23:59:59.999Z"
    );
    expect(await gate.accept()).toBe("off");
    expect(query).not.toHaveBeenCalled();
  });

  it("reads the start check on the FROM date", async () => {
    const { gate, query } = gateWith(
      { RULESET_GENERATION_2_FROM: "2026-12-05" },
      { rows: [PRESENT_ROW] },
      "2026-12-05T00:00:00.000Z"
    );
    expect(await gate.accept()).toBe("on");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("maps absent to off and a throw to unknown", async () => {
    const env = { RULESET_GENERATION_2_FROM: "2026-12-01" };
    const absent = gateWith(env, { rows: [{ ...PRESENT_ROW, daily_version_limited: true }] });
    expect(await absent.gate.accept()).toBe("off");
    const throwing = createRulesetGeneration2Gate({
      config: loadRulesetGeneration2Config(env),
      startCheck: createGeneration2StartCheck({
        query: async () => {
          throw new Error("down");
        }
      }),
      now: () => new Date("2026-12-02T00:00:00.000Z")
    });
    expect(await throwing.accept()).toBe("unknown");
  });

  it("Offer is Accept and not off", async () => {
    const env = { RULESET_GENERATION_2_FROM: "2026-12-01" };
    const on = gateWith(env, { rows: [PRESENT_ROW] });
    expect(await on.gate.offer()).toBe("on");
    const offered = gateWith(
      { ...env, RULESET_GENERATION_2_OFFER: "off" },
      { rows: [PRESENT_ROW] }
    );
    expect(await offered.gate.offer()).toBe("off");
    expect(await offered.gate.accept()).toBe("on");
  });
});

describe("acceptsRevision", () => {
  const successors = [{ atlasRegionId: "first-steps", revision: "classic-v2" }];
  /**
   * @param {string} revision
   * @param {string} regionId
   * @param {"on" | "off" | "unknown"} state
   */
  const run = async (revision, regionId, state) => {
    const accept = vi.fn(async () => state);
    const result = await acceptsRevision(revision, regionId, { accept, successors });
    return { result, accept };
  };

  it("accepts a non-successor revision without calling accept", async () => {
    const { result, accept } = await run("classic-v1", "first-steps", "off");
    expect(result).toBe("accept");
    expect(accept).not.toHaveBeenCalled();
  });

  it("refuses a successor revision of another region without calling accept", async () => {
    const { result, accept } = await run("classic-v2", "other-region", "on");
    expect(result).toBe("refuse");
    expect(accept).not.toHaveBeenCalled();
  });

  it.each([
    ["on", "accept"],
    ["off", "refuse"],
    ["unknown", "retry"]
  ])("maps Accept %s to %s for a successor revision", async (state, expected) => {
    expect((await run("classic-v2", "first-steps", /** @type {"on" | "off" | "unknown"} */ (state))).result).toBe(expected);
  });

  it("never reaches the database for a gen1 revision with FROM set and reached", async () => {
    const { gate, query } = gateWith(
      { RULESET_GENERATION_2_FROM: "2026-12-01" },
      { rows: [PRESENT_ROW] }
    );
    const result = await acceptsRevision("windways-v2", "first-steps", {
      accept: gate.accept,
      successors
    });
    expect(result).toBe("accept");
    expect(query).not.toHaveBeenCalled();
  });
});

describe("dailyRulesetRevision", () => {
  it("maps each Daily version to its one legal ruleset revision", () => {
    expect(DAILY_RULESET_REVISIONS).toEqual({ 1: "classic-v1", 2: "classic-v2" });
    expect(dailyRulesetRevision(1)).toBe("classic-v1");
    expect(dailyRulesetRevision(2)).toBe("classic-v2");
    expect(() => dailyRulesetRevision(3)).toThrow(TypeError);
  });
});
