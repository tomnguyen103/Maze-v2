# Echo Maze state paths

Run `npm run test:invariants -- state-paths` for the focused checker.
Run `npm run check` for all local gates.
Run `npx playwright test --project=desktop --project=mobile tests/e2e/daily.spec.js tests/e2e/milestone-1.spec.js` for browser scenarios.

The checker in `tests/invariants/state-paths.test.js` explores real transitions. It reports an event path on failure.
The queue visits each distinct JSON snapshot once. Each edge gets an assertion, even when it leads to a known state.
A finite model must reach its expected state count. The generic search fails above 10,000 states.
Use records with fixed field order and JSON values. Include every field that affects future events.
For a new defect, add the smallest failing trace. Then add a sibling event or a new order that could expose the same defect.

## Coverage map

Closure applies only to the listed event alphabet and data. A matrix enumerates inputs to one transition.
A scenario exercises a specific order. No scenario proves closure for the whole subsystem.

| Machine | Events and states | Evidence and limit |
| --- | --- | --- |
| Quest Progress | Advance, complete, restart, restore, map, Question, merge | Closure on 84 states with one map, one Question and one Quest identity. All 840 position and completion tuples. |
| Quest Continuity | Empty, upload, restore, conflict, defer, merge, current | Both merge orders at 21 progress positions. Conflict and identity scenarios in `quest-continuity-controller.test.js`. |
| Guest demo | Complete, await authentication, cancel, reload | Closure on three storage values. Both account states. |
| Fossil Collection | Award, repeat, merge, reload | Closure on eight subsets of three awards. Capacity scenarios in `echo-fossils.test.js`. |
| Lifetime | Checkout, provider update, dispute, refund, stale event, duplicate | Closure on ten states for three event times. Separate precedence matrix in `billing-and-classroom.invariants.test.js`. |
| Run Access | Pending, admitted, resume, replace | Version, pending flag and Run ID matrix. Grant scenarios in `replay-and-grants.invariants.test.js`. |
| Run and Warden Challenge | Active, paused, challenge, hint, skip, answer, won, lost, restart | Both First Light seeds, 14 actions through depth eight. Separate win and loss routes test terminal actions and restart. |
| Pulse, Warden Mode, Trail Twist and Gate | Spend, refuse, lure, chase, cross, unlock, escape | Seeded properties and `engine-gen2.invariants.test.js`. No enumeration of every Labyrinth. |
| Run Action Log and Run Replay | Append, refuse, overflow, replay, reject | Both log limits. Server replay scenarios in `replay-and-grants.invariants.test.js`. |
| Offline Run Continuity | Pending, retry, accepted, duplicate, rejected, expired, invalid | Outcome and transport matrix. Device, cache and receipt scenarios in the offline suites. |
| Player Profile and Verified Daily Entry | Sign in, switch, load, save, submit, fail, sign out | Deferred response orders in `player-controller.test.js`. |
| Daily Shared Labyrinth and board | Start, midnight rollover, personal best, verify, refresh, retry | Browser scenarios in `daily.spec.js`. |
| First Light, Campfire and Active Run Recovery | Offer, dismiss, continue, restart, invalid save, Quest handoff | Browser scenarios in `milestone-1.spec.js`. |
| Shell, dialogs and result card | Open, defer, close, pause, resume, finish, replace | Shell race and recovery suites. State owners in `src/game/shell/state.js`. |
| Learning Deck and Warden Question | Select, pin revision, request, retry, consume, supersede | Deck, question service, and shell scenarios. |
| Lantern Journal and Practice Lantern | Record, retry, merge, practice, return | Journal and continuity suites. |
| Classroom and Class Expedition | Join, select, authorize, assign, spend budget, expire, revoke | Classroom authority, selection, and expedition suites. |
| Purchase and access | Start checkout, confirm, deliver webhook, reconcile, revoke | Lifetime and Class Expedition billing suites with local fixtures. |
| Global Scoreboard and Run Records | Submit, refuse, refresh, partition, replay | Player controller and score replay suites. |
| Admin | Authorize, load, retry, filter, export, handle failed delivery | Admin controller and route suites. |
| Settings and presentation | Select theme, sync settings, toggle sound, narrate, cancel, reduce motion | Theme, audio, narration, motion and settings suites. |
| Lazy modules and engine handle | Request, share promise, fail, retry, select revision | Engine handle and shell lazy-load scenarios. |

The map groups related state by owner. Independent timers, browser schedules, arbitrary identifiers, storage failures and external services remain open input spaces.
The default local gate skips integration lanes that require database or object-store credentials.
