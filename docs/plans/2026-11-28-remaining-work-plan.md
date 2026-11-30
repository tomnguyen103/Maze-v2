# Remaining work plan: rebuild completion and zero open issues

Date: 2026-11-28. Status: superseded by `docs/plans/2026-11-29-remaining-work-plan.md`.

This plan is the execution order for the work that is still to do. The slice content and the acceptance tests stay in `docs/plans/2026-11-28-completion-plan.md` and `docs/plans/2026-11-26-premium-rebuild.md`. This plan adds the state after the stopped run, the carry-overs, and one resolution path for each open issue. The run ends when GitHub shows no open issue.

## 1. State after the stopped run

- Phase A batch A is merged as PR 337 (49a3b91).
- Phase A batch B is committed on the local branch `chore/m0-harness-proofs`. The branch holds 2 commits, 9cdd03e and e47b85e. The branch is not pushed.
- The builder gate on e47b85e gives 2511 passed and 33 skipped.
- These checks did not run on e47b85e: `npm run sweep` with the Pulse and Ring Bell expansion, `npm run check`, and the Engine 1 delta review.
- The last full sweep on 9cdd03e passed 6 of 6 engine cases in 962 s. tide-doors-v1 takes 462 s of that time.
- The files `server/run-replay.js`, `src/game/canvas-renderer.js` and `src/game/trail-compass.js` show as modified because of line endings only. They have no content diff. Do not stage them.
- Phases B to G have no merged slice.
- No GitHub issue was closed by the stopped run.

## 2. Issue audit on 2026-11-28

Each open issue was checked against the code on the batch B branch. Each finding is still present, so no issue is outdated. Each issue stays open until its slice merges.

| Issue | Finding still present | Evidence | Closing slice |
| :-- | :-- | :-- | :-- |
| #282 | 9 rows of 13 | 4 rows are fixed: the `offline-continuity-runtime.js` fallback is gone, `docs/SETUP.md` lists 0035 before 0037, ADR 0053 no longer says "until it reloads", and the score replay row moves to V1 | V1, V2, H4, H6, E0e, Z1, Z2 |
| #284 | A-04, A-38, A-51, A-46 | The Windway lookup in `resolveMove` still keys on the source tile only | E4 |
| #285 | A-06, A-02, A-54, A-48, A-49 | PR #334 fixed only the Pulse part of A-48 | E3 |
| #286 | A-03, A-23 | No wait action exists | E4 |
| #287 | A-05, A-24, A-25 | `revealKeys` has no wall test | E1, then R5g |
| #288 | A-09, A-10, A-47, A-50 | `pickEntities` ignores the Gate and the branches | E2 |
| #289 | A-13 | `generateLabyrinth` still opens `floor(size / 4)` loop walls | E2 |
| #290 | A-30 | Each Twist count is a fixed 2 | E2 |
| #291 | A-21, A-42 | The Lure direction is unchanged | E3 |
| #293 | A-31 | The revision names only the Twist | E0d2, E0e |
| #294 | A-52 | The offline receipt binds the revision that the client sends | V2 |
| #295 | A-41 | `HUNT_DISTANCE` is 7 and `INTERCEPT_DISTANCE` is 10 | E3, E7 |
| #297 | A-53 | `normalizeSeed` returns an empty string for a non-ASCII seed | E0d2, E0e |

Issues #284 to #297 change from `needs-triage` to `ready-for-agent`. Each gets a comment that names its slice.

## 3. Order of work

### Step 1: Finish Phase A batch B

1. Run `npm run sweep` in the background. All engine cases must pass.
2. Run `npm run check`.
3. Run the Engine 1 delta review on e47b85e. Fix each finding at Medium or above.
4. Run Engine 2 (Codex) once on the branch.
5. Push, open the PR, and follow the CodeRabbit wait protocol and the 30-minute rule.
6. Merge, delete the branch on both sides, and write the debrief.

### Step 2: Phase A batch C

Batch C holds H4, S0 and H6 of the completion plan. It also takes these carry-overs:

| Carry-over | Fix |
| :-- | :-- |
| R-05: the Gate in-Fog test passes when its guard is mutated, because the baseline Gate at 9,9 paints anyway | Move the Gate off the revealed area in the fixture, then prove the test goes red on the mutation |
| R-17: the red proof fails at file load, not at the assertion | Rewrite the mutation so the file loads and the R-17 assertion fails |
| B-39: `tests/no-soft-lock.test.js` keeps a 300 s timeout and takes 69.5 s | Inject the clock and fix the step counts, then lower the timeout |
| US-03.5: no full single-worker timing | Record the full single-worker run time in the receipt |
| US-03.3: no test pins `--max-warnings 0` or the `scripts/**/*.mjs` typecheck include | Add a config test for both |
| Flaky Vitest failure after #335 (completion plan §4) | H3 records the retry. A second failure names the test and gets its own ticket |

H4 closes the e2e rows of #282. H6 adds the database lane order step of #282.

### Step 3: Phases B to G

Run the phases in this order. Each phase uses the slice table of the completion plan §3.

| Phase | Slices | Issues it closes |
| :-- | :-- | :-- |
| B M1 Shell split | S1a to S1d, S2, S3, S4, plus the two theme repaint items of completion plan §4 | none |
| C M2 Play shell | P1, P2, P3 | none |
| D M3 Server validation | V1, V2, V3a, V3c | #294 |
| E M4 Engine gen2 | E0p to E7 | #284, #285, #286, #288, #289, #290, #291, #293, #295, #297 |
| F Popup gen2 marks | R2g, R3g, R5g | #287 |
| G M6 Release | Z1, Z2 | #282 |

Each E slice that changes a rule writes its ADR before the code. Slice E0c writes ADR 0054 (the DB start-check catalog query contract and kept #282 decisions) before E0c code starts; E7 adds an addendum if needed, and Z1 references ADR 0054. New rule ADRs take the next free numbers after 0067 (0068+).

### Step 4: Close the issues

- A slice PR body names each issue it closes with `Closes #N`. The merge closes the issue.
- For an issue that the merge does not close, run `GH_TOKEN="" gh issue close N --comment "<reason>"`. The comment names the PR and the test that proves the fix.
- A finding kept by decision gets an ADR. The close comment names the ADR.

## 4. Owner steps

These steps need the owner. The run does not do them.

| Step | Needs |
| :-- | :-- |
| File `0038`, then the database integration lane, then V1b, V2b, and V3b | A test database URL, or Docker Desktop with a PostgreSQL image |
| Apply `0038` to production (after V3b) | The owner, with `DATABASE_ADMIN_URL` |
| Set `RULESET_GENERATION_2_FROM` and `RULESET_GENERATION_2_DAILY_FROM` in production | The owner, after V3b and `0038` |
| Gate run on Node 22 | The owner permits the Node 22 install |

An issue row that only an owner step can fix does not keep its issue open. The row moves to this table, and the issue closes with a comment that names the row. This keeps the end condition of §5.

## 5. Done condition

- Each slice of Phases A to G is merged, or parked with a §4 owner step.
- `npm run check` and `npm run test:e2e` pass on main.
- Skill `verify` passes on desktop and mobile, with screenshots at 375, 1280 and 1920 px.
- `GH_TOKEN="" gh issue list --state open` returns no issue.

## 6. Review budget

CodeRabbit refills about 1 review per 40 minutes on this org. Phases A to G hold about 40 PRs. The run needs about 30 to 40 hours of wall time. The 30-minute rule applies to each PR.
