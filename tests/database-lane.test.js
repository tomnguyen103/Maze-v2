import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  assertLaneExecuted,
  AUDIT_SINK_LANE_ENV,
  DATABASE_LANE_ENV,
  missingEnv,
  planDatabaseLane,
  planMigrationOrder,
  verifyMigrationOrder
} from "../scripts/run-database-lane.mjs";

const FULL_DATABASE_ENV = {
  RUN_DATABASE_INTEGRATION: "1",
  DATABASE_URL: "postgres://runtime@localhost/echo_maze",
  DATABASE_ADMIN_URL: "postgres://owner@localhost/echo_maze"
};

describe("database lane planning", () => {
  it("runs the PostgreSQL lanes when the whole environment is present", () => {
    expect(planDatabaseLane(FULL_DATABASE_ENV)).toEqual({
      patterns: [".integration.test.js"],
      problems: []
    });
  });

  it("selects exactly the integration files under Vitest's substring filter", async () => {
    // Regression: a glob pattern matched no file, because Vitest treats a CLI
    // filter as a substring and no shell expands it.
    const [pattern] = planDatabaseLane(FULL_DATABASE_ENV).patterns;
    const files = await readdir(new URL(".", import.meta.url));
    const integration = files.filter((name) =>
      name.endsWith(".integration.test.js")
    );
    expect(integration.length).toBeGreaterThan(0);
    expect(files.filter((name) => `tests/${name}`.includes(pattern))).toEqual(
      integration
    );
  });

  it("refuses to start when nothing is configured, rather than passing empty", () => {
    const { patterns, problems } = planDatabaseLane({});
    expect(patterns).toEqual([]);
    expect(problems.join(" ")).toContain("Nothing to run");
  });

  it("names what is missing when the environment is half configured", () => {
    const { patterns, problems } = planDatabaseLane({
      RUN_DATABASE_INTEGRATION: "1",
      DATABASE_URL: "postgres://runtime@localhost/echo_maze"
    });
    expect(patterns).toEqual([]);
    expect(problems.join(" ")).toContain("DATABASE_ADMIN_URL");
  });

  it("names what is missing when only part of the object-store lane is set", () => {
    const { problems } = planDatabaseLane({
      ...FULL_DATABASE_ENV,
      RUN_AUDIT_SINK_INTEGRATION: "1"
    });
    expect(problems.join(" ")).toContain("AUDIT_CHECKPOINT_TEST_BUCKET");
  });

  it("can run the object-store lane on its own", () => {
    const sinkOnly = Object.fromEntries(
      Object.keys(AUDIT_SINK_LANE_ENV).map((name) => [name, "set"])
    );
    expect(planDatabaseLane(sinkOnly)).toEqual({
      patterns: ["tests/audit-checkpoint-s3.integration.test.js"],
      problems: []
    });
  });

  it("treats an empty string as absent", () => {
    expect(missingEnv({ DATABASE_URL: "" }, DATABASE_LANE_ENV)).toContain(
      "DATABASE_URL"
    );
    expect(Object.keys(AUDIT_SINK_LANE_ENV)).toContain(
      "AUDIT_CHECKPOINT_TEST_BUCKET"
    );
  });
});

/** @param {string} tests */
function reporterOutput(tests) {
  return `Test Files  8 passed (8)\n${tests}`;
}

describe("database lane execution", () => {
  it("fails when every test in the lane was skipped", () => {
    expect(() =>
      assertLaneExecuted(reporterOutput("Tests  0 passed | 18 skipped (18)"))
    ).toThrow("No test in the database lane executed");
  });

  it("passes when the lane actually ran", () => {
    expect(assertLaneExecuted(reporterOutput("Tests  18 passed (18)"))).toEqual({
      passed: 18
    });
  });

  it("fails loudly when Vitest emitted no summary at all", () => {
    expect(() => assertLaneExecuted("")).toThrow("did not emit a test summary");
  });
});

describe("the documented operator command", () => {
  it("matches the script the runbook tells an operator to run", async () => {
    const [packageJson, runbook] = await Promise.all([
      readFile(new URL("../package.json", import.meta.url), "utf8").then(
        JSON.parse
      ),
      readFile(
        new URL("../docs/testing-database-lane.md", import.meta.url),
        "utf8"
      )
    ]);
    expect(packageJson.scripts["test:db"]).toBe(
      "node scripts/run-database-lane.mjs"
    );
    expect(runbook).toContain("npm run test:db");
    for (const name of [
      ...Object.keys(DATABASE_LANE_ENV),
      ...Object.keys(AUDIT_SINK_LANE_ENV)
    ]) {
      expect(runbook).toContain(name);
    }
  });
});

describe("H6 database lane migration order pin", () => {
  it("orders 0018 (in tx), 0019 (non-tx), 0037 (non-tx), and the windways-v2 score verify step when armed", () => {
    expect(planMigrationOrder(FULL_DATABASE_ENV)).toEqual([
      { file: "0018_verified_daily_entries.sql", inTransaction: true },
      { file: "0019_score_entry_ruleset_partitions.sql", inTransaction: false },
      { file: "0037_windways_v2_score_partition.sql", inTransaction: false },
      { verify: "windways-v2-score-insert", inTransaction: true }
    ]);
  });

  it("returns no migration order steps when the PostgreSQL lane is dark", () => {
    expect(planMigrationOrder({})).toEqual([]);
  });

  it("fails verifyMigrationOrder when 0018 verified_daily_entries is missing", async () => {
    const query = vi.fn(async () => ({ rows: [{ rel: null }] }));
    await expect(
      verifyMigrationOrder({ query }, planMigrationOrder(FULL_DATABASE_ENV))
    ).rejects.toThrow(/verified_daily_entries.*missing/i);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("fails verifyMigrationOrder when score_entries_ruleset_partition_check is unvalidated or lacks windways-v2", async () => {
    const unvalidatedQuery = vi.fn(async (/** @type {string} */ sql) => {
      if (sql.includes("to_regclass")) {
        return { rows: [{ rel: "public.verified_daily_entries" }] };
      }
      return {
        rows: [
          {
            convalidated: false,
            def: "CHECK (atlas_region_id = 'developing' AND ruleset_revision IN ('classic-v1', 'windways-v1', 'windways-v2'))"
          }
        ]
      };
    });
    await expect(
      verifyMigrationOrder(
        { query: unvalidatedQuery },
        planMigrationOrder(FULL_DATABASE_ENV)
      )
    ).rejects.toThrow(/score_entries_ruleset_partition_check/i);

    const missingRevisionQuery = vi.fn(async (/** @type {string} */ sql) => {
      if (sql.includes("to_regclass")) {
        return { rows: [{ rel: "public.verified_daily_entries" }] };
      }
      return {
        rows: [
          {
            convalidated: true,
            def: "CHECK (atlas_region_id = 'developing' AND ruleset_revision IN ('classic-v1', 'windways-v1'))"
          }
        ]
      };
    });
    await expect(
      verifyMigrationOrder(
        { query: missingRevisionQuery },
        planMigrationOrder(FULL_DATABASE_ENV)
      )
    ).rejects.toThrow(/windways-v2/i);
  });

  it("verifies 0018, 0037 constraint, and windways-v2 score insert inside BEGIN and ROLLBACK", async () => {
    /** @type {string[]} */
    const queries = [];
    const query = vi.fn(async (/** @type {string} */ sql) => {
      queries.push(sql);
      if (sql.includes("to_regclass")) {
        return { rows: [{ rel: "public.verified_daily_entries" }] };
      }
      if (sql.includes("pg_constraint")) {
        return {
          rows: [
            {
              convalidated: true,
              def: "CHECK (atlas_region_id = 'developing' AND ruleset_revision IN ('classic-v1', 'windways-v1', 'windways-v2'))"
            }
          ]
        };
      }
      return { rows: [] };
    });

    await verifyMigrationOrder(
      { query },
      planMigrationOrder(FULL_DATABASE_ENV)
    );

    expect(queries).toHaveLength(6);
    expect(queries[0]).toContain("to_regclass('public.verified_daily_entries')");
    expect(queries[1]).toContain("score_entries_ruleset_partition_check");
    expect(queries[2]).toBe("BEGIN");
    expect(queries[3]).toContain("INSERT INTO players");
    expect(queries[4]).toContain("INSERT INTO score_entries");
    expect(queries[4]).toContain("'windways-v2'");
    expect(queries[4]).toContain("'H6-VERIFY'");
    expect(queries[5]).toBe("ROLLBACK");
  });
});
