# 0069 — Ruleset generation 2 activation and the database start check

Status: Accepted (2026-11-30)

The premium rebuild plan (`docs/plans/2026-11-26-premium-rebuild.md` §2.2) names this decision "ADR 0054". That number was never written. This ADR holds the decision, and each "ADR 0054" reference of §2.2 about activation means this ADR. The kept rows of #282 get their own ADR in slice Z1.

## Context

Each merge to `main` deploys production. The production database is at migration `0037`. Migration `0038`, which lets the score and Daily tables hold generation 2 rows, lands in slice Z1, and only the owner applies it. Code that knows the successor revisions must therefore be safe on a `0037` database, and it must turn on only when the database is ready.

## Decision

### Variables

| Variable | Value | Meaning when unset |
| --- | --- | --- |
| `RULESET_GENERATION_2_FROM` | A UTC date, `YYYY-MM-DD` | Off. Accept is off, and the server makes no catalog read. |
| `RULESET_GENERATION_2_OFFER` | `off`, or unset | Offer follows Accept. |
| `RULESET_GENERATION_2_DAILY_FROM` | A UTC date, `YYYY-MM-DD` | Each date is Daily version 1. |

A value that is not a valid date means "off", and the server logs one warning. The server reads the variables through an injected `env` object, as `server/lifetime-config.js` does.

### Accept and Offer

The server evaluates Accept in this order, and it stops at the first "no":

1. `RULESET_GENERATION_2_FROM` is set to a valid date.
2. The current UTC date is on or after that date.
3. The start check gives "present".

Offer is on when Accept is on and `RULESET_GENERATION_2_OFFER` is not `off`. With the variable unset, the start check never runs, so production makes no new database read.

### The start check

The start check has three results: "present", "absent", and "unknown". The query is one exported constant in `server/generation-2-start-check.js`, and a text test keeps this ADR and the constant equal.

```sql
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
```

- "Present": `score_check_lists_successors` and `daily_tables_exist` are true, and `daily_version_limited` is false.
- "Absent": the query answers, and any other combination holds. A missing table gives "absent", never "present".
- "Unknown": the query throws.

The check reads definitions with `pg_get_constraintdef` and `convalidated`, never a constraint name alone, as `db/inspect/migration-ledger.sql` does for `0037`. Migration `0018` writes the Daily CHECK as `CHECK (daily_version = 1)`, and PostgreSQL renders it as `CHECK ((daily_version = 1))`.

### Cache

- "Present" is cached for the life of the server instance.
- "Absent" is cached for at most 60 seconds. The next read after that time reads the catalog again.
- "Unknown" is not cached.

Ops order: the owner applies `0038` before setting `RULESET_GENERATION_2_FROM`. No later migration narrows the score CHECK, so a cached "present" does not go stale in the life of an instance.

### Unknown result

A request that names a successor revision while the check is "unknown" gets a retryable 503, and the server stores nothing. The next request reads again.

- The offline queue keeps a submission after a 503, so an offline Run loses nothing.
- The online score route makes one attempt. An "unknown" read costs that one successor Score Entry. The Run Record stays on the device.

### Daily version

The Daily version of a UTC date depends only on that date and `RULESET_GENERATION_2_DAILY_FROM`. It is 2 on or after that date, and 1 otherwise. No instance state changes it. Version 1 replays on `classic-v1`, and version 2 replays on `classic-v2`. No other pair is legal (N-20).

When the version is 2 and Accept is off, the Daily submit answers a retryable 503, and the board read answers an empty board with status 200.

### First Light and the Tactics Lab

First Light and each Tactics Lab drill stay on generation 1 until slice E7 lands rule 13. Findings B-129 and B-37 stay open on generation 1 until then.

## Consequences

- A merge of E0c changes no production behavior while `RULESET_GENERATION_2_FROM` is unset.
- The live catalog proof, which runs the query against real `0018`, `0037`, and `0038` databases, runs in the database lane (`npm run test:db`). The query-double tests of E0c cover the result logic only.
- Rollback: the owner sets `RULESET_GENERATION_2_OFFER=off`. New Runs start on generation 1. Accept stays on, so a successor Run in flight still finishes and submits.
