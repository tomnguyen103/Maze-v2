import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Pool } from "pg";
import { normalizeDatabaseConnectionString } from "../server/database.js";
import { createOfflineSubmissionStore } from "../server/offline-submission-store.js";
import { createQuestionBankStore } from "../server/question-bank-store.js";
import { getBundledQuestion } from "../src/questions/question-bank.js";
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

    it("keeps the first outcome for a Run recorded under two keys", async () => {
      if (!runtimePool || !adminPool) throw new Error("Pools not initialized.");
      const suffix = randomUUID().replaceAll("-", "");
      const owner = `user_v2r_${suffix}`.slice(0, 40);
      const runId = `offline_v2r_${suffix}`.slice(0, 64);
      const keyA = `offline_key_ra_${suffix}`.slice(0, 60);
      const keyB = `offline_key_rb_${suffix}`.slice(0, 60);
      const issuedAt = new Date();
      const store = createOfflineSubmissionStore(runtimePool);
      const pool = runtimePool;

      try {
        await adminPool.query(
          `INSERT INTO players (clerk_user_id, username, username_key)
           VALUES ($1, $2, $2)`,
          [owner, owner.slice(-12)]
        );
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
                "V2R-SEED",
                "bright-start",
                "b".repeat(64),
                issuedAt,
                new Date(issuedAt.getTime() + 7 * 86_400_000),
                new Date(issuedAt.getTime() + 9 * 86_400_000),
                "windways-v2",
                `quest_v2r${suffix}`.slice(0, 40)
              ]
            )
        );

        await expect(
          store.recordSubmission(owner, {
            idempotencyKey: keyA,
            runId,
            accepted: true,
            outcome: "won",
            score: 10,
            moves: 1,
            elapsedMs: 1000,
            replayResult: { status: "won" }
          })
        ).resolves.toMatchObject({ state: "recorded" });
        await expect(
          store.recordSubmission(owner, {
            idempotencyKey: keyB,
            runId,
            accepted: false,
            outcome: "lost",
            score: 0,
            moves: 1,
            elapsedMs: 1000
          })
        ).resolves.toMatchObject({
          state: "duplicate",
          recorded: { idempotencyKey: keyA, accepted: true, outcome: "won" }
        });

        const rows = await adminPool.query(
          `SELECT idempotency_key FROM offline_pending_submissions WHERE run_id = $1`,
          [runId]
        );
        expect(rows.rows.map((row) => row.idempotency_key)).toEqual([keyA]);
      } finally {
        await adminPool.query(`DELETE FROM offline_run_receipts WHERE run_id = $1`, [runId]);
        await adminPool.query(`DELETE FROM players WHERE clerk_user_id = $1`, [owner]);
      }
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

    it("loads every in-scope version published at or before issue, rollback included", async () => {
      if (!runtimePool || !adminPool) throw new Error("Pools not initialized.");
      const suffix = randomUUID().replaceAll("-", "");
      const inScope = `b120-${suffix}-in`;
      const otherLevel = `b120-${suffix}-lvl`;
      const bundled = getBundledQuestion({
        levelId: "bright-start",
        seed: `B120-${suffix}`,
        wardenId: 0,
        labyrinthNumber: 1,
        questionOrdinal: 0
      });
      const band = String(bundled.difficultyBand);
      const content = (/** @type {string} */ id, /** @type {number} */ version) => ({
        ...bundled,
        id,
        reviewedRevisionId: `database:${id}:v${version}`
      });
      const ordinal = 20_000 + Math.floor(Math.random() * 10_000);
      try {
        await adminPool.query(
          `INSERT INTO questions (id, level_id, difficulty_band, question_ordinal)
           VALUES ($1, 'bright-start', $3, $4), ($2, 'trail-scout', $3, $4)`,
          [inScope, otherLevel, band, ordinal]
        );
        // v1 was live, v3 was published then demoted by a rollback to v2, and
        // v4 is published after the receipt was issued.
        for (const [id, version, status, publishedAt] of [
          [inScope, 1, "draft", "2026-07-01T00:00:00Z"],
          [inScope, 2, "published", "2026-07-10T00:00:00Z"],
          [inScope, 3, "draft", "2026-07-05T00:00:00Z"],
          [inScope, 4, "draft", "2026-09-01T00:00:00Z"],
          [otherLevel, 1, "published", "2026-07-01T00:00:00Z"]
        ]) {
          await adminPool.query(
            `INSERT INTO question_versions
               (question_id, version, status, content, edited_by, published_at)
             VALUES ($1, $2, $3, $4::jsonb, 'b120-test', $5::timestamptz)`,
            [id, version, status, JSON.stringify(content(String(id), Number(version))), publishedAt]
          );
        }

        const rows = await createQuestionBankStore(
          runtimePool
        ).publishedQuestionRevisionsForScope({
          levelId: "bright-start",
          difficultyBand: band,
          publishedBefore: "2026-07-15T00:00:00.000Z",
          // Name v1 to v4 and the other Level's card: scope and cutoff still
          // drop v4 and the other Level; v2 and v3 stay only because named.
          revisions: [
            { questionId: inScope, version: 1 },
            { questionId: inScope, version: 2 },
            { questionId: inScope, version: 3 },
            { questionId: inScope, version: 4 },
            { questionId: otherLevel, version: 1 }
          ]
        });

        expect(
          rows
            .map((row) => row.question.reviewedRevisionId)
            .filter((id) => String(id).includes(suffix))
        ).toEqual([
          `database:${inScope}:v1`,
          `database:${inScope}:v2`,
          `database:${inScope}:v3`
        ]);
      } finally {
        await adminPool.query(`DELETE FROM questions WHERE id = ANY($1)`, [
          [inScope, otherLevel]
        ]);
      }
    });
  }
);
