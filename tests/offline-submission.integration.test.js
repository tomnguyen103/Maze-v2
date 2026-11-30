import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import { createOfflineSubmissionStore } from "../server/offline-submission-store.js";
import { withTenantContext } from "../server/tenant-context.js";

const databaseUrl = process.env.DATABASE_URL ?? "";
const adminDatabaseUrl = process.env.DATABASE_ADMIN_URL ?? "";
const runTenantIntegration =
  process.env.RUN_DATABASE_INTEGRATION === "1" &&
  Boolean(databaseUrl) &&
  Boolean(adminDatabaseUrl);

describe.runIf(runTenantIntegration)(
  "V2b rejected-Run ledger lookup on PostgreSQL",
  () => {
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

    it("finds a rejected Run under any key, only for its own Explorer", async () => {
      if (!runtimePool || !adminPool) throw new Error("Pools not initialized.");
      const suffix = randomUUID().replaceAll("-", "");
      const owner = `user_v2b_${suffix}`.slice(0, 40);
      const peer = `user_v2bp_${suffix}`.slice(0, 40);
      const rejectedRun = `offline_v2b_rej_${suffix}`.slice(0, 64);
      const acceptedRun = `offline_v2b_acc_${suffix}`.slice(0, 64);
      const issuedAt = new Date();
      const playExpiresAt = new Date(issuedAt.getTime() + 7 * 86_400_000);
      const submissionExpiresAt = new Date(issuedAt.getTime() + 9 * 86_400_000);
      const store = createOfflineSubmissionStore(runtimePool);
      const pool = runtimePool;

      try {
        for (const id of [owner, peer]) {
          await adminPool.query(
            `INSERT INTO players (clerk_user_id, username, username_key)
             VALUES ($1, $2, $2)`,
            [id, id.slice(-12)]
          );
        }
        for (const runId of [rejectedRun, acceptedRun]) {
          await withTenantContext(
            pool,
            { explorerId: owner, classroomId: null },
            (client) =>
              client.query(
                `SELECT issue_offline_run_receipt(
                   $1, $2, $3, $4, 5::smallint, $5, $6, $7, $8, $9, $10,
                   $11, NULL, NULL, NULL, NULL)`,
                [
                  runId,
                  "a".repeat(64),
                  owner,
                  "V2B-SEED",
                  "bright-start",
                  "b".repeat(64),
                  issuedAt,
                  playExpiresAt,
                  submissionExpiresAt,
                  "windways-v2",
                  `quest_v2b${suffix}`.slice(0, 40)
                ]
              )
          );
        }
        const record = (/** @type {string} */ key, /** @type {string} */ runId, /** @type {boolean} */ accepted) =>
          store.recordSubmission(owner, {
            idempotencyKey: key,
            runId,
            accepted,
            outcome: accepted ? "won" : "lost",
            score: accepted ? 10 : 0,
            moves: 1,
            elapsedMs: 1000,
            ...(accepted ? { replayResult: { status: "won" } } : {})
          });

        await expect(store.findRejectedRun(owner, rejectedRun)).resolves.toBe(false);
        await record(`offline_key_a_${suffix}`.slice(0, 60), rejectedRun, false);
        await record(`offline_key_b_${suffix}`.slice(0, 60), acceptedRun, true);

        await expect(store.findRejectedRun(owner, rejectedRun)).resolves.toBe(true);
        await expect(store.findRejectedRun(owner, acceptedRun)).resolves.toBe(false);
        // Row-level security: another Explorer reads the Run as unrejected.
        await expect(store.findRejectedRun(peer, rejectedRun)).resolves.toBe(false);
      } finally {
        await adminPool.query(
          `DELETE FROM offline_run_receipts WHERE run_id = ANY($1)`,
          [[rejectedRun, acceptedRun]]
        );
        await adminPool.query(
          `DELETE FROM players WHERE clerk_user_id = ANY($1)`,
          [[owner, peer]]
        );
      }
    });
  }
);
