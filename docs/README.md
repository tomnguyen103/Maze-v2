# Echo Maze documentation

The root [`README.md`](../README.md) covers gameplay and architecture,
[`SETUP.md`](SETUP.md) covers local development, deployment, and validation, and
[`design.md`](../design.md) defines the Popup visual identity. Root
[`GLOSSARY.md`](../GLOSSARY.md) is the domain glossary — use its canonical terms
in issues, tests, and code. This directory holds everything else, organised by
how authoritative it is.

## Operational guides (living — kept true to the code)

| Document | Single source of truth for |
|---|---|
| [`security-headers.md`](security-headers.md) | Security header set, CSP rationale, per-endpoint rate-limit budgets, `TRUST_PROXY_HEADERS` / `REQUEST_ADDRESS_SALT` |
| [`observability.md`](observability.md) | Structured logs, `/api/health` + `/api/ready`, env-gated tracing (OTel), error tracking (Sentry), PostHog product events |
| [`data-privacy.md`](data-privacy.md) | What the server stores per Explorer, `GET /api/me/export`, deletion, retention |
| [`lifetime-membership-operations.md`](lifetime-membership-operations.md) | Stripe test setup, support triage, receipt recovery, refund/dispute handling, account deletion, billing disable, rollback |
| [`performance-budget.md`](performance-budget.md) | Bundle budgets enforced by `npm run check:bundle` |
| [`testing-database-lane.md`](testing-database-lane.md) | Running the database and object-store test lanes: `npm run test:db`, the roles they need, and why the runtime role must not be a superuser |
| [`secret-scanning.md`](secret-scanning.md) | `npm run security:secrets`, the recorded gitleaks result over full history, and why the two allowlisted matches are not secrets |
| [`migration-safety.md`](migration-safety.md) | The applied boundary, which statements lock a live table, `CONCURRENTLY`, and what a documented quiesce window has to say |

## Decisions — `adr/`

Architecture Decision Records 0001–0078, append-only. Read the relevant ADR
before changing game rules or server contracts; supersede with a new ADR
rather than editing an accepted one.

- `0001–0012`: delivered game and product foundation.
- `0013–0024`: enterprise hardening, guest admission, signed-in settings continuity, audit checkpointing, Classroom tenancy, and Verified Daily replay.
- `0025–0037`: Next Expedition feature contracts.
- `0038–0053`: offline continuity wiring, Echo Fossils, Quiet Expedition, Tactics Lab, Practice Intention, Classroom debrief and constellation, Echo Postcards, Quest II packs, Field Journal, Billing Mode, Financial Facts, Pilot checkout gate, Pilot Chart, and `windways-v2` Objective Reachability (`0054–0063` unused).
- `0064–0068`: Popup look identity and board paper forms, plus server replay validation and entitlement rules.
- `0069–0078`: ruleset generation 2 contracts and Z1 freeze:
  - [`0069-ruleset-generation-2-start-check.md`](adr/0069-ruleset-generation-2-start-check.md) — generation 2 activation flags, start check, Daily version 2, and rule 12 config rows
  - [`0070-gen2-windways-tide-doors-and-twist-safety.md`](adr/0070-gen2-windways-tide-doors-and-twist-safety.md) — directional Windways, seeded Tide Doors, refused bumps, and Twist carry immunity
  - [`0071-gen2-loops-echo-placement-and-twist-scale.md`](adr/0071-gen2-loops-echo-placement-and-twist-scale.md) — loop bands, Echo placement, Gate dead-end share, Par band, and Twist scale
  - [`0072-gen2-warden-telegraph-pursuit-and-bells.md`](adr/0072-gen2-warden-telegraph-pursuit-and-bells.md) — Warden telegraph, pursuit modes, reserved tiles, and Signal Bell Lure
  - [`0073-generator-validator-and-fallback-labyrinth.md`](adr/0073-generator-validator-and-fallback-labyrinth.md) — generator validator, 17-try seed retry, and fallback Labyrinth
  - [`0074-gen2-fog-line-of-sight-and-memory.md`](adr/0074-gen2-fog-line-of-sight-and-memory.md) — radius-2 line of sight and remembered-tile memory split
  - [`0075-gen2-pulse-memory-and-refusal.md`](adr/0075-gen2-pulse-memory-and-refusal.md) — Pulse memory, `floor(size / 2) - 1` radius scale, and no-new-tile refusal
  - [`0076-gen2-contact-questions-score-and-events.md`](adr/0076-gen2-contact-questions-score-and-events.md) — Warden contact, Question flag, Gate Warden, Run Score, and per-action events
  - [`0077-gen2-tutorial-drill-successor-rows.md`](adr/0077-gen2-tutorial-drill-successor-rows.md) — First Light and Tactics Lab successor rows
  - [`0078-kept-rows-of-282.md`](adr/0078-kept-rows-of-282.md) — kept rows of #282, migration 0038, and the Z1 golden freeze

## Plans and evidence — `plans/`

Historical planning and release-evidence records. They are kept as evidence
and are **not** maintained against the current code — each carries its own
status header; trust the code and the operational guides above over any plan
detail.

| Document | Status |
|---|---|
| [`enterprise-hardening-plan.md`](plans/enterprise-hardening-plan.md) | All nine phases delivered through PRs #57–#88 |
| [`enterprise-hardening-log.md`](plans/enterprise-hardening-log.md) | Selected phase execution evidence and delivery deviations |
| [`echo-maze-lifetime-membership-and-echo-atlas-master-plan.md`](plans/echo-maze-lifetime-membership-and-echo-atlas-master-plan.md) | Master plan for the four-plan program; implemented through PRs #49–#56 |
| [`implementation-coverage.md`](plans/implementation-coverage.md) | Requirement-by-requirement evidence ledger for that program (all delivered; C27 deferred on external approval) |
| [`echo-maze-prioritized-feature-roadmap.md`](plans/echo-maze-prioritized-feature-roadmap.md) | Superseded by the master plan; retained as review evidence |
| [`echo-maze-next-expedition-roadmap.md`](plans/echo-maze-next-expedition-roadmap.md) | Frozen five-milestone product contract; implementation starts with issue #95 |
| [`membership-access-implementation-plan.md`](plans/membership-access-implementation-plan.md) | Superseded by the master plan; retained as technical source detail |
| [`entry-experience-implementation-plan.md`](plans/entry-experience-implementation-plan.md) | Implemented through PRs #34, #37, #38, #56 |

[`UNFINISHED-FEATURES.md`](UNFINISHED-FEATURES.md) is the consolidated closure
ledger for the prior backlog. All 17 repository-scoped items are delivered;
live migration, billing, and provider-dashboard work remain explicitly external
where the ledger says so.

[`release-readiness.md`](release-readiness.md) is the frozen release-evidence
index for the four-plan program (evidence date 2026-07-26, test-mode
candidate only). Its evidence is pinned to the program closure commit
`5b378aa`, which predates the enterprise-hardening PRs (#57–#63), so its gate
numbers are a snapshot, not current counts.

## Agent conventions — `agents/`

- [`agents/domain.md`](agents/domain.md) — single-context domain model rules
- [`agents/issue-tracker.md`](agents/issue-tracker.md) — GitHub Issues via `gh`
- [`agents/triage-labels.md`](agents/triage-labels.md) — the five triage labels

## Other

- [`architecture-recon.html`](architecture-recon.html) — dated (2026-07-23)
  architecture recon snapshot from the original refactor; historical.
