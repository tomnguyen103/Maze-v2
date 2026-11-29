import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Client } from "pg";
import { parseVitestSummary } from "./vitest-gate.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const vitestPath = join(root, "node_modules", "vitest", "vitest.mjs");

/**
 * The database and object-store lanes are `describe.runIf(...)`, so with the
 * environment absent they report as skipped and the suite still exits 0. That
 * is how the repo's strongest security assertion — forced-RLS cross-tenant
 * denial — executed nowhere while every gate run reported green.
 *
 * This runner refuses to start without the environment those lanes need, and
 * fails if a lane it was asked to run reports zero executed tests. It is not
 * part of `npm run check`: the gate must stay runnable with no database.
 */
export const DATABASE_LANE_ENV = Object.freeze({
  RUN_DATABASE_INTEGRATION: "Set to `1` to arm the PostgreSQL lanes.",
  DATABASE_URL:
    "Runtime role connection string — the least-privileged role the app uses. The forced-RLS assertions are meaningless if this is a superuser.",
  DATABASE_ADMIN_URL:
    "Migration/owner role connection string, used to seed and tear down fixtures."
});

export const AUDIT_SINK_LANE_ENV = Object.freeze({
  RUN_AUDIT_SINK_INTEGRATION: "Set to `1` to arm the object-store lane.",
  AUDIT_CHECKPOINT_TEST_BUCKET:
    "A bucket the audit-checkpoint sink may write throwaway objects to.",
  AUDIT_CHECKPOINT_BUCKET: "The production-prefix bucket the sink reads back.",
  AUDIT_CHECKPOINT_REGION: "Region for both buckets.",
  AUDIT_CHECKPOINT_ACCESS_KEY_ID: "Credential for the test object store.",
  AUDIT_CHECKPOINT_SECRET_ACCESS_KEY: "Credential for the test object store.",
  AUDIT_CHECKPOINT_HMAC_KEY: "Checkpoint signing key."
});

/**
 * The lane files each environment set unlocks. Vitest reads a CLI filter as a
 * substring of the file path, not as a glob, and `spawn` runs no shell to
 * expand one.
 */
const DATABASE_LANE_PATTERN = ".integration.test.js";
const AUDIT_SINK_LANE_PATTERN =
  "tests/audit-checkpoint-s3.integration.test.js";

/**
 * @param {Record<string, string | undefined>} env
 * @param {Readonly<Record<string, string>>} required
 * @returns {string[]} the names that are missing or empty
 */
export function missingEnv(env, required) {
  return Object.keys(required).filter((name) => !env[name]);
}

/**
 * Defines the operator migration sequence and drives `verifyMigrationOrder`
 * when the PostgreSQL integration lane is armed: `0018` in a transaction,
 * `0019` and `0037` outside a wrapping transaction (`CREATE INDEX CONCURRENTLY`
 * / `VALIDATE CONSTRAINT`), followed by one `windways-v2` score insert check
 * inside a rolled-back transaction.
 *
 * @param {Record<string, string | undefined>} [env]
 * @returns {Array<{ file?: string, verify?: string, inTransaction: boolean }>}
 */
export function planMigrationOrder(env = {}) {
  if (!planDatabaseLane(env).patterns.includes(DATABASE_LANE_PATTERN)) {
    return [];
  }
  return [
    { file: "0018_verified_daily_entries.sql", inTransaction: true },
    { file: "0019_score_entry_ruleset_partitions.sql", inTransaction: false },
    { file: "0037_windways_v2_score_partition.sql", inTransaction: false },
    { verify: "windways-v2-score-insert", inTransaction: true }
  ];
}

/**
 * Verifies the live PostgreSQL schema matches the planned migration order:
 * `0018` table exists, `0019`/`0037` partition check is validated with
 * `windways-v2`, and a throwaway `windways-v2` score insert rolls back cleanly.
 *
 * @param {{ query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }> }} client
 * @param {ReturnType<typeof planMigrationOrder>} plan
 */
export async function verifyMigrationOrder(client, plan) {
  if (!Array.isArray(plan) || plan.length === 0) {
    return;
  }
  const hasPartitionUpgrade = plan.some(
    (step) => step.file === "0037_windways_v2_score_partition.sql"
  );
  for (const step of plan) {
    if (step.file === "0018_verified_daily_entries.sql") {
      const relResult = await client.query(
        "SELECT to_regclass('public.verified_daily_entries') AS rel"
      );
      if (!relResult.rows[0]?.rel) {
        throw new Error(
          "Migration order check failed: public.verified_daily_entries (0018) is missing."
        );
      }
    } else if (
      step.file === "0037_windways_v2_score_partition.sql" ||
      (step.file === "0019_score_entry_ruleset_partitions.sql" &&
        !hasPartitionUpgrade)
    ) {
      const constraintResult = await client.query(
        "SELECT convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = 'score_entries'::regclass AND conname = 'score_entries_ruleset_partition_check'"
      );
      const row = constraintResult.rows[0];
      const def = typeof row?.def === "string" ? row.def : "";
      if (
        !row ||
        row.convalidated !== true ||
        (step.file === "0037_windways_v2_score_partition.sql" &&
          !def.includes("'windways-v2'"))
      ) {
        throw new Error(
          "Migration order check failed: score_entries_ruleset_partition_check is not validated with windways-v2."
        );
      }
    } else if (step.verify === "windways-v2-score-insert") {
      const tag = `h6_${Date.now().toString(36)}`;
      await client.query("BEGIN");
      try {
        await client.query(
          `INSERT INTO players (clerk_user_id, username, username_key)
           VALUES ($1, $2, $3)`,
          [tag, tag, tag]
        );
        await client.query(
          `INSERT INTO score_entries (
             player_id,
             idempotency_key,
             labyrinth_number,
             atlas_region_id,
             ruleset_revision,
             level_id,
             seed,
             wardens_defeated,
             echoes_collected,
             moves,
             elapsed_ms,
             score,
             escaped
           )
           VALUES (
             $1,
             $2,
             5,
             'developing',
             'windways-v2',
             'trail-scout',
             'H6-VERIFY',
             0,
             1,
             1,
             1000,
             550,
             TRUE
           )`,
          [tag, `${tag}_score`]
        );
        await client.query("ROLLBACK");
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      }
    }
  }
}

/**
 * @param {Record<string, string | undefined>} env
 * @returns {{ patterns: string[], problems: string[] }}
 */
export function planDatabaseLane(env) {
  /** @type {string[]} */
  const patterns = [];
  /** @type {string[]} */
  const problems = [];

  const databaseGaps = missingEnv(env, DATABASE_LANE_ENV);
  if (databaseGaps.length === 0) {
    // The database glob already covers every integration file, including the
    // object-store one, which self-skips unless its own flag is armed.
    patterns.push(DATABASE_LANE_PATTERN);
  } else if (databaseGaps.length < Object.keys(DATABASE_LANE_ENV).length) {
    problems.push(
      `The PostgreSQL lanes are partly configured. Missing: ${databaseGaps.join(", ")}.`
    );
  }

  const sinkGaps = missingEnv(env, AUDIT_SINK_LANE_ENV);
  if (sinkGaps.length === 0) {
    if (!patterns.includes(DATABASE_LANE_PATTERN)) {
      patterns.push(AUDIT_SINK_LANE_PATTERN);
    }
  } else if (sinkGaps.length < Object.keys(AUDIT_SINK_LANE_ENV).length) {
    problems.push(
      `The object-store lane is partly configured. Missing: ${sinkGaps.join(", ")}.`
    );
  }

  if (patterns.length === 0 && problems.length === 0) {
    problems.push(
      `Nothing to run. Set ${Object.keys(DATABASE_LANE_ENV).join(", ")} for the PostgreSQL lanes, or ${Object.keys(AUDIT_SINK_LANE_ENV).join(", ")} for the object-store lane. See docs/testing-database-lane.md.`
    );
  }

  return { patterns, problems };
}

/**
 * A lane that reports every one of its tests as skipped ran nothing, which is
 * the exact failure this runner exists to make visible.
 *
 * @param {string} output
 */
export function assertLaneExecuted(output) {
  /** @type {import("./vitest-gate.mjs").VitestSummary} */
  let summary;
  try {
    summary = parseVitestSummary(output);
  } catch {
    throw new Error("Vitest did not emit a test summary.");
  }
  if (summary.passed === 0) {
    throw new Error(
      `No test in the database lane executed. Vitest reported ${summary.passed} passed, ${summary.skipped} skipped of ${summary.tests}.`
    );
  }
  return { passed: summary.passed };
}

async function main() {
  const { patterns, problems } = planDatabaseLane(process.env);
  for (const problem of problems) console.error(problem);
  if (patterns.length === 0) {
    process.exitCode = 1;
    return;
  }

  const migrationPlan = planMigrationOrder(process.env);
  if (migrationPlan.length > 0) {
    const client = new Client({
      connectionString: process.env.DATABASE_ADMIN_URL
    });
    await client.connect();
    try {
      await verifyMigrationOrder(client, migrationPlan);
    } finally {
      await client.end();
    }
  }

  const output = await new Promise((resolveRun, rejectRun) => {
    const child = spawn(
      process.execPath,
      [vitestPath, "run", "--reporter=dot", "--no-color", ...patterns],
      { cwd: root, stdio: ["inherit", "pipe", "pipe"] }
    );
    let text = "";
    child.stdout.on("data", (chunk) => {
      process.stdout.write(chunk);
      text += chunk.toString();
    });
    child.stderr.on("data", (chunk) => {
      process.stderr.write(chunk);
    });
    child.once("error", rejectRun);
    child.once("close", (code) => {
      if (code !== 0) {
        rejectRun(new Error(`Vitest exited with code ${code}.`));
        return;
      }
      resolveRun(text);
    });
  });

  const { passed } = assertLaneExecuted(output);
  console.log(`Database lane passed: ${passed} tests executed against a live database.`);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(`Database lane failed: ${error.message}`);
    process.exitCode = 1;
  });
}
