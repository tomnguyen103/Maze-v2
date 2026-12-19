import { vi } from "vitest";

/**
 * @param {{
 *   access?: { free_runs_used: number, membership_state: string },
 *   existingGrant?: {
 *     run_id: string,
 *     seed: string,
 *     level_id: string,
 *     labyrinth_number: number,
 *     grant_source?: string
 *   } | null
 * }} [input]
 */
export function createTransactionalPool({
  access = { free_runs_used: 0, membership_state: "none" },
  existingGrant = null
} = {}) {
  const grants = new Map();
  if (existingGrant) {
    grants.set(existingGrant.run_id, {
      grant_source: "free",
      ...existingGrant
    });
  }
  const client = {
    query: vi.fn(async (sql, values = []) => {
      if (sql.includes("SELECT free_runs_used")) {
        return { rows: [access] };
      }
      if (
        sql.includes("FROM run_access_grants") &&
        sql.includes("SELECT")
      ) {
        const grant = grants.get(String(values[1]));
        return { rows: grant ? [grant] : [] };
      }
      if (sql.includes("INSERT INTO run_access_grants")) {
        grants.set(String(values[1]), {
          run_id: values[1],
          seed: values[2],
          level_id: values[3],
          labyrinth_number: values[4],
          grant_source: sql.includes("'lifetime'") ? "lifetime" : "free"
        });
        return { rows: [] };
      }
      if (sql.includes("RETURNING free_runs_used")) {
        access.free_runs_used += 1;
        return { rows: [{ free_runs_used: access.free_runs_used }] };
      }
      return { rows: [] };
    }),
    release: vi.fn()
  };
  const pool = {
    query: vi.fn(async () => ({ rows: [access] })),
    connect: vi.fn(async () => client)
  };
  return { client, pool };
}
