-- 0039: Class Expedition License failed-checkout release and same-second
-- webhook precedence.
-- Apply with DATABASE_ADMIN_URL after migration 0038. Do not apply from app
-- startup.
--
-- Problem:
--   1. A failed Stripe Checkout creation calls
--      transition_class_expedition_license(purchase_id, 'failed', 0) to release
--      the reserved 'pending' row. Migration 0021 rejected p_event_created <= 0
--      and required state_event_created < p_event_created, so the pending row
--      stayed locked forever under class_expedition_licenses_one_base_idx.
--   2. Strict state_event_created < p_event_created silently drops a second
--      Stripe webhook delivered in the same Unix second (for example paid
--      followed by disputed or refunded).
--
-- Fix:
--   Replace activate_class_expedition_license and
--   transition_class_expedition_license so that:
--   - p_status = 'failed' with p_event_created = 0 releases a 'pending' row
--     at state_event_created = 0; every other status still rejects
--     p_event_created <= 0, and negative timestamps are always rejected.
--   - activate_class_expedition_license accepts a released ('failed', 0) row
--     so a verified paid Stripe webhook can still recover a checkout that timed
--     out or failed response validation after Stripe created the session.
--   - Verified full refunds ('refunded', p_event_created > 0) supersede any
--     non-refunded row regardless of event clock order while retaining
--     GREATEST(state_event_created, p_event_created).
--   - Same-second events (state_event_created = p_event_created, > 0) advance
--     strictly along status precedence:
--       pending/open (0) < failed/expired (1) < paid (2) < disputed (3) < refunded (4).
--   - Dispute-won (disputed -> paid) requires strictly newer
--     p_event_created > state_event_created.
--   - Terminal refunded rows never regress, expired rows never resurrect into
--     paid or disputed, and paid/disputed rows never regress to expired/failed.
--   - SECURITY DEFINER, SET search_path, ownership, and runtime GRANT stay
--     identical to migration 0021.

BEGIN;

GRANT CREATE ON SCHEMA public TO echo_maze_tenant_owner;

CREATE OR REPLACE FUNCTION activate_class_expedition_license(
  p_purchase_id UUID,
  p_checkout_session_id TEXT,
  p_payment_intent_id TEXT,
  p_amount INTEGER,
  p_currency TEXT,
  p_event_created BIGINT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  target_expedition_id TEXT;
  target_kind TEXT;
  target_status TEXT;
  target_event_created BIGINT;
  applied BOOLEAN;
BEGIN
  IF p_purchase_id IS NULL
     OR p_amount IS NULL OR p_amount <= 0
     OR p_currency IS DISTINCT FROM 'usd'
     OR p_event_created IS NULL OR p_event_created <= 0 THEN
    RAISE EXCEPTION 'Invalid Class Expedition License activation input.';
  END IF;

  SELECT expedition_id, kind, status, state_event_created
  INTO target_expedition_id, target_kind, target_status, target_event_created
  FROM public.class_expedition_licenses
  WHERE id = p_purchase_id
  FOR UPDATE;

  IF target_kind = 'base'
     AND (
       target_status IN ('pending', 'open')
       OR (target_status = 'failed' AND target_event_created = 0)
     )
     AND target_event_created < p_event_created THEN
    -- A verified paid Checkout supersedes any unpaid replacement reservation
    -- holding the single base slot; an already-paid base row is untouched and
    -- still protected by class_expedition_licenses_one_base_idx.
    UPDATE public.class_expedition_licenses
    SET
      status = 'failed',
      updated_at = NOW()
    WHERE expedition_id = target_expedition_id
      AND kind = 'base'
      AND id <> p_purchase_id
      AND status IN ('pending', 'open');
  END IF;

  UPDATE public.class_expedition_licenses
  SET
    status = 'paid',
    checkout_session_id = COALESCE(p_checkout_session_id, checkout_session_id),
    payment_intent_id = COALESCE(p_payment_intent_id, payment_intent_id),
    amount = p_amount,
    currency = p_currency,
    state_event_created = p_event_created,
    updated_at = NOW()
  WHERE id = p_purchase_id
    AND (
      status IN ('pending', 'open')
      OR (status = 'failed' AND state_event_created = 0)
    )
    AND state_event_created < p_event_created
  RETURNING TRUE INTO applied;

  IF applied IS DISTINCT FROM TRUE THEN
    RETURN EXISTS (
      SELECT 1
      FROM public.class_expedition_licenses
      WHERE id = p_purchase_id AND status = 'paid'
    );
  END IF;

  RETURN TRUE;
END;
$$;

CREATE OR REPLACE FUNCTION transition_class_expedition_license(
  p_purchase_id UUID,
  p_status TEXT,
  p_event_created BIGINT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  applied BOOLEAN;
BEGIN
  IF p_purchase_id IS NULL
     OR p_status NOT IN ('paid', 'refunded', 'disputed', 'expired', 'failed')
     OR p_event_created IS NULL
     OR p_event_created < 0
     OR (p_event_created = 0 AND p_status <> 'failed') THEN
    RAISE EXCEPTION 'Invalid Class Expedition License transition input.';
  END IF;

  UPDATE public.class_expedition_licenses
  SET
    status = p_status,
    state_event_created = GREATEST(state_event_created, p_event_created),
    updated_at = NOW()
  WHERE id = p_purchase_id
    -- A dispute resolution may reinstate a disputed License or advance the
    -- clock of an already-paid License (when charge.dispute.closed won arrives
    -- before charge.dispute.created), and never resurrects refunded/expired.
    AND (p_status <> 'paid' OR status IN ('paid', 'disputed'))
    AND status <> 'refunded'
    AND NOT (status = 'expired' AND p_status = 'disputed')
    AND NOT (status IN ('paid', 'disputed') AND p_status IN ('expired', 'failed'))
    AND (
      (
        p_event_created = 0
        AND p_status = 'failed'
        AND status = 'pending'
        AND state_event_created = 0
      )
      OR (
        p_event_created > 0
        AND (
          p_status = 'refunded'
          OR state_event_created < p_event_created
          OR (
            state_event_created = p_event_created
            AND (
              CASE p_status
                WHEN 'failed' THEN 1
                WHEN 'expired' THEN 1
                WHEN 'paid' THEN 2
                WHEN 'disputed' THEN 3
                WHEN 'refunded' THEN 4
                ELSE -1
              END
            ) > (
              CASE status
                WHEN 'pending' THEN 0
                WHEN 'open' THEN 0
                WHEN 'failed' THEN 1
                WHEN 'expired' THEN 1
                WHEN 'paid' THEN 2
                WHEN 'disputed' THEN 3
                WHEN 'refunded' THEN 4
                ELSE -1
              END
            )
          )
        )
      )
    )
  RETURNING TRUE INTO applied;

  RETURN applied IS NOT DISTINCT FROM TRUE;
END;
$$;

ALTER FUNCTION activate_class_expedition_license(
  UUID, TEXT, TEXT, INTEGER, TEXT, BIGINT
) OWNER TO echo_maze_tenant_owner;
ALTER FUNCTION transition_class_expedition_license(UUID, TEXT, BIGINT)
  OWNER TO echo_maze_tenant_owner;

REVOKE ALL ON FUNCTION activate_class_expedition_license(
  UUID, TEXT, TEXT, INTEGER, TEXT, BIGINT
) FROM PUBLIC;
REVOKE ALL ON FUNCTION transition_class_expedition_license(
  UUID, TEXT, BIGINT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION activate_class_expedition_license(
  UUID, TEXT, TEXT, INTEGER, TEXT, BIGINT
) TO echo_maze_runtime;
GRANT EXECUTE ON FUNCTION transition_class_expedition_license(
  UUID, TEXT, BIGINT
) TO echo_maze_runtime;

REVOKE CREATE ON SCHEMA public FROM echo_maze_tenant_owner;

COMMIT;
