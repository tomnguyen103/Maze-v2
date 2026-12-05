/**
 * Database reads used only by the staff workbench. The store returns
 * presentation-safe names and deliberately leaves audit chain hashes behind.
 *
 * @param {{
 *   query: (
 *     sql: string,
 *     values?: unknown[]
 *   ) => Promise<{ rows: Record<string, unknown>[] }>
 * }} pool
 * @param {{ mode?: "test" | "live" }} [options]
 */
export function createAdminStore(pool, { mode = "test" } = {}) {
  return {
    async listUsers() {
      const result = await pool.query(
        `WITH identities AS (
           SELECT clerk_user_id AS user_id FROM players
           UNION
           SELECT user_id FROM user_roles
           UNION
           SELECT clerk_user_id AS user_id FROM player_access
         )
         SELECT i.user_id,
                p.username,
                COALESCE(r.role, 'player') AS role,
                CASE WHEN a.membership_mode = $1 THEN a.membership_state ELSE 'none' END AS membership_state,
                COALESCE(p.created_at, a.created_at, r.created_at) AS created_at
         FROM identities i
         LEFT JOIN players p ON p.clerk_user_id = i.user_id
         LEFT JOIN user_roles r ON r.user_id = i.user_id
         LEFT JOIN player_access a ON a.clerk_user_id = i.user_id
         ORDER BY COALESCE(p.username, i.user_id), i.user_id
         LIMIT 501`,
        [mode]
      );
      return {
        users: result.rows.slice(0, 500).map((row) => ({
          userId: String(row.user_id),
          username: nullableText(row.username),
          role: String(row.role),
          membershipState: String(row.membership_state),
          createdAt: nullableIso(row.created_at)
        })),
        hasMore: result.rows.length > 500
      };
    },

    /** @param {string} userId */
    async membershipFor(userId) {
      const result = await pool.query(
        `SELECT a.clerk_user_id AS user_id,
                CASE WHEN a.membership_mode = $2 THEN a.membership_state ELSE 'none' END AS membership_state,
                CASE WHEN a.membership_mode = $2 THEN a.entitlement_updated_at ELSE NULL END AS entitlement_updated_at,
                purchase.id AS purchase_id,
                purchase.status AS purchase_status,
                purchase.payment_intent_id,
                purchase.created_at AS purchase_created_at
         FROM player_access a
         LEFT JOIN LATERAL (
           SELECT id, status, payment_intent_id, created_at
           FROM lifetime_purchases
           WHERE player_id = a.clerk_user_id
             AND billing_mode = $2
           ORDER BY created_at DESC
           LIMIT 1
         ) purchase ON TRUE
         WHERE a.clerk_user_id = $1`,
        [userId, mode]
      );
      const row = result.rows[0];
      return row
        ? {
            userId: String(row.user_id),
            membershipState: String(row.membership_state),
            entitlementUpdatedAt: nullableIso(row.entitlement_updated_at),
            purchaseId: nullableText(row.purchase_id),
            purchaseStatus: nullableText(row.purchase_status),
            paymentIntentId: nullableText(row.payment_intent_id),
            purchaseCreatedAt: nullableIso(row.purchase_created_at)
          }
        : null;
    },

    /**
     * @param {{ beforeId: number | null, limit: number }} options
     */
    async listAuditEvents({ beforeId, limit }) {
      const result = await pool.query(
        `SELECT id, actor_id, actor_role, action, resource_type, resource_id,
                before, after, created_at
         FROM audit_events
         WHERE ($1::BIGINT IS NULL OR id < $1)
         ORDER BY id DESC
         LIMIT $2`,
        [beforeId, limit]
      );
      return result.rows.map((row) => ({
        id: Number(row.id),
        actorId: String(row.actor_id),
        actorRole: String(row.actor_role),
        action: String(row.action),
        resourceType: String(row.resource_type),
        resourceId: nullableText(row.resource_id),
        before: row.before ?? null,
        after: row.after ?? null,
        createdAt: nullableIso(row.created_at)
      }));
    },

    async dashboardMetrics() {
      // Explorers, lifetime conversions, active memberships, published
      // questions, and dead deliveries are running totals: a snapshot has no
      // natural "vs previous period" comparison, and DASH-01 does not
      // fabricate one for them. Daily active Explorers and Runs started
      // today are period-scoped counts, so a real yesterday figure exists to
      // compare against — the only two tiles that get a delta.
      const result = await pool.query(
        `SELECT (
           SELECT COUNT(*) FROM (
             SELECT clerk_user_id AS user_id FROM players
             UNION
             SELECT user_id FROM user_roles
             UNION
             SELECT clerk_user_id AS user_id FROM player_access
           ) identities
         ) AS explorers,
         (SELECT COUNT(DISTINCT player_id) FROM run_access_grants
          WHERE created_at >= date_trunc('day', now())) AS daily_active_explorers,
         (SELECT COUNT(DISTINCT player_id) FROM run_access_grants
          WHERE created_at >= date_trunc('day', now() - interval '1 day')
            AND created_at < date_trunc('day', now())) AS daily_active_explorers_yesterday,
         (SELECT COUNT(*) FROM run_access_grants
          WHERE created_at >= date_trunc('day', now())) AS runs_started_today,
         (SELECT COUNT(*) FROM run_access_grants
          WHERE created_at >= date_trunc('day', now() - interval '1 day')
            AND created_at < date_trunc('day', now())) AS runs_started_yesterday,
         (SELECT COUNT(*) FROM lifetime_purchases
          WHERE paid_at IS NOT NULL AND billing_mode = 'live') AS lifetime_conversions,
         (SELECT COUNT(*) FROM player_access
          WHERE membership_state = 'active' AND membership_mode = $1) AS active_memberships,
         (SELECT COUNT(*) FROM question_versions
          WHERE status = 'published') AS published_questions,
         (SELECT COUNT(*) FROM webhook_inbox
          WHERE status = 'dead') AS dead_deliveries`,
        [mode]
      );
      const row = result.rows[0] ?? {};
      return {
        explorers: Number(row.explorers ?? 0),
        dailyActiveExplorers: Number(row.daily_active_explorers ?? 0),
        dailyActiveExplorersYesterday: Number(
          row.daily_active_explorers_yesterday ?? 0
        ),
        runsStartedToday: Number(row.runs_started_today ?? 0),
        runsStartedYesterday: Number(row.runs_started_yesterday ?? 0),
        lifetimeConversions: Number(row.lifetime_conversions ?? 0),
        activeMemberships: Number(row.active_memberships ?? 0),
        publishedQuestions: Number(row.published_questions ?? 0),
        deadDeliveries: Number(row.dead_deliveries ?? 0)
      };
    }
  };
}

/** @param {unknown} value */
function nullableText(value) {
  return value === null || value === undefined ? null : String(value);
}

/** @param {unknown} value */
function nullableIso(value) {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : String(value);
}
