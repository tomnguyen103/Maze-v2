# 0073: Generator validator and fallback Labyrinth

- Status: Accepted
- Date: 2026-11-30

## Context

The generation 2 generator builds a Labyrinth, places Echoes, Wardens and Twist pieces, and returns the Run. Some seeds give a Run that breaks a rule. A seed can leave an Echo that the Explorer cannot reach (B-127, a short `pickEntities` list), or leave no shortcut gap (B-126). Slice E0e adds a validator (N-19) so that no such Run starts.

## Decision

### Validator

`validateRun` in `src/game/engine-gen2/validator.js` returns the id of each broken rule. An empty list means the Run is valid.

- R-01: the Explorer reaches each Echo.
- R-02: the Explorer reaches the Gate.
- R-03 and R-21: every tile that the Explorer reaches, with the Windways and shortcuts of the Run, still reaches each objective. A Bridge or Tide Door Run reports R-21.
- R-30: the Run holds exactly the counts of its config row.

### Retry

The generator tries the seed once. A failed seed retries with the derived seed `<seed>:try:<n>` for n = 1 to 16, which gives at most 17 tries. The first valid Run wins. A retried Run carries `attempt: n`.

### Fallback

After the last failed try, the generator returns the plain fallback Labyrinth:

- a perfect maze (no loop passages),
- the Twist `none`, so no Windway, Bridge, Tide Door or Signal Bell,
- the Echoes and Wardens of the config row that fit, placed by the same seed,
- `fallback: true` on the Run.

The fallback needs no validation, because a perfect maze has one path between any two tiles. `createRun` never throws on this path, and the server replay builds the same Run from the same seed and config. A restart keeps `attempt` and `fallback`.

### Placement

The generator code (entry, validator, generator, config rows) loads in the chunk `gen2-generator`, next to the engine. The generator imports the engine, never the reverse. The engine core stays free of retry logic, so the generation 1 parity tests that call the core `createRun` do not change.

## Consequences

- A seed never blocks a Run, on the client or on the server.
- A fallback Run has no Twist. The result card and the Score Entry still name the revision of the Run.
- The golden logs of `tests/fixtures/gen2-golden-*.json` pin the first valid Run of each revision. The allowlist gate of `scripts/check-gen2-golden-allowlist.mjs` fails a changed hash unless the branch allowlist names the log id with the new hash (ADR 0070).
