# Echo Maze

Echo Maze is a browser puzzle game about revealing a hidden labyrinth, recovering its echoes, and escaping before the player loses all vitality.

## Language

**Explorer**:
The player-controlled presence moving through the labyrinth.
_Avoid_: Adventurer, character, avatar

**Labyrinth**:
The generated network of passages and walls for one run.
_Avoid_: Level, board, map

**Run**:
One attempt that starts in a new labyrinth and ends in escape, defeat, or restart.
_Avoid_: Game, session, round

**First Light Tutorial**:
An optional, replayable introduction to the real Echo, Warden Challenge, and
Gate rules that consumes no Run Access and writes no Quest or learning state.
When Offer is on, it runs on a generation 2 successor row that holds the Question flag (ADR 0077).
_Avoid_: First Light Expedition, tutorial Quest, demo Run

**Run Access**:
The account-bound permission to start a distinct Personal Run. A Personal Run
that has already received access may finish even if later access changes.
Class Play authority follows Classroom Run Grant and Classroom Membership
rules instead.
_Avoid_: Subscription, play token, energy

**Run Grant**:
The durable authorization for one Explorer account and one stable Run
identifier. Repeating the same request returns the same Grant.
_Avoid_: Ticket, charge, temporary entitlement

**Lifetime Membership**:
Permanent Run Access attached to one Clerk identity after one verified $5.99
USD purchase. It has no renewal and changes no gameplay rule.
_Avoid_: Subscription, plan, premium power

**Billing Mode**:
The deployment setting that binds Lifetime Membership purchases to one Stripe mode.
A Billing Mode is either test or live. Test uses Stripe test data and moves no real
money. Live uses real Stripe objects and real charges.
_Avoid_: Environment, payment mode, Stripe mode

**Pilot Account**:
An Explorer account that the owner lists in `LIFETIME_PILOT_ACCOUNT_IDS`. Before
Public Checkout opens, only a Pilot Account can create a live Checkout. The list
is temporary and goes away with the gate.
_Avoid_: Beta tester, whitelist, staff account

**Public Checkout**:
The live state in which every signed-in Explorer can create a Lifetime Checkout.
The owner opens it with `LIFETIME_PUBLIC_CHECKOUT_ENABLED=true` in the same deploy
that turns on live Run Access enforcement.
_Avoid_: Launch, general availability, open beta

**Unclassified Purchase**:
A stored Lifetime purchase that has no Billing Mode. It grants nothing and blocks
live readiness until Stripe verifies its mode. A Checkout that the player abandoned
before payment is classified from its Checkout Session alone.
_Avoid_: Legacy purchase, empty-mode purchase, orphan purchase

**Financial Fact**:
The account-free record of one paid Lifetime purchase: its amount, its Billing Mode,
and whether it was later refunded or disputed. It names no player, so it outlives
account deletion.
_Avoid_: Order record, receipt, ledger row

**Net Purchase**:
A paid Lifetime purchase that no full refund or open dispute has reversed. A
partial refund keeps the Net Purchase, and its refunded cents still reduce revenue.
_Avoid_: Sale, conversion, successful payment

**Campaign Code**:
A short, owner-chosen label that tags a visit to the adult offer with the outreach
that caused it. It identifies a channel, never a person.
_Avoid_: Referral code, tracking ID, UTM

**Qualified Adult Visit**:
One non-bot request to the adult offer, counted under its Campaign Code or under
the empty campaign. It counts requests, not unique people.
_Avoid_: Unique visitor, session, lead

**Funnel Count**:
A daily total of one step on the path from visit to purchase, kept per Campaign
Code and Billing Mode. It holds no player identity.
_Avoid_: Analytics event, user journey, cohort

**Contribution**:
The money one Net Purchase leaves after payment fees, expected refund loss,
acquisition cost, service cost and provision. Cash break-even is the fixed cost
divided by Contribution.
_Avoid_: Profit, margin, LTV

**Quest Level**:
The learning tier chosen before a Quest. It sets Question complexity and the
overall Labyrinth challenge range across all twenty Labyrinths.
_Avoid_: Grade, mode, Labyrinth level

**Quest**:
One progression through twenty increasingly difficult Labyrinths at a selected
Quest Level and immutable Learning Deck revision.
_Avoid_: Campaign, map pack, twenty-level Run

**Learning Deck**:
One of four versioned reviewed preferred learning-objective mixes chosen for a
Quest: Mixed Trail, Number Trail, Word Trail, or Nature Trail. When unique
focused Questions are exhausted, it truthfully falls back to unused Mixed Trail
Questions at the same Quest Level and Difficulty Band.
_Avoid_: Trail Deck, custom Question pack, strict content silo

**Labyrinth Number**:
The Explorer's current position from 1 through 20 inside a Quest.
_Avoid_: Map number, map level, Quest Level

**Difficulty Band**:
One of five four-Labyrinth steps within a Quest: Foundation, Developing,
Capable, Advanced, or Mastery.
_Avoid_: Grade, Question Level

**Echo Atlas**:
The five-region, twenty-landmark view of the active Quest. It is a projection of
Quest Progress, never owns or changes that progress, and is replaced when a new
Quest begins.
_Avoid_: Level selector, inventory, paid map, historical Quest archive

**Atlas Region**:
One four-Labyrinth stretch of the Echo Atlas that corresponds to a Difficulty
Band and ends at a Gate Warden milestone.
_Avoid_: World, paid zone, chapter pack

**Region Theme**:
The presentation identity of one Atlas Region across Atlas, Labyrinth, Warden,
sound, and Gate Warden staging. It never changes Run rules by itself.
_Avoid_: Gameplay modifier, paid skin, hidden difficulty

**Region Hue**:
The one colour each Atlas Region owns: Mosslight mint, Windcall sky, Sunspan
amber, Tideglass indigo, Bellroot pink. Atlas territories, Labyrinth tiles, and
tinted cards on the admin and Classroom surfaces reuse it as decoration only.
_Avoid_: Territory colour, status colour, difficulty colour

**Popup**:
The visual identity of every Echo Maze surface: a pop-up storybook with warm paper,
plum ink, and coral as the one accent. It replaced Pilot Chart in slice R9. It names
presentation, never a game rule.
_Avoid_: Field Journal, Journey, Theme (alone), skin, mode, Pilot Chart

**Stamp sheet**:
The Popup form of the Echo Atlas map view: one row per Atlas Region, in Region order.
Each row holds an index tab, four landmark stamps, and the Region Sigil seal. Each
Atlas node state has its own stamp form.
_Avoid_: Region card, level grid, world tile

**Tunnel book**:
The three stacked paper layers around the open Atlas Region on the Echo Atlas map.
They show which Region holds the current landmark.
_Avoid_: Spotlight, selection frame, 3D map

**Pull-tab**:
A Popup button with an ink outline and a hard ink lift. A press flattens the lift.
_Avoid_: Flat button, link button, chip

**Paper card**:
The Popup frame of every dialog and of the board panel: a 3px ink outline over a
paper fill, with a hard ink lift. It names the frame only. A board tile has its own
term, Tile card.
_Avoid_: Modal, panel, tile, Tile card

**Readout**:
The strip of live Run numbers above the board: Time, Moves, Echoes, Vitality,
and the Warden mode. The Readout shows state. It holds no control. Each number
keeps a fixed width, so the Readout does not reflow during a Run.
_Avoid_: HUD, stats bar, status deck

**Action rail**:
The strip under the board that holds Pause, the touch controls, and Pulse.
Every control that acts on the Run sits in the Action rail.
_Avoid_: toolbar, control bar, arena actions

**Title block**:
The block under the Action rail that names the Quest Level, the Labyrinth number
and stage, the save state, the player console, and the seed.
_Avoid_: header, run status, quest card

**Neatline**:
The frame around the board. It carries one tick per tile and the Grid reference
outside it.
_Avoid_: border, board frame

**Grid reference**:
The column letters and row numbers outside the Neatline that name a tile.
_Avoid_: axis labels, coordinates

**Coastline**:
The ink outline of each Land card. It carries 3:1 against a Passage and the Fog.
_Avoid_: wall outline, shoreline

**Tile card**:
The Popup form of one board tile that is Land or Fog: a rounded card inset from the
tile edge, with a fill and an edge. A Land card and a Fog card are Tile cards. A
Passage is a plain square and is not a Tile card.
_Avoid_: Paper card, tile sprite

**Land card**:
The Tile card of each known wall tile (ADR 0067). It has a meadow fill, a Land lip,
and a Coastline. In strong contrast and in the twilight, sea-glass, and dusk palette
modes, the fill is paper, and the Coastline doubles.
_Avoid_: wall tile, hatched Land

**Land lip**:
The deep band along the bottom of a Land card. It is texture. It carries no contrast
duty.
_Avoid_: shadow, hatch

**Fog card**:
The sky Tile card of each unknown tile. It has a Fog edge and a Fog fold.
_Avoid_: Fog tile, Fog stipple, cloud

**Fog edge**:
The stroke around a Fog card. The Fog fill is close to the Passage in value, so the
Fog edge marks the known and unknown boundary. It carries 3:1 against a Passage.
_Avoid_: Fog outline, Fog border

**Fog fold**:
The folded corner at the top right of a Fog card. It uses the Fog soft colour. The
board paints the Fog fold before the Fog edge, so the fold never covers the edge.
_Avoid_: dog-ear, corner badge

**Pulse flap**:
The peeled flap on the top edge of a known tile in Pulse sight. It uses the Fog soft
fill and the Fog edge stroke. On a Land card, the flap starts inside the Coastline,
and a clip on the inner edge of the Coastline keeps its corners off the rounded
corners. A compact Run Replay tile whose span inside the Coastline is under half the
tile width draws its Land flap as a Passage flap.
_Avoid_: Pulse wash, Pulse highlight

**Casing**:
The board paper under every tile. The Fog layer fills it first. The challenge band
also uses it as its fill. The wider stroke under a Signal line is a different mark:
the code names it a casing stroke (`strokeCasing`).
_Avoid_: background, board border

**Chart notes**:
The inset beside the board on a desktop, and under it on a phone, that holds
the objective, the adventure log, the map marks legend, and the field note.
_Avoid_: sidebar, intel deck, aside

**Theme Choice**:
An Explorer setting of light, dark, or system appearance for the active
look. It changes no Run, score, or progress.
_Avoid_: Palette, Region Theme

**Warden Guild**:
The authored regional appearance shared by Wardens in one Atlas Region.
Universal Patrol, Hunt, Intercept, Lured, and Gate Warden markers remain
authoritative; Guild art changes no geometry, timing, pathfinding, or ability.
_Avoid_: Warden class, regional power, hidden behavior

**Sigil Ceremony**:
The short, skippable presentation after escaping an Atlas Region. It restores
the derived Atlas landmark but creates no currency, inventory, access, or
gameplay reward.
_Avoid_: Loot reveal, progression currency, reward chest

**Trail Twist**:
One of five fixed, authored, versioned gameplay rules, each associated with one
Atlas Region across its four Labyrinths. It adds a readable regional decision
while preserving Question, Hint, Skip, Vitality, score, and Run Access rules.
_Avoid_: Random event, Region Theme, difficulty boost
In a generation 2 Run, a Twist carry (a Windway, an Echo Bridge, or a Tide Door
that carries the Explorer) causes no Warden contact in that action (ADR 0070).

**Windway**:
A one-way link from a source tile to a destination tile. In a generation 2 Run,
a Windway carries the Explorer only when the Explorer enters the source tile in
the Windway direction. Entry from any other direction is a plain Move. After a
carry, the last direction is the Windway direction. A Warden never steps onto a
Windway source (ADR 0070).
_Avoid_: Portal, teleporter

**Tide Door**:
A passage across a wall that is open or sealed by the Tide phase. In a
generation 2 Run, the seed sets a Tide period of 2 or 3 Moves and an offset. The
phase is a function of the Move count only. A bump that does not move the
Explorer adds no Move and does not change the phase (ADR 0070).
_Avoid_: Timed door, toggle door

**Objective Reachability**:
The generation invariant that, from each tile the Explorer can reach, the Gate
and each Echo stay reachable, in each Trail Twist mechanism state (ADR 0053).
A Labyrinth that breaks it can trap the Explorer.
_Avoid_: Soft-lock check, connectivity, solvable

**Game restriction**:
A condition that each Run must hold. Examples: each Echo and the Gate are
reachable, no state soft-locks, one seed and one action list give one outcome,
Fog hides what the rules say it hides, and the server rejects a Run that the
engine cannot produce.
_Avoid_: Invariant (alone), rule check, constraint

**Harness**:
The executable proof of the Game restrictions. It covers the unit and property
tests, the soft-lock search, the replay verifier, the e2e gameplay flows, and
the gate scripts under `scripts/`.
_Avoid_: Test suite (alone), CI, QA

**Gate Warden**:
One configured Warden reserved at Labyrinths 4, 8, 12, 16, and 20. It seals the
open Gate until defeated through the normal Warden Challenge rules.
In generation 2, the Gate Warden exists only in a Quest Run. It is extra to the
Warden count of the row, so a Quest Run holds that count plus one Gate Warden.
A Classic Rules or Daily Run has no Gate Warden (rule 10, R-26, ADR 0076).
_Avoid_: Boss, raid, premium Warden

**Echo**:
A collectible fragment required to unlock the Gate.
_Avoid_: Prize, gem, coin

**Gate**:
The exit tile that becomes usable after every Echo is recovered.
_Avoid_: Destination, goal, finish

**Warden**:
A hostile presence that moves through the labyrinth after the Explorer acts.
Each Warden shows its next step as a Telegraph before the Explorer acts.
In generation 2, each Warden keeps its spawn tile. Warden contact (rule 9) sends the
Warden back to the spawn, or to the nearest free tile when the spawn is taken. A Run
that holds no Question charges 1 Vitality for contact and stays active, unless no
Vitality remains: then the Run is lost. In a Quest
Run, contact starts a Warden Challenge (ADR 0076).
_Avoid_: Monster, enemy, ghost

**Warden Challenge**:
A paused confrontation between the Explorer and one Warden. A correct answer
defeats that Warden; a wrong answer removes Vitality and, while Vitality remains,
continues the Challenge with a fresh Question. Losing the final Vitality ends the Run.
_Avoid_: Collision, combat screen, quiz

**Warden Question**:
One short, age-appropriate multiple-choice problem matched to the Quest Level.
It has one unambiguous answer, a free Hint, and a brief explanation.
_Avoid_: Riddle, trivia prompt, AI response

**Reviewed Question Revision**:
One immutable approved version of a Warden Question's wording, choices, answer,
Hint, explanation, metadata, and optional Echo Lens. Editing reviewed content
creates a new revision rather than changing the prior revision in place.
_Avoid_: Mutable Question ID, provider response, generated variant

**Question Skip**:
Replacing the current Warden Question without answering it. In generation 1, the
first Question Skip in each Labyrinth is free; later Question Skips each remove one
Vitality. In generation 2, `freeQuestionSkipAvailable` is false, so every Question
Skip removes one Vitality (ADR 0076).
_Avoid_: Reroll, pass

**Question Hint**:
A short clue that helps with one Warden Question without exposing its answer.
_Avoid_: Pulse, answer reveal

**Echo Lens**:
An optional human-reviewed explanation shown only after an answer or outside a
live Warden Challenge and bound to one exact Reviewed Question Revision. It
never provides a second source of pre-answer help.
_Avoid_: Question Hint, generated explanation, answer reveal

**Warden Mode**:
The readable tactic a Warden follows at its next step: Patrol, Hunt, Intercept, or the
one-action Lured state created by a Signal Bell ring. It is the mode of the Telegraph.
Hunt wins within the hunt distance. Intercept applies to odd ids within the intercept radius.
The Readout shows one mode for all Wardens. The rank is Intercept, Hunt, Lured, Patrol.
_Avoid_: Difficulty level, random behavior, AI state

**Telegraph**:
The mode and next tile a Warden plans. The Run stores it on the Warden at the end of
each action, so the Explorer can read the next Warden step before an action. In
generation 2, the board draws a paper arrow tab on the entry edge of `next` when both
the Warden tile and `next` are in sight or Pulse sight and differ.
_Avoid_: Prediction, intent, preview

**Lured**:
The Warden Mode a Signal Bell ring gives a Warden the Explorer can see. A Lured Warden
never steps closer to the Explorer tile of the ring and lasts one Warden step.
_Avoid_: Distracted, attracted, called

**Tactics Lab**:
An optional Workshop surface with fixed, unscored drills that teach the
existing Warden modes and Trail Twists through the production game engine.
It is current-tab only and never changes Quest, score, Journal, Profile,
records, access, or learner state.
_Avoid_: Tutorial gate, difficulty selector, hidden assessment, practice score

**Tactics Drill**:
One authored Patrol, Hunt, Intercept, or Trail Twist scenario in the Tactics
Lab. It uses reviewed copy and deterministic production rules, then discards
its session state when the Lab closes or reloads.
When Offer is on, each drill runs on a generation 2 successor row (ADR 0077).
_Avoid_: Warden test, generated scenario, adaptive exercise

**Question flag**:
The rules field `questions: true`. It makes a generation 2 Run with no Twist hold
Questions. A tutorial or drill row sets it, and the server refuses a flagged Run
for Score Entry (ADR 0077).
_Avoid_: Quiz mode, Question toggle

**Vitality**:
The Explorer's remaining capacity to survive contact with Wardens.
In generation 2, a wrong answer, a Skip, and contact in a Run with no Question each cost 1 Vitality. Nothing recovers it.
_Avoid_: Hit points, health, lives

**Pulse**:
A limited action that temporarily reveals nearby passages without moving the Explorer.
The Pulse control stays disabled while a Pulse is active.
In generation 2, a Pulse adds every tile of its diamond to the map memory, also behind walls. Its radius is half the Labyrinth size, rounded down, minus 1. A Pulse that adds no new tile is refused: it costs no Pulse and no Move (ADR 0075).
_Avoid_: Hint, scan, radar

**Fog**:
The unrevealed portion of the labyrinth. In generation 2, walls block the sight of the Explorer, so Fog stays on each tile behind a wall.
_Avoid_: Hidden cells, darkness, unexplored map

**In sight**:
The tiles that the Explorer sees from the current tile in generation 2. A radius-2 line of sight that walls block sets them. Each Move replaces the set. Echoes, the Gate, and Wardens show and answer the Signal Bell only on these tiles and on Pulse tiles.
_Avoid_: Visible tiles, lit tiles

**Remembered tile**:
A tile that was in sight or was a Pulse tile earlier in the Run, and is neither in sight nor a Pulse tile now. Fog shows its passage. A folded corner and a Memory dot mark it on the board. An Echo, the Gate, or a Warden shows on it only when the Pulse shows the tile.
_Avoid_: Explored tile, seen tile

**Memory dot**:
The small Fog-edge dot on the bottom left of a Remembered tile.
_Avoid_: Fog dot, visited dot

**Pulse range ring**:
The dashed diamond around the Pulse origin while a Pulse is live. The Pulse origin is the Explorer tile at the Pulse action. It shows the Pulse radius. It stays on the Pulse origin when the Explorer moves.
_Avoid_: Pulse circle, scan ring

**Pulse radius**:
The Manhattan reach of a Pulse diamond: 4 tiles in generation 1, and `floor(size / 2) - 1`
tiles in generation 2 (ADR 0075).
_Avoid_: scan range, Pulse distance

**Pulse refusal**:
The generation 2 rule that rejects a Pulse when its diamond adds no new tile to `revealed`.
A refused Pulse spends no Pulse, adds no Move, and steps no Warden (ADR 0075).
_Avoid_: empty Pulse, wasted Pulse

**Chart layer**:
The board layer that paints every Passage and every Land tile before the Fog layer
clips the known tiles. It holds no Fog.
_Avoid_: Background, base map, tile cache

**Fog layer**:
The board layer that fills the casing, shows the chart through the known tiles, then
draws the Fog cards and the Pulse flaps.
_Avoid_: Overlay, mask, darkness layer

**Run Record**:
A terminal Run kept on the player's device with its Quest Level, Labyrinth
Number, seed, and escape or defeat outcome. Escapes rank by elapsed time, then
Moves. Defeats rank after escapes by Echo progress, then elapsed time and Moves.
_Avoid_: Score, leaderboard entry, account history

**Run Replay**:
A bounded, identity-free, device-local playback of movement and gameplay
outcomes attached to one retained Run Record. It never stores exact selected
answers or synchronizes to cloud storage.
_Avoid_: Replay video, answer transcript, cloud replay library

**Play This Seed**:
Starting a new playable Run from a retained Run Record's seed and compatible
rules. It is normal play, not playback of the original Explorer's actions.
_Avoid_: Run Replay, Watch Trail, restore Run

**Player Profile**:
An authenticated Explorer identity linked to Clerk and stored in the shared
database. It contains one public username and cosmetic color preferences.
_Avoid_: Account record, Run Record, character

**Run Score**:
Points earned inside the current Labyrinth. It resets when a new Labyrinth begins.
Generation 1 gives 100 for each defeated Warden, 50 for each recovered Echo, and 500 for escaping.
Generation 2 gives points only for the escape: the larger of 500 and
1000 + 100 for each remaining Vitality - 10 for each Move over par. A lost Run scores 0.
Par is the fewest Moves that collect every Echo and reach the Gate. The Run stores par at creation (rule 11, ADR 0076).
_Avoid_: Run Record rank, Quest progress, lifetime points

**wardensDefeated**:
The count of distinct Wardens that a correct answer returned to their spawn, plus 1 for a
defeated Gate Warden. Each Warden counts once. The value is at most the Warden count plus 1 (B-128).

**Score Entry**:
One authenticated escaped Run submitted to the shared database for one exact
`(Atlas Region, ruleset revision)` partition. The server recalculates its Run
Score from bounded Run facts and accepts a submission only once.
_Avoid_: Run Record, raw client score, account history

**Global Scoreboard**:
The public ranking of each Player Profile's best Score Entry within one exact
`(Atlas Region, ruleset revision)` partition. Higher Run Score ranks first,
followed by later Labyrinth Number, fewer Moves, shorter elapsed time, and
earlier submission.
_Avoid_: Cross-ruleset ranking, Personal Records, lifetime leaderboard, live multiplayer

**Global Max Score**:
The highest Run Score currently present on one exact Region-and-ruleset Global
Scoreboard.
_Avoid_: maximum possible score, personal best

**Quest Continuity**:
Account-bound Quest Progress synchronized only at Labyrinth boundaries. An
active in-progress Run remains on its current device.
_Avoid_: live multiplayer sync, active Run cloud sync

**Active Run Recovery**:
The same-device restoration of one non-terminal Run from temporary local
recovery data. Time away never counts, the recovered Run opens paused, and
recovery ends when the Run escapes, is defeated, or is explicitly restarted.
Its player-facing label is **Campfire Resume**.
_Avoid_: Cloud Run Continuity, cross-device resume, abandoned-Run history

**Offline Run Continuity**:
The device-local continuation of one exact, previously server-authorized Run
under pinned rules and a signed, device-bound Offline Continuity Receipt while
the network is unavailable, plus one preselected fixed Lantern Trail. Its
player action is **Continue Offline**.
_Avoid_: Pocket Expedition, offline admission, new offline Run, offline entitlement, offline Class Play

**Offline Verification Package**:
The bounded device-local receipt, pinned reviewed content identity, and Run
Action Log v2 retained only while one offline Run awaits replay verification.
It is deleted after accepted replay or terminal rejection and is not Run Replay
history.
_Avoid_: answer history, cloud queue, replay library

**Pinned Offline Cache**:
One versioned service-worker cache selected by an Offline Continuity Receipt.
It may be staged for a newer version, but it cannot activate, serve the active
Run, or evict its assets before terminal state and durable verification handoff.
_Avoid_: permanent app freeze, account-shared cache, offline entitlement

**Quest ID**:
The opaque identifier for one intentional twenty-Labyrinth Quest. It lets
Quest Continuity distinguish two Quests at the same Quest Level.
_Avoid_: Run ID, seed, account ID

**Quest Revision**:
The server-issued optimistic version of one Cloud Quest Progress record.
_Avoid_: Labyrinth Number, schema version, save count

**Quest Conflict**:
A local and cloud Quest with different Quest IDs. The Explorer must explicitly
choose which Quest to continue; neither record is silently overwritten.
_Avoid_: automatic merge, newest-wins replacement

**Lantern Journal**:
A clearable learning view projected from bounded, reviewed Question outcomes
during play.
_Avoid_: gradebook, diagnosis, permanent student record

**Practice Lantern**:
One optional, unscored reviewed Question that revisits a learning objective
without a Warden, Vitality cost, timer, or Quest consequence.
_Avoid_: remediation, punishment, bonus score

**Lantern Trail**:
An optional unscored fixed sequence of three distinct Practice Lanterns for one
learning objective, followed by up to two optional Questions for more practice.
Outcomes change feedback, never hidden sequence or difficulty, and unfinished
Trail position exists only in the current tab.
_Avoid_: Mastery test, assignment, adaptive diagnosis, Quest

**Question Narration**:
The opt-in feature exposed through the **Read Aloud** player control. It speaks
the exact visible Reviewed Question Revision content through a locally supplied
voice at the Explorer's request, without remote narration, voice input, or
judging reading ability.
_Avoid_: Read With Me, remote voice, voice answer, speech recognition, reading tutor

**Explorer Access Settings**:
Presentation preferences that improve Fog, maze-mark, Question, or motion
readability without changing geometry, timing, rules, or score. They follow a
signed-in Explorer across devices and remain device-bound for guests.
_Avoid_: difficulty settings, gameplay assist

**Explorer Figure**:
The character that draws the Explorer on the Popup board: Clover (default), Pip,
Lumi, Fen or Tuck. It is picked in Explorer Access Settings, stored on the device
only, and changes looks only. Class Play always draws Clover.
_Avoid_: Avatar, skin, character pick

**Revealed Path Compass**:
The presentation-only accessibility feature labeled **Trail Compass** for
players. It provides a complete keyboard and screen-reader gameplay path through
the same Quest rules by describing the current tile, legal revealed exits,
revealed entities, and regional Trail Twist state without exposing Fog-hidden
state.
_Avoid_: Echo Sonar, Pulse, maze solver, hidden-state scan, simplified mode

**Practice Intention**:
An Explorer's explicit choice at the New Quest picker: Review, Explore, or
Challenge. It explains which reviewed Level and Learning Deck choice the
Explorer wants to make, never infers ability, and never changes a Run silently.
It is a transient choice, not account data, a score, a difficulty profile, or
gameplay state.
_Avoid_: adaptive mode, mastery score, recommendation, hidden difficulty

**Echo Postcard**:
A versioned, seed-only `/play` invitation containing one Quest Level, one
Labyrinth/Atlas Region, and the exact deterministic ruleset revision. It starts
the recipient's normal Run and never carries identity, score, route, raw
actions, profile data, or replay state.
_Avoid_: ghost replay, child profile, shared Run, invitation record, reward

**Quiet Expedition**:
An explicit presentation preset for Personal Play that combines the Trail
Compass, reader-friendly Question text, and reduced visual effects into one
calm, low-distraction way to play. It changes how the existing journey is
presented, never its rules, score, timing, access, or learning outcome.
_Avoid_: Quiet mode, easy mode, accessibility profile, hidden assist

**Classroom**:
A Clerk-backed learning group in which one or more Teachers can invite Students
and view privacy-minimized learning progress.
_Avoid_: Organization, tenant, school account

**Classroom Membership**:
The association between one Explorer and one Classroom, with either the Teacher
or Student role.
_Avoid_: Global role, account role, subscription

**Teacher**:
An Explorer whose Classroom Membership permits invitations and aggregate
learning-progress views for that Classroom.
_Avoid_: Admin, moderator, account owner

**Student**:
An Explorer whose Classroom Membership permits class-scoped play but never
another Explorer's learning-progress view.
_Avoid_: Child account, player role, member

**Class Play**:
Quest Progress and Lantern Journal outcomes associated with one Classroom,
separate from the Explorer's Personal Play.
_Avoid_: School mode, multiplayer, shared Quest

**Class Expedition**:
A Teacher assignment of one Quest Level, one Learning Deck revision, and one
four-Labyrinth Atlas Region ending at its Gate Warden. Each Student completes
an independent Class Play copy.
_Avoid_: Shared Quest, full-Quest assignment, public class race

**Class Expedition License**:
One non-recurring Teacher- or school-sponsored purchase that funds Classroom
Run Grants for one Class Expedition for 30 assigned Students. One-time
extensions add 5 seats each.
_Avoid_: Subscription, reusable credit pack, Student purchase, gameplay power

**Classroom Question Budget**:
The per-Explorer `question.fetch` allowance used when any signed-in Explorer
requests a Warden Question. It prevents one shared network address from becoming
a shared limit while keeping anonymous requests address-bound.
_Avoid_: Classroom quota, shared school allowance, Question entitlement

**Classroom Run Grant**:
The Classroom-sponsored authorization for one Student, one Class Expedition,
and one stable Run identifier while authoritative Classroom Membership remains
active. It grants assigned Class Play access only and never changes Personal
Play allowance or gameplay rules.
_Avoid_: Student purchase, Lifetime Membership, gameplay credit, shared token

**Verified Classroom Domain**:
One lower-case school email domain registered to a Classroom by a Teacher whose
verified primary Clerk email uses that same domain. Public email providers
cannot become Verified Classroom Domains, and one domain belongs to at most one
Classroom.
_Avoid_: SSO connection, email allowlist, organization claim

**Domain Auto-Join**:
The asynchronous request to add an Explorer with a verified primary email on a
Verified Classroom Domain to the matching Clerk Organization as a Student.
Classroom Membership remains absent until Clerk's Membership webhook reaches the
authoritative database.
_Avoid_: automatic database grant, domain login, implicit Teacher role

**Capstone Question**:
One reviewed, Quest-Level-, Difficulty-Band-, and Learning-Deck-matched Warden
Question reserved for a Gate Warden Challenge. It changes the milestone's
content emphasis, never its answer, Hint, Skip, Vitality, score, or Quest-wide
uniqueness rules.
_Avoid_: Boss Question, bonus Question, generated finale

**Personal Play**:
Quest Progress and Lantern Journal outcomes that belong only to the Explorer
and are not associated with a Classroom.
_Avoid_: Guest play, consumer mode, solo account

**Daily Shared Labyrinth**:
One optional date-derived deterministic Run that is separate from the active
Quest, uses Classic Rules without a Trail Twist, and follows a reviewed
Question order shared by every Explorer for that date.
_Avoid_: ranked tournament, streak, daily reward

**Run Action Log**:
A bounded, versioned sequence of player actions and cumulative Run time needed
to reproduce state-changing gameplay from a trusted Run contract.
_Avoid_: event stream, replay video, analytics log

**Verified Run**:
A terminal Run reconstructed by the server from a trusted seed, allowed
configuration, trusted Question sequence, and a valid Run Action Log. Its
outcome and score facts are derived by replay rather than accepted from the
browser.
_Avoid_: trusted client score, anti-cheat score, server-hosted Run

**Verified Daily Entry**:
One authenticated Explorer's first escaped Verified Run for one canonical UTC
Daily Shared Labyrinth date. A later escape never replaces it.
_Avoid_: Daily Personal Best, Score Entry, streak

**Verified Daily Board**:
The public bounded ranking of Verified Daily Entries for the current UTC Daily
Shared Labyrinth. Higher Run Score ranks first, followed by fewer Moves and
earlier server verification.
_Avoid_: Global Scoreboard, Daily reward, tournament

**Daily Trail Constellation**:
The post-escape privacy-thresholded projection of aggregate route density from
each signed-in Explorer's first verified escape for one Daily Shared Labyrinth.
It never contains or exposes a personal trail.
_Avoid_: route history, individual replay, live player map, reward

**Class Constellation**:
The Teacher-only privacy-thresholded projection of four Class Expedition
milestones. It shows only Quiet, Glowing, or Bright bands after the Daily
aggregate gate; it is not a route map, child-level progress view, or replay.
_Avoid_: student map, route history, ranking, gradebook, individual trail

**Echo Fossil**:
One reviewed, coarse memory of a terminal Personal Labyrinth outcome in the
active Quest. It contains the Atlas Region motif, a coarse journey state, a
Warden outcome, one reviewed field note, and one visual stamp. It never stores
prompt text, selected answers, Question IDs, raw route, timer, Vitality, score,
or inferred ability.
_Avoid_: reward, currency, inventory item, answer history, replay

**Fossil Collection**:
The bounded set of Echo Fossils for one Quest ID. It is personal memory, not a
second source of Quest Progress, and a new Quest starts a new collection.
Fossils are written to cloud storage only at the existing Labyrinth boundary;
account selection may read the account's collection to restore the Atlas.
_Avoid_: historical archive, gradebook, leaderboard, progression track

**Fossil Atlas**:
The Echo Atlas projection with completed-landmark fossil stamps and reviewed
fossil notes. It reads Quest Progress and the current Fossil Collection but
cannot mutate either source.
_Avoid_: map unlock, paid map, hidden learner profile, route viewer

**Par**:
The fewest Moves without a Pulse from the start that collect every Echo and end
on the Gate, found by a search over tile, collected Echoes, and Tide phase.
Because the search uses no Pulse, on a Tide Door Run a Pulse used as a wait can beat Par by a few
Moves. Par is a generator measure only. The generation 2 validator keeps Par
inside the Par band (N-01).
_Avoid_: optimal score, perfect route

**Par band**:
The range that Par must lie in for a generation 2 Run (N-01): from 15 percent
to 39 percent of the Labyrinth area, which is the size squared. ADR 0071 holds
the measured values.
_Avoid_: score band, time limit

**Loop band**:
The count of extra open tiles that a generation 2 Labyrinth holds beyond a
perfect maze (N-16). The band is the single value floor(size squared / 40).
_Avoid_: loop count limit, shortcut count

**Route share**:
How much longer Par is than the direct route to the Gate with every Echo
already collected. The validator requires Par to be more than 10 percent longer
(N-17). A Run below that share has its Echoes close to the direct route.
_Avoid_: detour, bonus path

**Gate dead-end share**:
The share of generation 2 Labyrinths whose Gate sits in a dead end. The seeded
generator seats the Gate in a dead end when a draw gives less than 0.4 (N-29). The measured share is 0.27 to 0.28. A sweep measures the share. The
validator does not check it for one Run.
_Avoid_: Gate hiding rate

**Successor Revision**:
One of the six frozen generation 2 ruleset revisions: `classic-v2`, `echo-hush-v2`,
`windways-v3`, `echo-bridges-v2`, `tide-doors-v2`, and `warden-bells-v2` (ADR 0069,
ADR 0078).
_Avoid_: gen2 mode, v2 skin

**Generation 2 Start Check**:
The PostgreSQL catalog query in `server/generation-2-start-check.js` that returns
`present`, `absent`, or `unknown` before Accept permits generation 2 Score Entries and
Daily Version 2 runs (ADR 0069).
_Avoid_: feature flag, migration probe

**Daily Version 2**:
The Daily Shared Labyrinth contract on or after `RULESET_GENERATION_2_DAILY_FROM`. It
replays on `classic-v2` with no Questions and no Gate Warden (ADR 0069, ADR 0076).
_Avoid_: Daily Quest, hard Daily

**Fallback Labyrinth**:
The plain perfect-maze Labyrinth (`fallback: true`, Twist `none`) that `generateRun`
returns after 17 failed validation attempts so a seed never blocks a Run (ADR 0071,
ADR 0073).
_Avoid_: error map, empty Labyrinth

**Signal Bell**:
A fixed feature on the `warden-bells` Trail Twist that the Explorer rings while adjacent
to lure visible Wardens for one Warden step (ADR 0072).
_Avoid_: alarm, decoy
