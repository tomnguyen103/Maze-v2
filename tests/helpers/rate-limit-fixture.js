/**
 * In-memory stand-in for the atomic `INSERT ... ON CONFLICT` upsert. It applies
 * the same window-reset rule the SQL does, so the limiter's arithmetic is under
 * test rather than the driver's.
 *
 * @param {{ fail?: boolean }} [options]
 */
export function createFakeStore(options = {}) {
  /** @type {Map<string, { windowStart: string, count: number }>} */
  const rows = new Map();
  /** @type {{ key: string, windowStart: string }[]} */
  const calls = [];
  return {
    rows,
    calls,
    /**
     * @param {string} key
     * @param {string} windowStart
     */
    async increment(key, windowStart) {
      calls.push({ key, windowStart });
      if (options.fail) {
        throw new Error("database unreachable");
      }
      const existing = rows.get(key);
      if (!existing) {
        rows.set(key, { windowStart, count: 1 });
        return { count: 1, windowStart };
      }
      // Mirrors the SQL: reset only when the stored window is strictly older,
      // and take GREATEST so a late request cannot rewind the window.
      const settled =
        existing.windowStart > windowStart ? existing.windowStart : windowStart;
      const count = existing.windowStart < windowStart ? 1 : existing.count + 1;
      rows.set(key, { windowStart: settled, count });
      return { count, windowStart: settled };
    }
  };
}
