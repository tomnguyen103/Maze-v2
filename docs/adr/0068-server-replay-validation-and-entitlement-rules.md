# 0068: Server replay validation and entitlement rules

- Status: Accepted
- Date: 2026-11-29

## Context

The premium rebuild plan names one decision record for server validation and the entitlement pin: ADR 0056 in `docs/plans/2026-11-26-premium-rebuild.md` sections 2.5 and 2.6. The number 0056 is already in use, so this record takes the next free number after 0067 (`docs/plans/2026-11-28-remaining-work-plan.md:79`). This ADR holds each ADR 0056 item of those two sections.

Today `POST /api/scores` stores client counts under `verification: "casual-v1"`. The route caps a body at 16 KiB, accepts 24 hours of elapsed time, and asks for no Run Grant (B-04, B-31). The offline receipt route accepts the retired `windways-v1` revision (#294, A-52). The Verified Daily keeps the best entry of each Explorer for a date (ADR 0024).

## Decision

### Score replay and bounds

1. `POST /api/scores` takes the Run Action Log v2 of the Run, replays it through `verifyOfflineRunReplay` (`server/run-replay.js`), and stores the counts and the score of the replay. The server never stores a client score (B-04).
2. The server resolves each Question Revision id of the log against the reviewed content pack. A forged `correct` outcome or a Question Revision outside the pack gets no Score Entry.
3. The body limit of the score route is the log v2 limit, 512 KiB (`RUN_REPLAY_LIMITS.maxOfflineBytes`). The elapsed time limit is 4 hours (`14_400_000` ms) for the replay and for the old shape.
4. Elapsed time stays a client claim inside the 4-hour limit. Each Global Scoreboard keeps its order by score, Labyrinth, moves, and elapsed time (B-110).
5. A log with an impossible action, a no-op action, or an action after the terminal state gets a refusal in v1 and v2 (R-11, R-13, R-14).
6. A replay without a trusted Question resolver is a fault of the server, not of the submitter. It raises `TrustedReplayContentError`, which stays retryable (B-121).
7. The score route refuses a body whose `replayOwnerId` names another Explorer or the guest owner `"guest-replay"`. A guest Run Replay stays on the device.
8. V1 ships in three PRs. PR 1 accepts the old shape and the new shape. PR 2 sends `{ runId, actionLog }` from the client. PR 3 refuses the old shape with the code `client-outdated` and a reload message. A cached old client then loses that one Score Entry, and its Run Record stays on the device.

### Recovery envelope amendment (ADR 0025)

9. `ENVELOPE_KEYS` gets one optional key for the log v2 of the Run. The envelope keeps version 1. Each scrub path of Recovery deletes the log with the envelope.
10. The selected option of a resolved Challenge stays in the Recovery envelope until the Run ends. The offline envelope already holds each selected option of an offline Run.
11. An envelope from before V1 holds no log. That Run resumes, ends on the device, and gets no Score Entry. A bundle from before V1 refuses the new key and scrubs that Run.
12. The log counts inside the Recovery bound of 2048 actions and 256 KiB (P2, B-75). Above the bound, Recovery stops, and the log in memory still submits.

### Run Grant and refund rules

13. With enforcement on, a Personal Run needs a `run_access_grants` row for the Run id of the body. The row must match the seed, the Quest Level, and the Labyrinth. A Run with no such row gets the code `run-grant-missing`. This covers a guest Run and a Run from before enforcement.
14. With enforcement on, a Class Play Run needs a `classroom_run_grants` row for the Explorer, the Classroom, and the Run id (V1b). The read runs inside `withTenantContext` with the Explorer and the Classroom, so forced RLS applies. The row must match the Labyrinth. A Run with no such row gets the code `run-grant-missing`.
15. A Class Score Entry holds its Classroom id and stays off the personal boards (`server/player-store.js`).
16. Live PostgreSQL 17 runs `npm run test:db` for V1b, V2b, and V3b (`.scratch/m0-harness/pg17-probe-plan.md`). These slices no longer park with the database lane.
17. A refunded or disputed Explorer keeps each Run that the server registered before the refund (B-117). An expiry rule conflicts with the offline window.
18. A refunded or disputed Explorer keeps the free Runs that remain (B-118). V3a adds this one row to `tests/entitlement-pin.test.js`. No other slice changes a row of the pin.

### Offline retired revision and Daily first entry

19. `/api/offline/receipt` refuses the retired `windways-v1` revision with status 400 (#294, A-52).
20. The Verified Daily keeps the first valid escape of an Explorer for a date (N-08). A later escape returns status 200, `bestResult: "unchanged"`, `improved: false`, and the stored entry. This rule supersedes the best-entry rule of ADR 0024.
21. The Daily store holds one `daily_version` for each UTC date under a lock per date (V3b).
22. The device Daily Record keeps the best result of the device. The Daily dialog labels it "Best on this device" for a signed-in Explorer.

## Consequences

- A forged count, a forged answer, or an ungranted Run gets no Score Entry.
- The server binds no Question order for a Quest Run. A changed client can choose which Question of the pack answers a Challenge. Backlog item 1 holds the server record of a Run start that closes this gap.
- A changed client can hold back a Daily escape, and an Explorer can play the Daily again after a defeat. Backlog item 1 also closes these gaps.
- Migration `0038` stays outside M3. V1b, V2b, and V3b use the schema of migrations `0018` to `0037`.
- Generation 2 rules start at ADR 0069.
