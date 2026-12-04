/**
 * Per-budget allowances. Generous on purpose: these protect the database and the
 * question provider from abuse, and normal play must never reach them. The e2e
 * suite is what proves that second half.
 *
 * Windows are fixed, so a full budget can be spent instantly at the start of a
 * window and up to two budgets' worth can cross a boundary. That burst is the
 * accepted behaviour, not an oversight — see
 * `docs/adr/0014-serverless-rate-limits-and-strict-headers.md`.
 *
 * `export.self` is consumed by the phase 6 data-export endpoint.
 */
export const RATE_LIMIT_BUDGETS = {
  // Address-bound. A Classroom behind one address opens the landing page at
  // once, so the allowance sits well above one Explorer's tab sessions.
  "access.visit": { limit: 60, windowMs: 60_000 },
  "guest-run.start": { limit: 20, windowMs: 60_000 },
  "question.fetch": { limit: 30, windowMs: 60_000 },
  // Each admitted start opens a transaction and checks Run Access.
  // `failClosed`: the limiter refuses when its counter store is down (B-119),
  // so a limiter outage never turns every start into an unmetered database call.
  "run.start": { limit: 30, windowMs: 60_000, failClosed: true },
  "offline.receipt": { limit: 10, windowMs: 60_000 },
  "offline.submit": { limit: 5, windowMs: 60_000 },
  "score.submit": { limit: 10, windowMs: 60_000 },
  // The Constellation projection is the one Daily read a Guest may repeat
  // without an identity, and each call costs two definer round trips. Wide
  // enough that reopening the Daily dialog never reaches it.
  "daily.constellation": { limit: 30, windowMs: 60_000 },
  // Anonymous and address-bound. The Global Scoreboard is a public read whose
  // cost grows with the partition, and the partition grows with what players
  // submit, so it cannot stay unmetered.
  "leaderboard.read": { limit: 60, windowMs: 60_000 },
  "lifetime.checkout": { limit: 5, windowMs: 60_000 },
  "lifetime.confirm": { limit: 15, windowMs: 60_000 },
  "profile.write": { limit: 10, windowMs: 60_000 },
  "export.self": { limit: 2, windowMs: 3_600_000 },
  "classroom.create": { limit: 3, windowMs: 3_600_000 },
  "classroom.domain": { limit: 5, windowMs: 3_600_000 },
  "classroom.expedition": { limit: 20, windowMs: 3_600_000 },
  "classroom.grant": { limit: 60, windowMs: 3_600_000 },
  "classroom.invite": { limit: 20, windowMs: 3_600_000 }
};

/** @typedef {keyof typeof RATE_LIMIT_BUDGETS} RateLimitBudget */

export const RATE_LIMIT_BUDGET_NAMES = /** @type {RateLimitBudget[]} */ (
  Object.keys(RATE_LIMIT_BUDGETS).sort()
);

/**
 * Returned whenever no honest decision can be made: no counter store, no
 * identifiable caller, or an unreachable store. Always admits — rate limiting is
 * protective, and refusing play because the limiter is unavailable is worse than
 * not metering.
 *
 * @type {{
 *   allowed: true,
 *   degraded: true,
 *   limit: number,
 *   remaining: number,
 *   retryAfterSeconds: number
 * }}
 */
export const UNMETERED = Object.freeze({
  allowed: true,
  degraded: true,
  limit: 0,
  remaining: 0,
  retryAfterSeconds: 0
});
