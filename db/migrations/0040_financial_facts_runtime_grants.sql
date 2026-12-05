-- 0040: Financial Facts runtime grants.
-- Grant SELECT, INSERT, and UPDATE on financial_facts to echo_maze_runtime.
--
-- Rollback: REVOKE SELECT, INSERT, UPDATE ON TABLE financial_facts FROM echo_maze_runtime;

BEGIN;

SET LOCAL lock_timeout = '3s';

REVOKE ALL ON TABLE financial_facts FROM PUBLIC, echo_maze_runtime;
GRANT SELECT, INSERT, UPDATE ON TABLE financial_facts TO echo_maze_runtime;

COMMIT;
