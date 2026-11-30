import { withTenantContext } from "./tenant-context.js";

/** One Daily date holds one `daily_version` (V3b). */
export class DailyVersionMismatchError extends Error {
  constructor() {
    super("This Daily version does not match the Verified Daily Board for that date.");
    this.name = "DailyVersionMismatchError";
  }
}

/** @param {Record<string, unknown>} row */
function mapEntry(row) {
  return {
    ...(row.rank === undefined ? {} : { rank: Number(row.rank) }),
    username: String(row.username),
    score: Number(row.score),
    moves: Number(row.moves)
  };
}

/**
 * The stored response of one submission, or null when the key is new.
 *
 * @param {{ query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }} database
 * @param {string} userId
 * @param {{ idempotencyKey: string, date: string, username: string }} entry
 */
async function readStoredSubmission(database, userId, entry) {
  const existing = await database.query(
    `SELECT
       submissions.response_score AS score,
       submissions.response_moves AS moves,
       submissions.best_result
     FROM verified_daily_submissions AS submissions
     WHERE submissions.player_id = $1
       AND submissions.daily_date = $2::date
       AND submissions.idempotency_key = $3
     LIMIT 1`,
    [userId, entry.date, entry.idempotencyKey]
  );
  if (!existing.rows[0]) return null;
  return {
    duplicate: true,
    improved: false,
    // Rows stored before N-08 can hold "improved", so the read keeps it.
    bestResult:
      /** @type {"created" | "improved" | "unchanged"} */ (
        existing.rows[0].best_result
      ),
    entry: mapEntry({ ...existing.rows[0], username: entry.username })
  };
}

/**
 * @param {{
 *   query: (
 *     sql: string,
 *     values?: unknown[]
 *   ) => Promise<{ rows: Record<string, unknown>[] }>,
 *   connect?: () => Promise<{
 *     query: (
 *       sql: string,
 *       values?: unknown[]
 *     ) => Promise<{ rows: Record<string, unknown>[] }>,
 *     release: (destroy?: boolean) => void
 *   }>
 * }} pool
 */
export function createDailyStore(pool) {
  return {
    /**
     * Read-only retry check, so the route can skip the replay of a key it
     * already answered (B-111).
     *
     * @param {string} userId
     * @param {{ idempotencyKey: string, date: string, username: string }} entry
     */
    async findSubmission(userId, entry) {
      if (!pool.connect) {
        throw new Error("Verified Daily storage requires a transactional pool.");
      }
      const transactionalPool =
        /** @type {typeof pool & { connect: NonNullable<typeof pool.connect> }} */ (
          pool
        );
      return withTenantContext(
        transactionalPool,
        { explorerId: userId, classroomId: null },
        (database) => readStoredSubmission(database, userId, entry)
      );
    },

    /** @param {string} date @param {number} [limit] @param {number} [dailyVersion] */
    async getLeaderboard(date, limit = 10, dailyVersion = 1) {
      const result = await pool.query(
        `SELECT
           ROW_NUMBER() OVER (
             ORDER BY
               entries.score DESC,
               entries.moves ASC,
               entries.achieved_at ASC,
               entries.player_id ASC
           ) AS rank,
           players.username,
           entries.score,
           entries.moves
         FROM verified_daily_entries AS entries
         JOIN players ON players.clerk_user_id = entries.player_id
         WHERE entries.daily_date = $1::date
           AND entries.daily_version = $3
         ORDER BY
           entries.score DESC,
           entries.moves ASC,
           entries.achieved_at ASC,
           entries.player_id ASC
         LIMIT $2`,
        [date, Math.min(10, Math.max(1, Math.trunc(limit))), dailyVersion]
      );
      return result.rows.map(mapEntry);
    },

    /**
     * @param {string} userId
     * @param {{
     *   idempotencyKey: string,
     *   date: string,
     *   dailyVersion: number,
     *   username: string,
     *   score: number,
     *   wardensDefeated: number,
     *   echoesCollected: number,
     *   moves: number,
     *   elapsedMs: number
     * }} entry
     */
    async submitVerifiedEntry(userId, entry) {
      if (!pool.connect) {
        throw new Error("Verified Daily storage requires a transactional pool.");
      }
      const transactionalPool =
        /** @type {typeof pool & { connect: NonNullable<typeof pool.connect> }} */ (
          pool
        );
      return withTenantContext(
        transactionalPool,
        { explorerId: userId, classroomId: null },
        async (database) => {
          const values = [
            userId,
            entry.date,
            entry.idempotencyKey,
            entry.dailyVersion,
            entry.score,
            entry.wardensDefeated,
            entry.echoesCollected,
            entry.moves,
            entry.elapsedMs
          ];
          // V3b: serialise every submission of one date, so the version check
          // below cannot race a concurrent first entry of another Explorer.
          await database.query(
            `SELECT pg_advisory_xact_lock(
               hashtextextended('daily-date:' || $1::text, 0)
             )`,
            [entry.date]
          );
          const duplicate = await readStoredSubmission(database, userId, entry);
          if (duplicate) return duplicate;

          const previous = await database.query(
            `SELECT
               entries.score,
               entries.moves
             FROM verified_daily_entries AS entries
             WHERE entries.player_id = $1
               AND entries.daily_date = $2::date
             FOR UPDATE OF entries`,
            [userId, entry.date]
          );
          const previousBest = previous.rows[0] ?? null;
          // N-08: the first escaped Verified Run of a date is final.
          const candidateImproves = previousBest === null;
          /** @type {"created" | "unchanged"} */
          const bestResult = candidateImproves ? "created" : "unchanged";
          const responseScore = candidateImproves
            ? entry.score
            : Number(previousBest?.score);
          const responseMoves = candidateImproves
            ? entry.moves
            : Number(previousBest?.moves);

          // The entries table is the source: everyone can read it, so the
          // version check sees the row of every Explorer for the date.
          const priorVersion = await database.query(
            `SELECT daily_version FROM verified_daily_entries
             WHERE daily_date = $1::date
             LIMIT 1`,
            [entry.date]
          );
          if (
            priorVersion.rows[0] &&
            Number(priorVersion.rows[0].daily_version) !== entry.dailyVersion
          ) {
            throw new DailyVersionMismatchError();
          }

          await database.query(
            `INSERT INTO verified_daily_submissions (
               player_id,
               daily_date,
               idempotency_key,
               daily_version,
               score,
               wardens_defeated,
               echoes_collected,
               moves,
               elapsed_ms,
               best_result,
               response_score,
               response_moves
             )
             VALUES (
               $1, $2::date, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
             )`,
            [...values, bestResult, responseScore, responseMoves]
          );
          /** @type {Record<string, unknown> | null} */
          let stored = previousBest
            ? { ...previousBest, username: entry.username }
            : null;
          if (candidateImproves) {
            const promoted = await database.query(
              `WITH upserted AS (
                 INSERT INTO verified_daily_entries (
                   player_id,
                   daily_date,
                   daily_version,
                   source_idempotency_key,
                   score,
                   wardens_defeated,
                   echoes_collected,
                   moves,
                   elapsed_ms
                 )
                 VALUES ($1, $2::date, $4, $3, $5, $6, $7, $8, $9)
                 ON CONFLICT (player_id, daily_date) DO NOTHING
                  RETURNING score, moves
                )
                SELECT score, moves
                FROM upserted`,
               values
             );
            stored = promoted.rows[0]
              ? { ...promoted.rows[0], username: entry.username }
              : null;
          }
          if (!stored) {
            throw new Error("Verified Daily entry could not be saved.");
          }
          return {
            duplicate: false,
            improved: candidateImproves,
            bestResult,
            entry: mapEntry(stored)
          };
        }
      );
    }
  };
}
