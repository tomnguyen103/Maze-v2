import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import { processClassroomAuthorityEvent } from "../server/classroom-authority.js";
import { createClassroomAuthorityStore } from "../server/classroom-authority-store.js";
import { createPlayerStore } from "../server/player-store.js";

const databaseUrl = process.env.DATABASE_URL ?? "";
const adminDatabaseUrl = process.env.DATABASE_ADMIN_URL ?? "";
const runIntegration =
  process.env.RUN_DATABASE_INTEGRATION === "1" && Boolean(databaseUrl);
const runTenantIntegration = runIntegration && Boolean(adminDatabaseUrl);
/** @type {Pool | null} */
let pool = null;

/**
 * Splits a migration into its top-level statements. A statement ends at a
 * line that ends with `;` outside a dollar-quoted body.
 *
 * @param {string} sql
 */
function statements(sql) {
  /** @type {string[]} */
  const result = [];
  let current = "";
  for (const line of sql.split("\n")) {
    current += `${line}\n`;
    const insideBody = (current.match(/\$\$/g) ?? []).length % 2 === 1;
    if (!insideBody && line.trimEnd().endsWith(";")) {
      result.push(current);
      current = "";
    }
  }
  if (current.trim()) result.push(current);
  return result;
}

describe.runIf(runIntegration)("regional Score Entry migration on PostgreSQL", () => {
  beforeAll(async () => {
    pool = new Pool({
      connectionString: normalizeDatabaseConnectionString(databaseUrl),
      max: 1
    });
  });

  afterAll(async () => {
    await pool?.end();
  });

  it("backfills legacy rows and isolates ranking by exact partition", async () => {
    if (!pool) throw new Error("Database pool was not initialized.");
    const migration = await readFile(
      new URL(
        "../db/migrations/0019_score_entry_ruleset_partitions.sql",
        import.meta.url
      ),
      "utf8"
    );
    const client = await pool.connect();
    let failed = false;
    try {
      // 0019 commits inside its backfill and builds an index CONCURRENTLY, so
      // it runs one statement at a time with no outer transaction. The temp
      // table shadows the real `score_entries` for this session only.
      await client.query(`
        CREATE TEMP TABLE score_entries (
          id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
          player_id TEXT NOT NULL,
          labyrinth_number SMALLINT NOT NULL,
          score INTEGER NOT NULL,
          moves INTEGER NOT NULL,
          elapsed_ms INTEGER NOT NULL,
          escaped BOOLEAN NOT NULL DEFAULT TRUE,
          classroom_id TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await client.query(`
        INSERT INTO score_entries (
          player_id,
          labyrinth_number,
          score,
          moves,
          elapsed_ms
        )
        VALUES
          ('legacy-foundation', 4, 700, 90, 9000),
          ('legacy-developing', 5, 800, 80, 8000),
          ('legacy-capable', 9, 900, 70, 7000),
          ('legacy-advanced', 13, 1000, 60, 6000),
          ('legacy-mastery', 20, 1100, 50, 5000)
      `);
      for (const statement of statements(migration)) {
        await client.query(statement);
      }

      const legacy = await client.query(`
        SELECT atlas_region_id, ruleset_revision
        FROM score_entries
        ORDER BY labyrinth_number
      `);
      expect(legacy.rows).toEqual([
        { atlas_region_id: "foundation", ruleset_revision: "classic-v1" },
        { atlas_region_id: "developing", ruleset_revision: "classic-v1" },
        { atlas_region_id: "capable", ruleset_revision: "classic-v1" },
        { atlas_region_id: "advanced", ruleset_revision: "classic-v1" },
        { atlas_region_id: "mastery", ruleset_revision: "classic-v1" }
      ]);

      await client.query(`
        INSERT INTO score_entries (
          player_id,
          labyrinth_number,
          score,
          moves,
          elapsed_ms,
          atlas_region_id,
          ruleset_revision
        )
        VALUES
          ('current-capable', 9, 950, 65, 6500, 'capable', 'echo-bridges-v1'),
          ('classic-capable', 9, 1200, 55, 5500, 'capable', 'classic-v1'),
          ('current-advanced', 13, 1300, 45, 4500, 'advanced', 'tide-doors-v1')
      `);
      const currentCapable = await client.query(`
        SELECT player_id, score
        FROM score_entries
        WHERE atlas_region_id = 'capable'
          AND ruleset_revision = 'echo-bridges-v1'
        ORDER BY score DESC
      `);
      expect(currentCapable.rows).toEqual([
        { player_id: "current-capable", score: 950 }
      ]);

      await expect(client.query(`
        INSERT INTO score_entries (
          player_id,
          labyrinth_number,
          score,
          moves,
          elapsed_ms,
          atlas_region_id,
          ruleset_revision
        )
        VALUES (
          'mismatch',
          9,
          1400,
          40,
          4000,
          'advanced',
          'tide-doors-v1'
        )
      `)).rejects.toMatchObject({ code: "23514" });
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      await client.query("DROP TABLE IF EXISTS pg_temp.score_entries").catch(() => undefined);
      // A failed run can leave `lock_timeout` set, so the session is dropped.
      client.release(failed);
    }
  });
});

describe.runIf(runTenantIntegration)("V1b Classroom Run Grant read on PostgreSQL", () => {
  /** @type {Pool | null} */
  let runtimePool = null;
  /** @type {Pool | null} */
  let adminPool = null;

  beforeAll(() => {
    runtimePool = new Pool({
      connectionString: normalizeDatabaseConnectionString(databaseUrl),
      max: 2
    });
    adminPool = new Pool({
      connectionString: normalizeDatabaseConnectionString(adminDatabaseUrl),
      max: 1
    });
  });

  afterAll(async () => {
    await Promise.all([runtimePool?.end(), adminPool?.end()]);
  });

  it("returns the grant only for its Explorer, Classroom, and Run id under forced RLS", async () => {
    if (!runtimePool || !adminPool) throw new Error("Pools were not initialized.");
    const suffix = randomUUID().replaceAll("-", "");
    const studentId = `user_v1b_${suffix}`;
    const peerId = `user_v1bp_${suffix}`;
    const classroomA = `org_v1ba_${suffix}`;
    const classroomB = `org_v1bb_${suffix}`;
    const expeditionId = `exped_v1b_${suffix}`;
    const runId = `class_run_v1b_${suffix}`.slice(0, 128);

    try {
      const authorityStore = createClassroomAuthorityStore(runtimePool);
      let timestamp = 9000;
      for (const [id, name] of [[classroomA, "V1b Class A"], [classroomB, "V1b Class B"]]) {
        await processClassroomAuthorityEvent(authorityStore, {
          eventType: "organization.created",
          payload: { id, name, occurredAt: timestamp }
        });
        timestamp += 1000;
      }
      for (const [id, classroomId, userId] of [
        [`orgmem_v1ba_${suffix}`, classroomA, studentId],
        [`orgmem_v1bb_${suffix}`, classroomB, studentId],
        [`orgmem_v1bp_${suffix}`, classroomA, peerId]
      ]) {
        await processClassroomAuthorityEvent(authorityStore, {
          eventType: "organizationMembership.created",
          payload: { id, classroomId, userId, role: "org:member", occurredAt: timestamp }
        });
        timestamp += 1000;
      }
      await adminPool.query(
        `INSERT INTO class_expeditions (
           id, classroom_id, atlas_region, level_id,
           learning_deck_id, learning_deck_revision, created_by
         )
         VALUES ($1, $2, 1, 'bright-start', 'mixed-trail', $3, $4)`,
        [
          expeditionId,
          classroomA,
          "deck:mixed-trail:v1:d0647e88de6cbe1dea606b07e468ab92",
          studentId
        ]
      );
      await adminPool.query(
        `INSERT INTO classroom_run_grants (
           expedition_id, classroom_id, clerk_user_id, labyrinth_number, run_id, status
         )
         VALUES ($1, $2, $3, 1, $4, 'escaped')`,
        [expeditionId, classroomA, studentId, runId]
      );

      const store = createPlayerStore(runtimePool);
      await expect(
        store.getClassroomRunGrant(studentId, classroomA, runId)
      ).resolves.toEqual({
        runId,
        labyrinthNumber: 1,
        status: "escaped",
        levelId: "bright-start"
      });
      // Another Classroom of the same Explorer sees no grant.
      await expect(
        store.getClassroomRunGrant(studentId, classroomB, runId)
      ).resolves.toBeNull();
      // A peer in the same Classroom cannot read the Explorer's grant.
      await expect(
        store.getClassroomRunGrant(peerId, classroomA, runId)
      ).resolves.toBeNull();
      // An unknown Run id has no grant.
      await expect(
        store.getClassroomRunGrant(studentId, classroomA, `${runId}x`.slice(0, 128))
      ).resolves.toBeNull();

      const plan = await adminPool.query(
        `SELECT indexname FROM pg_indexes
         WHERE tablename = 'classroom_run_grants'
           AND indexname = 'classroom_run_grants_user_classroom_idx'`
      );
      expect(plan.rows).toEqual([
        { indexname: "classroom_run_grants_user_classroom_idx" }
      ]);
    } finally {
      await adminPool.query("DELETE FROM class_expeditions WHERE id = $1", [expeditionId]).catch(() => {});
      await adminPool.query(
        "DELETE FROM player_access WHERE clerk_user_id = ANY($1::TEXT[])",
        [[studentId, peerId]]
      ).catch(() => {});
      await adminPool.query(
        "DELETE FROM classrooms WHERE id = ANY($1::TEXT[])",
        [[classroomA, classroomB]]
      ).catch(() => {});
    }
  });
});
