# Completion plan: remaining rebuild work and open issues

Date: 2026-11-28. Status: superseded by `docs/plans/2026-11-29-remaining-work-plan.md`.

This plan lists the work that is still to do after the Popup UI run. It maps each open GitHub issue to the slice that closes it. It does not replace the slice tables of `docs/plans/2026-11-26-premium-rebuild.md`. Those tables stay the source of each slice's content and acceptance test.

## 1. State on 2026-11-28

- The Popup plan (`docs/plans/2026-11-27-popup-ui-implementation.md`) is merged through R9 and its follow-ups. Production shows Popup. The last merges are #334, #335 and #336.
- The rebuild milestones M0, M1, M2, M3, M4 and M6 have no merged slice. The git log since 2026-11-26 holds no H, S, P, V, E or Z commit.
- Popup plan §11 step 1 put M0 and M1 before R0a. The run skipped that step. The Popup slices merged with the gate of today, so no golden Run Action Log and no test identity list guard them.
- `src/main.js` has 5220 lines. The M1 target is at most 300 lines.
- No `src/game/engine-gen1/` or `engine-gen2/` directory exists.
- The gate scripts of H3 (test identity list, moved-line check) do not exist.
- Rebuild M5 (Pilot Chart renderer) is replaced by the Popup plan. Only R2g, R3g and R5g remain from it, and each needs M4.

## 2. Open issues and their close condition

13 issues are open. Each already has a reconcile comment that names its slice. No open issue is outdated: each names a rule or a row that the code of today still breaks. So this plan closes no issue now.

| Issue | Title | Slice | Close condition |
| --- | --- | --- | --- |
| #284 | L1: Windway move rule | E4 | E4 merges with R-03 and R-29 green |
| #285 | L2: Warden pursuit | E3 | E3 merges with the telegraph sweep green (N-02, N-28) |
| #286 | L3: Tide Door phase | E4 | E4 merges with R-29 green |
| #287 | L4: Fog and map memory | E1 (state), R2g and R5g (marks) | R5g merges. E1 alone leaves the issue open |
| #288 | L5: Echo placement and route reward | E2 | E2 merges with N-01 green |
| #289 | L6: Loop density | E2 | E2 merges with N-03 green |
| #290 | L7: Twist count scales with size | E2 | E2 merges with N-16 and N-17 green |
| #291 | L8: Bell Lure direction | E3 | E3 merges. PR #334 fixed only the Pulse part; the Lure direction stays open |
| #293 | L10: Labyrinth config in the revision | E0d2, E0e | E0e merges with R-30 green |
| #294 | L11: Receipt revision from the Run grant | V2 | V2 merges with A-52 green |
| #295 | L12: Warden spawn beyond the Intercept radius | E3, E7 | E7 merges with B-129 green |
| #297 | L14: Seed normalization | E0d2, E0e | E0e merges with N-19 green |
| #282 | Windway soft-lock follow-ups | V1, V2, H4, H6, E0e, Z1, Z2 | Z2 merges. The three migration rows and the architecture row stay kept by ADR 0054 |

Each slice PR names its issue with `Closes #n` only when it meets the close condition. A slice that fixes part of an issue posts a comment that names the rows it fixed.

## 3. Order of work

The order follows rebuild §5 "Order", with M5 replaced by the Popup gen2 slices.

### Phase A: M0 Harness

H1, H2, H3, H4, S0, H5, H6. Slice content: rebuild §5 M0.

H2 and H3 come first in practice. Each later slice needs a gate that fails on a rule change and on a dropped test. H2 records golden logs of the Run behavior of today, which includes the Popup slices.

Closes nothing alone. H4 fixes the e2e rows of #282 and H6 adds the lane order step.

### Phase B: M1 Shell split

S1a, S1b, S1c, S1d, S2, S3, S4. Slice content: rebuild §5 M1.

S2 and S3 are mechanical moves. They use the moved-line check of H3. The Popup modules under `src/` (art, board, theme) are already outside `main.js`, so S2 and S3 move only the shell code that is still in `main.js`.

Done when `main.js` has at most 300 lines and the game row has at least 3 KB free.

### Phase C: M2 Play-shell correctness

P1, P2, P3. Slice content: rebuild §5 M2. P2 comes before V1, because V1 needs the log limit rule of P2.

### Phase D: M3 Server validation

V1, V2, V3a, V3c. V1b, V2b and V3b stay parked (§5 of this plan).

V2 closes #294. V1 and V2 fix the score replay row and the receipt rows of #282.

### Phase E: M4 Engine generation 2

E0p, E0a, E0b, E0d1, E0d2, E0c, E0e, E1, E4, E2, E3, E5, E6, E7. This is the table order of rebuild §5 M4. E0c comes after E0d2.

| After slice | Issues that close |
| --- | --- |
| E0e | #293, #297 |
| E4 | #284, #286 |
| E2 | #288, #289, #290 |
| E3 | #285, #291 |
| E7 | #295 |

E1 fixes the state part of #287. Each successor revision stays off in production until the parked steps of §5.

### Phase F: Popup gen2 marks

R2g, R3g, R5g. Slice content: Popup plan §8 rows R2g, R3g and R5g. Each slice carries the capture receipt at 375, 1280 and 1920 px and the impeccable detector result.

R5g closes #287.

### Phase G: M6 Release

Z1 (the freeze merges; the file `0038` parks), Z2. Z2 closes #282 and rewrites `design.md` from the shipped build.

## 4. Deferred items from the Popup run

These items have no issue. Each becomes one ticket of the named phase.

| Item | Phase | Fix |
| --- | --- | --- |
| `onPaletteChange` and the settings `onApply` callbacks each paint the board, so one theme change paints twice | B (S3, Settings move) | One paint per theme change; a renderer test counts the paints |
| A switch between two high-contrast themes with the same color scheme fires no repaint event | B (S3) | The repaint reads the theme id, not only the scheme |
| Stitch design system drift from the shipped Popup tokens | G (Z2) | Z2 updates the Stitch design system from `design.md` |
| One Vitest failure in 2388 tests on the merged main after #335. The rerun passed. The test name was not recorded | A (H3) | H3 adds the flaky retry record. A second failure names the test and gets its own fix ticket |

## 5. Owner steps (parked)

These steps need the owner. The plan does not run them. Each release condition is in rebuild §8.

| Step | Needs |
| --- | --- |
| File `0038`, then the database integration lane, then V1b, V2b, and V3b | A test database URL, or Docker Desktop with a PostgreSQL image |
| Apply `0038` to production (after V3b) | The owner, with `DATABASE_ADMIN_URL` |
| Set `RULESET_GENERATION_2_FROM` and `RULESET_GENERATION_2_DAILY_FROM` in production | The owner, after V3b and `0038` |
| Gate run on Node 22 | The owner permits the Node 22 install |
| Backlog list items 1 to 7 of rebuild §8 (A-11, the platform rows, B-115, B-114) | An owner decision for each item |

## 6. Done condition

- Each slice of Phases A to G is merged, or parked with its §5 step.
- Each issue of §2 is closed by its slice.
- `npm run check` and `npm run test:e2e` pass on main.
- Skill `verify` passes on desktop and mobile.
- No issue is open, except an issue that only a §5 owner step can close. Such an issue gets the label `ready-for-human` and a comment that names the step.

## 7. Review budget

CodeRabbit gives about 1 review per hour. Phases A to G hold about 40 PRs. At one PR per hour, the run needs about 40 hours of wall time. The 30-minute rule applies to each PR: when the refill is over 30 minutes away, the local gate and the local review pass, the PR gets the rule comment, and it merges. Codex engine 2 runs once per PR, before the ready flip.
