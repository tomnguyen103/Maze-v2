/**
 * The ADR 0069 catalog query. One text test keeps it equal to the ADR.
 */
export const GENERATION_2_START_CHECK_SQL = `
SELECT
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = to_regclass('public.score_entries')
      AND contype = 'c'
      AND convalidated
      AND pg_get_constraintdef(oid) LIKE '%''classic-v2''%'
      AND pg_get_constraintdef(oid) LIKE '%''echo-hush-v2''%'
      AND pg_get_constraintdef(oid) LIKE '%''windways-v3''%'
      AND pg_get_constraintdef(oid) LIKE '%''echo-bridges-v2''%'
      AND pg_get_constraintdef(oid) LIKE '%''tide-doors-v2''%'
      AND pg_get_constraintdef(oid) LIKE '%''warden-bells-v2''%'
  ) AS score_check_lists_successors,
  to_regclass('public.verified_daily_submissions') IS NOT NULL
    AND to_regclass('public.verified_daily_entries') IS NOT NULL
    AS daily_tables_exist,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid IN (
        to_regclass('public.verified_daily_submissions'),
        to_regclass('public.verified_daily_entries')
      )
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%(daily_version = 1)%'
  ) AS daily_version_limited
`.trim();

/** @typedef {"present" | "absent" | "unknown"} StartCheckResult */

const ABSENT_TTL_MS = 60_000;

/**
 * @param {{
 *   query: (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>,
 *   now?: () => number
 * }} options
 */
export function createGeneration2StartCheck({ query, now = () => Date.now() }) {
  let presentCached = false;
  /** @type {number | null} */
  let absentUntil = null;
  /** @type {Promise<StartCheckResult> | null} */
  let inFlight = null;

  /** @returns {Promise<StartCheckResult>} */
  async function ask() {
    try {
      const row = (await query(GENERATION_2_START_CHECK_SQL)).rows[0];
      return row?.score_check_lists_successors === true &&
        row.daily_tables_exist === true &&
        row.daily_version_limited === false
        ? "present"
        : "absent";
    } catch {
      return "unknown";
    }
  }

  /** @returns {Promise<StartCheckResult>} */
  async function read() {
    if (presentCached) return "present";
    if (absentUntil !== null && now() < absentUntil) return "absent";
    inFlight ??= ask().then((result) => {
      if (result === "present") presentCached = true;
      else if (result === "absent") absentUntil = now() + ABSENT_TTL_MS;
      return result;
    }).finally(() => {
      inFlight = null;
    });
    return inFlight;
  }

  return { read };
}
