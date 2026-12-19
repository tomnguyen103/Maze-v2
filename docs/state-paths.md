# Echo Maze state paths

Run `npm run test:invariants -- state-paths` for the focused checker.
Run `npm run check` for all local gates.
Run `npx playwright test --project=desktop --project=mobile tests/e2e/daily.spec.js tests/e2e/milestone-1.spec.js` for browser scenarios.

The suites in `tests/invariants/` exercise production transitions. Search failures report the event path.
The base suite is `state-paths.test.js`. Each prefix below names a companion suite, such as `client-state-paths.test.js`.
The search helper in `path-helpers.js` uses breadth-first search.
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
| Quest Continuity | Empty, upload, restore, conflict, defer, merge, current | Base tests cover both merge orders at 21 positions and six local and remote variants across six decisions. |
| Guest demo | Complete, await authentication, cancel, reload | Closure on three storage values. Both account states. |
| Fossil Collection | Award, repeat, merge, reload | Base search closes on eight subsets of three awards. Both merge orders cover collections of 39 through 42 awards. |
| Lifetime | Checkout, provider update, dispute, refund, stale event, duplicate | Closure on ten states for three event times. Separate precedence matrix in `billing-and-classroom.invariants.test.js`. |
| Run Access | Pending, admitted, resume, replace | Base checks version, pending flag and Run ID. Service tests exercise four grant or spend steps from each free-start count through three. |
| Run and Warden Challenge | Active, paused, challenge, hint, skip, answer, won, lost, restart | Both First Light seeds, 14 actions through depth eight. Separate win and loss routes test terminal actions and restart. |
| Pulse, Warden Mode, Trail Twist and Gate | Spend, refuse, lure, chase, cross, unlock, escape | Seeded properties and `engine-gen2.invariants.test.js`. No enumeration of every Labyrinth. |
| Run Action Log and Run Replay | Append, refuse, overflow, replay, reject | Base checks both log limits. Service tests reject every proper prefix of one Daily win and extra actions after the win. |
| Offline Run Continuity | Pending, retry, accepted, duplicate, rejected, expired, invalid | Base covers transport and outcomes. Service combines owner, verification, package and expiry. Four device cases include worker failure and retry. |
| Player Profile and Verified Daily Entry | Sign in, switch, load, save, submit, fail, sign out | Player tests cross success and failure with same account, switch, logout and return. Profile save races retain controller scenarios. |
| Daily Shared Labyrinth and board | Start, midnight rollover, personal best, verify, refresh, retry | Client tests cover both versions, three midnight offsets, three-result sequences and delayed board responses across rollover. |
| First Light, Campfire and Active Run Recovery | Offer, dismiss, continue, restart, invalid save, Quest handoff | Client tests cover offer, dismissal, loss and win, Quest choice and checkpoint identity changes, corruption and removal. Base covers restart. |
| Shell, dialogs and result card | Open, defer, close, pause, resume, finish, replace | Client tests vary Records status during render and Daily availability across Run replacement, resume and stale results. |
| Learning Deck and Warden Question | Select, pin revision, request, retry, consume, supersede | Learning tests exhaust published focused decks by region, retry and request mixed Questions twice. Shell scenarios cover supersession. |
| Lantern Journal and Practice Lantern | Record, retry, merge, practice, return | Learning tests cover 58 Lantern Trail states, duplicate events, conflicting Questions and outcomes, and cloud merge. Practice return retains scenarios. |
| Classroom and Class Expedition | Join, select, authorize, assign, spend budget, expire, revoke | Service tests cross roles with membership events, grant boundaries with denial and failure, and both outcome retries. Twelve caller pairs test budget isolation and window reset. |
| Purchase and access | Start checkout, confirm, deliver webhook, reconcile, revoke | Service tests pair checkout, confirmation, webhook and dispute calls with repeats. License tests pair payment, expiry and refund. Providers use fixtures. |
| Global Scoreboard and Run Records | Submit, refuse, refresh, partition, replay | Player tests cross both response orders with four failure masks. Nine owner and viewer pairs cover replay removal and reload. |
| Admin | Authorize, load, retry, filter, export, handle failed delivery | Service tests vary access roles, profile retry, export and failed delivery. Audit pages combine three cursors and four limits. |
| Settings and presentation | Select theme, sync settings, toggle sound, narrate, cancel, reduce motion | Client tests cycle themes, cross 32 settings with motion preferences and vary sound orders, account loads, speech replacement and cancellation. |
| Lazy modules and engine handle | Request, share promise, fail, retry, select revision | Lazy tests share three requests through zero to three failures. Client tests vary revision failures and reverse the retry order. |

The map groups related state by owner. Independent timers, browser schedules, arbitrary identifiers, storage failures and external services remain open input spaces.
The default local gate skips integration lanes that require database or object-store credentials.
