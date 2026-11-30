import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  createGeneration2StartCheck,
  GENERATION_2_START_CHECK_SQL
} from "../server/generation-2-start-check.js";

/**
 * @param {unknown} scores
 * @param {unknown} tables
 * @param {unknown} limited
 */
const row = (scores, tables, limited) => ({
  rows: [
    {
      score_check_lists_successors: scores,
      daily_tables_exist: tables,
      daily_version_limited: limited
    }
  ]
});

/** @param {...(Error | { rows: Array<Record<string, unknown>> })} answers */
function setup(...answers) {
  let time = 1_000_000;
  const query = vi.fn(async () => {
    const next = answers.length > 1 ? answers.shift() : answers[0];
    if (next instanceof Error) throw next;
    return /** @type {{ rows: Array<Record<string, unknown>> }} */ (next);
  });
  const check = createGeneration2StartCheck({ query, now: () => time });
  return { check, query, advance: (/** @type {number} */ ms) => (time += ms) };
}

describe("createGeneration2StartCheck", () => {
  it.each([
    [[true, true, false], "present"],
    [[false, true, false], "absent"],
    [[true, false, false], "absent"],
    [[true, true, true], "absent"],
    [[false, false, true], "absent"],
    [[true, true, null], "absent"],
    [[true, "true", false], "absent"],
    [[true, true, undefined], "absent"]
  ])("reads %j as %s", async (values, expected) => {
    const [a, b, c] = values;
    expect(await setup(row(a, b, c)).check.read()).toBe(expected);
  });

  it("reads a missing row as absent", async () => {
    expect(await setup({ rows: [] }).check.read()).toBe("absent");
  });

  it("caches absent for 60 000 ms, then reads again and turns present", async () => {
    const { check, query, advance } = setup(row(true, false, false), row(true, true, false));
    expect(await check.read()).toBe("absent");
    advance(59_999);
    expect(await check.read()).toBe("absent");
    expect(query).toHaveBeenCalledTimes(1);
    advance(1);
    expect(await check.read()).toBe("present");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("never re-reads present", async () => {
    const { check, query, advance } = setup(row(true, true, false));
    expect(await check.read()).toBe("present");
    advance(10 * 60_000);
    expect(await check.read()).toBe("present");
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("gives unknown on a throw, caches nothing, and queries again", async () => {
    const { check, query } = setup(new Error("down"), row(true, true, false));
    expect(await check.read()).toBe("unknown");
    expect(await check.read()).toBe("present");
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("coalesces concurrent reads and keeps no unknown result", async () => {
    const { check, query } = setup(new Error("down"), row(true, true, false));
    const results = await Promise.all([check.read(), check.read()]);
    expect(results).toEqual(["unknown", "unknown"]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(await check.read()).toBe("present");
  });
});

describe("GENERATION_2_START_CHECK_SQL", () => {
  it("equals the sql block of ADR 0069", () => {
    const adr = readFileSync(
      new URL("../docs/adr/0069-ruleset-generation-2-start-check.md", import.meta.url),
      "utf8"
    ).replace(/\r\n/g, "\n");
    const block = /```sql\n([\s\S]*?)\n```/.exec(adr);
    expect(block).not.toBeNull();
    expect(GENERATION_2_START_CHECK_SQL.trim()).toBe((block?.[1] ?? "").trim());
  });
});
