# 0076: Generation 2 contact, Questions, score, and events

- Status: Accepted
- Date: 2026-12-01

## Context

Rules 9, 10, 11, and 14 change four parts of the generation 2 Run. Contact with a Warden, the Question flag, the board score, and the event list all change together.

Today a contact always starts a Challenge. A correct answer adds +1 Pulse and +100 score. The first Skip is free. The Gate Warden takes the place of one counted Warden (A-08). A-20 and A-43 record the mismatch with N-04.

The score adds +50 per Echo, +100 per Warden, and +500 for an escape. It ignores Vitality and route length (A-20). The server scores a replay with the generation 1 formula in one path.

`wardensDefeated` counts a Warden each time a correct answer removes it (B-128). A repeated answer can push the count over `wardenCount`. The server bound of `wardenCount` then rejects a valid Run.

An action keeps one `event`. An Echo collection in a Move hides a Challenge start in the same Move (A-27). `provide-question` replaces a live Question and resets the Hint state (A-39).

No generation 2 Run reaches a player. The offer gate `RULESET_GENERATION_2_OFFER` is off in production. Migration 0038 is not applied. The new Run fields need no migration path.

## Decision

### Questions (Rule 10, N-05)

`holdsQuestions(run)` is true when `run.rules.twist` is not `none`. A Quest revision with a Twist holds Questions. Classic Rules (`classic-v2`) and Daily version 2 hold none.

A Run with no Question ignores `config.gateWarden`. The engine returns the state unchanged for a Question action in such a Run. The server rejects a Daily or Classic log that holds a Question action as a whole, with the existing invalid-log error (N-05).

### Contact (Rule 9, N-04, A-20, A-43)

In a Run with no Question, contact costs exactly 1 Vitality. The Warden returns to its spawn. The status stays `active`. At 0 Vitality the Run is `lost`.

In a Question Run, contact starts a Challenge. A correct answer returns the Warden to its spawn. It costs no Vitality, and it gives no Pulse and no score. A wrong answer and a paid Skip each cost 1 Vitality and give a fresh Question (A-07, accepted).

A Run starts with `freeQuestionSkipAvailable: false`, because a free Skip breaks N-04. The Challenge copy states that a wrong answer or a Skip costs 1 Vitality (A-43).

Each Warden stores its `spawn`. A Warden returns to its spawn tile. When the Explorer or another Warden stands on that tile, the Warden takes the nearest free floor tile. A breadth-first search from the spawn finds it, and ties follow the `DIRECTIONS` order. A free tile holds no Explorer and no Warden.

The Warden telegraph (ADR 0072) plans again after each action that changes a Warden position. A contact return and each `answer-question` change a position, so each plans again.

One action can hold two contacts: one before and one after the Warden step. In a Run with no Question each contact costs 1 Vitality. Only one Warden stands on the Explorer tile, so the second contact needs a different Warden.

### Gate Warden (Rule 10, A-08, R-26)

The Gate Warden exists only in a Question Run. It is extra to `wardenCount`. A Quest Run with the Gate Warden holds `wardenCount` Wardens and the Gate Warden. The Gate Warden has no board position. A correct answer breaks the seal and gives no Pulse and no score.

### wardensDefeated (B-128)

`wardensDefeated` counts each distinct Warden that a correct answer returned to its spawn, plus 1 for a defeated Gate Warden. Each Warden carries a `defeated` mark, so a repeated answer counts once. The value stays at or below `wardenCount + 1`. This fits the stored CHECK of 0 to 20.

The server bound in `server/player-validation.js` allows `wardenCount + 1` where the row has the Gate Warden. The replay contract raises its Warden bound by 1.

### Score (Rule 11, N-11, R-20, A-09, A-44)

An escape scores `max(500, 1000 + 100 * Vitality - 10 * max(0, Moves - par))`. A lost Run scores 0. No other action changes the score.

One pure function in `helpers.js` holds the formula. The engine and the server replay use it, so they agree. Generation 1 keeps its formula.

Par is the shortest route that collects each Echo and reaches the Gate. `createRun` computes par once with `findPar`. The validator reads the stored par. The Run stores `par`, and Active Run Recovery checks it.

A-09 is accepted: each Echo stays required for the Gate. A-44 is accepted: no action recovers Vitality.

### Events (Rule 14, N-22, N-23, A-27, A-39)

A generation 2 Run holds `events`. The list resets per action. It holds each event of the action in order. `event` is the last entry. An Echo collection and a Challenge start in one Move give both events.

The shell announcer reads the full list. A generation 1 Run has no list, so the announcer falls back to `event`.

`provide-question` is refused while the Challenge holds a Question. The refusal returns the state unchanged. The action keeps the current `hintRevealed` value.

## Consequences

A fallback Quest Run forces `twist: none`. It therefore holds no Question and no Gate Warden. ADR 0073 exempts the fallback from other rules, and this rule follows it.

The new fields `spawn`, `par`, and `events` are part of a persisted Run. Active Run Recovery rejects a generation 2 Run with no `spawn` or no `par`, and drops it as for any invalid shape.

The score range is 500 to 1,900 at 12 Vitality or less. It fits the stored CHECK of 500 to 3,500.

The golden logs of generation 2 change. Each changed log is regenerated and added to the allowlist.
