import { describe, expect, it } from "vitest";
import {
  createRng,
  forall,
  shrinkArray,
  shrinkInt,
  shrinkRecord,
  shrinkString
} from "./_prng.js";
import {
  applyAction as applyGen1Action,
  createRun as createGen1Run
} from "../../src/game/engine-gen1/game-session.js";
import {
  actionAdvancedRun as actionAdvancedGen1,
  everyReachableTileReachesObjectives as reachabilityGen1,
  explorerCanBeTrapped as canBeTrappedGen1,
  openShortcutAcrossWall as shortcutGen1
} from "../../src/game/engine-gen1/helpers.js";
import {
  applyAction as applyGen2Action,
  createRun as createGen2Run
} from "../../src/game/engine-gen2/entry.js";
import { planWardens } from "../../src/game/engine-gen2/game-session.js";
import {
  actionAdvancedRun as actionAdvancedGen2,
  distancesFrom,
  everyReachableTileReachesObjectives as reachabilityGen2,
  explorerCanBeTrapped as canBeTrappedGen2,
  openShortcutAcrossWall as shortcutGen2,
  passageNeighbors,
  positionKey
} from "../../src/game/engine-gen2/helpers.js";
import { SUCCESSOR_REVISIONS } from "../../src/game/engine-gen2/successor-revisions.js";
import {
  currentRunRuleset,
  getClassicRunRuleset,
  getQuestRunRuleset,
  normalizeRunRuleset
} from "../../src/game/run-ruleset.js";
import { mustRestartOnCurrentRuleset } from "../../src/game/active-run-locator.js";
import { summarizeWardenMode } from "../../src/game/warden-mode.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";
import { offlineReplayConfigFor } from "../../server/run-replay.js";

const LEVEL_IDS = /** @type {const} */ ([
  "bright-start",
  "trail-scout",
  "maze-master"
]);
const DIRECTIONS = /** @type {const} */ (["up", "right", "down", "left"]);
const WARDEN_MODES = /** @type {const} */ ([
  "patrol",
  "lured",
  "hunt",
  "intercept"
]);

/**
 * @param {import("./_prng.js").Rng} rng
 * @param {number} [minLab]
 * @param {number} [maxLab]
 */
function pickSeedAndConfig(rng, minLab = 1, maxLab = 20) {
  const levelId = rng.pick(LEVEL_IDS);
  const labyrinthNumber = rng.int(minLab, maxLab);
  const seed = `PROP-${rng.string(4, 10, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`;
  return { levelId, labyrinthNumber, seed, config: getLabyrinthConfig(levelId, labyrinthNumber) };
}

describe("PRNG & shrinking harness invariants", () => {
  it("produces deterministic streams and shrinks failing counterexamples", () => {
    const a = createRng("echo-seed-1");
    const b = createRng("echo-seed-1");
    const seqA = Array.from({ length: 20 }, () => a.int(-100, 100));
    const seqB = Array.from({ length: 20 }, () => b.int(-100, 100));
    expect(seqA).toEqual(seqB);

    let caught = /** @type {Error | null} */ (null);
    try {
      forall(
        {
          generate: (rng) => ({
            n: rng.int(10, 500),
            arr: Array.from({ length: rng.int(2, 8) }, () => rng.int(0, 50)),
            tag: rng.string(3, 12)
          }),
          shrink: (v) =>
            shrinkRecord(v, {
              n: (n) => shrinkInt(n, 0),
              arr: (arr) => shrinkArray(arr, (x) => shrinkInt(x, 0), 0),
              tag: (s) => shrinkString(s, 0)
            })
        },
        (v) => {
          expect(v.n).toBeLessThan(15);
        },
        { seed: 42, runs: 30, maxShrinks: 100, label: "shrink-smoke" }
      );
    } catch (error) {
      caught = /** @type {Error} */ (error);
    }
    expect(caught).not.toBeNull();
    expect(caught?.message).toContain('"n":15');
    expect(caught?.message).toContain('"arr":[]');
    expect(caught?.message).toContain('"tag":""');
  });
});

describe("Engine bug-fix properties", () => {
  it("8fd5e15: every current gen1 and gen2 Ruleset keeps all objectives mutually reachable across seeded Runs", () => {
    forall(
      (rng) => {
        const useGen2 = rng.bool(0.5);
        const { labyrinthNumber, seed, config } = pickSeedAndConfig(rng);
        const questRuleset = getQuestRunRuleset(labyrinthNumber);
        if (useGen2) {
          const revision = rng.pick(SUCCESSOR_REVISIONS);
          const ruleset = normalizeRunRuleset(
            {
              atlasRegionId: questRuleset.atlasRegionId,
              revision
            },
            labyrinthNumber
          );
          return {
            useGen2,
            seed,
            config,
            ruleset: ruleset ?? {
              atlasRegionId: questRuleset.atlasRegionId,
              revision: "classic-v2",
              label: "Classic Rules"
            }
          };
        }
        const classic = rng.bool(0.2);
        return {
          useGen2,
          seed,
          config,
          ruleset: classic
            ? getClassicRunRuleset(labyrinthNumber)
            : questRuleset
        };
      },
      ({ useGen2, seed, config, ruleset }) => {
        const run = useGen2
          ? createGen2Run(seed, { ...config, ruleset })
          : createGen1Run(seed, { ...config, ruleset });
        const checkTrap = useGen2 ? canBeTrappedGen2 : canBeTrappedGen1;
        const checkReach = useGen2 ? reachabilityGen2 : reachabilityGen1;

        expect(checkTrap(run)).toBe(false);
        const objectives = [run.gate, ...run.echoes];
        const shortcuts = [...run.echoBridges, ...run.tideDoors];
        expect(
          checkReach(run.labyrinth, run.explorer, objectives, run.windways, shortcuts)
        ).toBe(true);
      },
      { seed: "8fd5e15-reachability", runs: 36, label: "objective-reachability" }
    );
  });

  it("8fd5e15: everyReachableTileReachesObjectives rejects one-way pocket traps on arbitrary generated boards", () => {
    forall(
      (rng) => {
        const size = rng.pick([7, 9, 11]);
        const labyrinth = Array.from({ length: size }, () =>
          Array.from({ length: size }, () => 0)
        );
        // Carve a main corridor along row 1 (cols 1..size-2), a side alcove at (2, triggerCol), and an isolated pocket at bottom-right.
        for (let c = 1; c <= size - 2; c += 1) {
          labyrinth[1][c] = 1;
        }
        const triggerCol = rng.int(2, size - 3);
        labyrinth[2][triggerCol] = 1;
        const pocketRow = size - 2;
        const pocketCol = size - 2;
        labyrinth[pocketRow][pocketCol] = 1;
        labyrinth[pocketRow][pocketCol - 1] = 1;

        const explorer = { row: 1, col: 1 };
        const gate = { row: 1, col: size - 2 };
        const windwaySource = { row: 2, col: triggerCol };
        const usePocket = rng.bool(0.5);
        return {
          labyrinth,
          explorer,
          gate,
          windwaySource,
          pocket: { row: pocketRow, col: pocketCol },
          usePocket,
          useGen2: rng.bool(0.5)
        };
      },
      ({ labyrinth, explorer, gate, windwaySource, pocket, usePocket, useGen2 }) => {
        const checkReach = useGen2 ? reachabilityGen2 : reachabilityGen1;
        // Stepping down from row 1 onto (2, triggerCol) fires the Windway.
        const windways = [
          {
            source: windwaySource,
            direction: /** @type {const} */ ("down"),
            destination: usePocket ? pocket : { row: 1, col: 2 }
          }
        ];
        const ok = checkReach(labyrinth, explorer, [gate], windways, []);
        expect(ok).toBe(!usePocket);
      },
      { seed: "8fd5e15-pocket-trap", runs: 30, label: "pocket-trap-rejection" }
    );
  });

  it("8fd5e15: openShortcutAcrossWall requires open=true, exact midpoint wall, and symmetric endpoints", () => {
    forall(
      {
        generate: (rng) => {
          const row = rng.int(1, 15);
          const col = rng.int(1, 15);
          const horizontal = rng.bool(0.5);
          const from = { row, col };
          const to = horizontal ? { row, col: col + 2 } : { row: row + 2, col };
          const wall = {
            row: (from.row + to.row) / 2,
            col: (from.col + to.col) / 2
          };
          const open = rng.bool(0.5);
          const reverse = rng.bool(0.5);
          const wrongWall = rng.bool(0.3);
          return { from, to, wall, open, reverse, wrongWall };
        },
        shrink: (v) =>
          shrinkRecord(v, {
            open: (b) => (b ? [false] : []),
            reverse: (b) => (b ? [false] : []),
            wrongWall: (b) => (b ? [false] : [])
          })
      },
      ({ from, to, wall, open, reverse, wrongWall }) => {
        const shortcuts = [{ from, to, open, echoIndex: 0 }];
        const pos = reverse ? to : from;
        const expectedDest = reverse ? from : to;
        const probeWall = wrongWall ? { row: wall.row + 1, col: wall.col } : wall;

        for (const fn of [shortcutGen1, shortcutGen2]) {
          const match = fn(shortcuts, pos, probeWall);
          if (open && !wrongWall) {
            expect(match?.destination).toEqual(expectedDest);
          } else {
            expect(match).toBeUndefined();
          }
        }

        // Gen2 mask and Tide phase overrides take precedence over stored shortcut.open.
        const bridgeDisagree = [{ from, to, open: !open, echoIndex: 0 }];
        const bridgeMatch = shortcutGen2(bridgeDisagree, pos, probeWall, open ? 1 : 0, false);
        if (open && !wrongWall) {
          expect(bridgeMatch?.destination).toEqual(expectedDest);
        } else {
          expect(bridgeMatch).toBeUndefined();
        }

        const tideDisagree = [{ from, to, open: !open, id: 0 }];
        const tideMatch = shortcutGen2(tideDisagree, pos, probeWall, 0, open);
        if (open && !wrongWall) {
          expect(tideMatch?.destination).toEqual(expectedDest);
        } else {
          expect(tideMatch).toBeUndefined();
        }
      },
      { seed: "8fd5e15-shortcut-wall", runs: 60, label: "shortcut-midpoint" }
    );
  });

  it("4578a33: currentRunRuleset and mustRestartOnCurrentRuleset upgrade trapped windways-v1 and preserve valid Runs", () => {
    forall(
      (rng) => {
        const labyrinthNumber = rng.int(1, 20);
        const isLegacyV1 = rng.bool(0.45);
        const hasTrap = rng.bool(0.5);
        const nullRecovered = rng.bool(0.3);
        const ruleset = isLegacyV1
          ? { atlasRegionId: "developing", revision: "windways-v1", label: "Windways" }
          : rng.bool(0.4)
            ? getClassicRunRuleset(labyrinthNumber)
            : getQuestRunRuleset(labyrinthNumber);
        return { labyrinthNumber, isLegacyV1, hasTrap, nullRecovered, ruleset };
      },
      ({ isLegacyV1, hasTrap, nullRecovered, ruleset }) => {
        const upgraded = currentRunRuleset(ruleset);
        expect(upgraded.atlasRegionId).toBe(ruleset.atlasRegionId);
        // Idempotent
        expect(currentRunRuleset(upgraded)).toEqual(upgraded);
        if (isLegacyV1) {
          expect(upgraded.revision).toBe("windways-v2");
        } else {
          expect(upgraded.revision).toBe(ruleset.revision);
        }

        const recovered = nullRecovered
          ? null
          : hasTrap
            ? {
                labyrinth: [
                  [0, 0, 0, 0, 0],
                  [0, 1, 1, 0, 0],
                  [0, 0, 0, 0, 0],
                  [0, 0, 0, 1, 0],
                  [0, 0, 0, 0, 0]
                ],
                explorer: { row: 1, col: 1, vitality: 3, maxVitality: 3 },
                gate: { row: 1, col: 2, open: false },
                echoes: [],
                windways: [
                  {
                    source: { row: 1, col: 2 },
                    direction: /** @type {const} */ ("right"),
                    destination: { row: 3, col: 3 }
                  }
                ]
              }
            : {
                labyrinth: [
                  [0, 0, 0, 0, 0],
                  [0, 1, 1, 1, 0],
                  [0, 0, 0, 0, 0],
                  [0, 0, 0, 0, 0],
                  [0, 0, 0, 0, 0]
                ],
                explorer: { row: 1, col: 1, vitality: 3, maxVitality: 3 },
                gate: { row: 1, col: 3, open: false },
                echoes: [],
                windways: []
              };

        const shouldRestart = mustRestartOnCurrentRuleset(ruleset, recovered);
        if (!isLegacyV1) {
          expect(shouldRestart).toBe(false);
        } else if (nullRecovered || hasTrap) {
          expect(shouldRestart).toBe(true);
        } else {
          expect(shouldRestart).toBe(false);
        }
      },
      { seed: "4578a33-legacy-windway", runs: 50, label: "legacy-windway-restart" }
    );
  });

  it("8fd5e15: offlineReplayConfigFor accepts valid Quest/Classic/Successor revisions and throws ReplayInputError otherwise", () => {
    forall(
      (rng) => {
        const levelId = rng.pick(LEVEL_IDS);
        const labyrinthNumber = rng.int(1, 20);
        const expectedRegion = getQuestRunRuleset(labyrinthNumber).atlasRegionId;
        const validRevisions = [
          "classic-v1",
          "classic-v2",
          getQuestRunRuleset(labyrinthNumber).revision,
          ...(expectedRegion === "developing" ? ["windways-v1", "windways-v3"] : [])
        ];
        const useValid = rng.bool(0.5);
        const revision = useValid
          ? rng.pick(validRevisions)
          : rng.pick(["bogus-v9", "windways-v99", "", 123, "echo-hush-v99"]);
        return { levelId, labyrinthNumber, revision, useValid };
      },
      ({ levelId, labyrinthNumber, revision, useValid }) => {
        if (useValid) {
          const cfg = offlineReplayConfigFor(
            levelId,
            labyrinthNumber,
            /** @type {string} */ (revision)
          );
          expect(cfg.ruleset.revision).toBe(revision);
        } else {
          expect(() =>
            offlineReplayConfigFor(
              levelId,
              labyrinthNumber,
              /** @type {string} */ (revision)
            )
          ).toThrow(/ruleset/i);
        }
      },
      { seed: "8fd5e15-replay-cfg", runs: 40, label: "offlineReplayConfigFor" }
    );
  });

  it("f93ea23: summarizeWardenMode strictly ranks intercept > hunt > lured > patrol, and cleared when empty", () => {
    forall(
      {
        generate: (rng) => {
          const count = rng.int(0, 8);
          return Array.from({ length: count }, () => ({
            mode: rng.pick(WARDEN_MODES)
          }));
        },
        shrink: (wardens) => shrinkArray(wardens, undefined, 0)
      },
      (wardens) => {
        const mode = summarizeWardenMode({ wardens });
        if (wardens.length === 0) {
          expect(mode).toBe("cleared");
        } else if (wardens.some((w) => w.mode === "intercept")) {
          expect(mode).toBe("intercept");
        } else if (wardens.some((w) => w.mode === "hunt")) {
          expect(mode).toBe("hunt");
        } else if (wardens.some((w) => w.mode === "lured")) {
          expect(mode).toBe("lured");
        } else {
          expect(mode).toBe("patrol");
        }
      },
      { seed: "f93ea23-warden-mode", runs: 80, label: "summarizeWardenMode" }
    );
  });

  it("4d6601d (Q-46): actionAdvancedRun agrees across gen1 & gen2 and rejects no-op ring-bell clones", () => {
    forall(
      (rng) => {
        const useGen2 = rng.bool(0.5);
        const { labyrinthNumber, seed, config } = pickSeedAndConfig(rng, 16, 20);
        const actions = Array.from({ length: rng.int(4, 12) }, () => {
          const kind = rng.int(0, 9);
          if (kind < 7) return { type: "move", direction: rng.pick(DIRECTIONS) };
          if (kind === 7) return { type: "pulse" };
          return { type: "ring-bell" };
        });
        return { useGen2, labyrinthNumber, seed, config, actions };
      },
      ({ useGen2, labyrinthNumber, seed, config, actions }) => {
        const questRuleset = getQuestRunRuleset(labyrinthNumber);
        const ruleset = useGen2
          ? {
              atlasRegionId: questRuleset.atlasRegionId,
              revision: /** @type {const} */ ("warden-bells-v2"),
              label: "Warden Bells"
            }
          : questRuleset;
        /** @type {any} */
        let run = useGen2
          ? createGen2Run(seed, { ...config, ruleset })
          : createGen1Run(seed, { ...config, ruleset });

        for (const action of actions) {
          if (run.status !== "active") break;
          const prev = run;
          run = useGen2
            ? applyGen2Action(run, /** @type {any} */ (action))
            : applyGen1Action(run, /** @type {any} */ (action));

          const g1 = actionAdvancedGen1(/** @type {any} */ (prev), /** @type {any} */ (run), action);
          const g2 = actionAdvancedGen2(/** @type {any} */ (prev), /** @type {any} */ (run), action);
          expect(g1).toBe(g2);

          // Cloned Run with unchanged moves & status must NEVER register as advanced for ring-bell / move / pulse.
          const clonedNoOp = {
            ...prev,
            event: { type: "blocked", message: "No Signal Bell is beside you." }
          };
          expect(
            actionAdvancedGen1(/** @type {any} */ (prev), /** @type {any} */ (clonedNoOp), action)
          ).toBe(false);
          expect(
            actionAdvancedGen2(/** @type {any} */ (prev), /** @type {any} */ (clonedNoOp), action)
          ).toBe(false);
        }
      },
      { seed: "4d6601d-action-advanced", runs: 30, label: "actionAdvancedRun" }
    );
  });

  it("57f31ed & f93ea23: gen2 Wardens obey Lured N-12, post-Challenge fresh plans, defeated bounds, and second-Pulse refusal", () => {
    forall(
      (rng) => {
        const { labyrinthNumber, seed, config } = pickSeedAndConfig(rng);
        const questRuleset = getQuestRunRuleset(labyrinthNumber);
        const revision = rng.pick(SUCCESSOR_REVISIONS);
        const ruleset = normalizeRunRuleset(
          { atlasRegionId: questRuleset.atlasRegionId, revision },
          labyrinthNumber
        ) ?? {
          atlasRegionId: questRuleset.atlasRegionId,
          revision: "classic-v2",
          label: "Classic Rules"
        };
        const stepSeeds = Array.from({ length: 24 }, () => rng.int(0, 999));
        return { seed, config, ruleset, stepSeeds };
      },
      ({ seed, config, ruleset, stepSeeds }) => {
        let run = createGen2Run(seed, { ...config, ruleset });
        const maxDefeated = run.config.wardenCount + (run.gateWarden ? 1 : 0);

        for (const roll of stepSeeds) {
          if (run.status === "won" || run.status === "lost") break;
          const before = run;
          /** @type {any} */
          let action;
          if (run.status === "challenge") {
            action = !run.challenge?.question
              ? {
                  type: "provide-question",
                  question: {
                    id: `prop-q-${roll}`,
                    prompt: "1 + 1?",
                    choices: [
                      { id: "a", label: "2" },
                      { id: "b", label: "3" }
                    ],
                    answerId: "a",
                    hint: "Count.",
                    explanation: "Two.",
                    difficultyBand: "foundation",
                    difficultyRank: 1,
                    topicId: "addition",
                    learningObjectiveId: "obj-1"
                  }
                }
              : roll % 4 === 0
                ? { type: "skip-question" }
                : { type: "answer-question", answerId: roll % 3 !== 0 ? "a" : "b" };
          } else if (run.pulseExpiresAt !== null && roll % 5 === 0) {
            // Immediate second Pulse from same tile finds no new tiles (N-14): spends nothing.
            if (run.event.type === "pulse") {
              const afterImmediateSecond = applyGen2Action(run, { type: "pulse" });
              expect(afterImmediateSecond.moves).toBe(run.moves);
              expect(afterImmediateSecond.pulses).toBe(run.pulses);
            }
            action = { type: "move", direction: DIRECTIONS[roll % 4] };
          } else if (roll % 11 === 0 && run.pulses > 0 && run.pulseExpiresAt === null) {
            action = { type: "pulse" };
          } else if (roll % 13 === 0 && run.signalBells.some((b) => !b.spent)) {
            action = { type: "ring-bell" };
          } else {
            action = { type: "move", direction: DIRECTIONS[roll % 4] };
          }

          run = applyGen2Action(run, action);
          expect(run.wardensDefeated).toBeLessThanOrEqual(maxDefeated);
          expect(run.wardens.every((w) => Boolean(w.next))).toBe(true);

          if (before.status === "challenge" && run.status === "active") {
            expect(planWardens(run).wardens).toEqual(run.wardens);
          }

          if (before.status === "active") {
            const hadContact = run.events.some((e) => e.type === "warden-contact");
            if (!hadContact) {
              const luredBefore = before.wardens.filter((w) => w.mode === "lured");
              if (luredBefore.length > 0) {
                const reserved = new Set([
                  ...(before.explorer.row === before.gate.row &&
                  before.explorer.col === before.gate.col
                    ? []
                    : [positionKey(before.gate)]),
                  ...before.windways.map(({ source }) => positionKey(source)),
                  ...before.echoes
                    .filter((e) => !e.collected)
                    .map((e) => positionKey(e))
                ]);
                const shortcuts = [...before.echoBridges, ...before.tideDoors];
                const dists = distancesFrom(
                  before.labyrinth,
                  before.explorer,
                  shortcuts,
                  reserved
                );
                const rawAt = (/** @type {{ row: number, col: number }} */ tile) =>
                  dists.get(positionKey(tile)) ?? Infinity;
                const distAt = (/** @type {{ row: number, col: number }} */ tile) =>
                  dists.has(positionKey(tile))
                    ? rawAt(tile)
                    : Math.min(
                        ...passageNeighbors(before.labyrinth, tile, shortcuts).map(rawAt)
                      ) + 1;
                for (const w of luredBefore) {
                  const after = run.wardens.find((c) => c.id === w.id);
                  if (after) {
                    expect(distAt(after)).toBeGreaterThanOrEqual(distAt(w));
                  }
                }
              }
              if (run.event.type !== "signal-bell-rung") {
                expect(planWardens(run).wardens).toEqual(run.wardens);
              }
            }
          }
        }
      },
      { seed: "57f31ed-gen2-e3", runs: 25, label: "gen2-e3-wardens-and-pulse" }
    );

    // Fixed successful ring-bell fixture: stored plan is Lured and visible Warden does not step.
    const baseBellRun = createGen2Run("RING-BELL-FIXED", {
      ...offlineReplayConfigFor("bright-start", 17, "warden-bells-v2"),
      wardenCount: 1
    });
    const inSightPassages = baseBellRun.inSight
      .map((k) => {
        const [row, col] = k.split(",").map(Number);
        return { row, col };
      })
      .filter(
        (p) =>
          baseBellRun.labyrinth[p.row]?.[p.col] === 1 &&
          !(p.row === baseBellRun.explorer.row && p.col === baseBellRun.explorer.col)
      );
    expect(inSightPassages.length).toBeGreaterThanOrEqual(2);
    const bellTile = inSightPassages[0];
    const wardenTile = inSightPassages[inSightPassages.length - 1];
    const bellReadyRun = {
      ...baseBellRun,
      signalBells: [{ id: 0, row: bellTile.row, col: bellTile.col, spent: false }],
      wardens: [
        {
          ...baseBellRun.wardens[0],
          row: wardenTile.row,
          col: wardenTile.col,
          mode: /** @type {const} */ ("patrol"),
          next: { row: baseBellRun.explorer.row, col: baseBellRun.explorer.col }
        }
      ]
    };
    const afterBell = applyGen2Action(bellReadyRun, { type: "ring-bell" });
    expect(afterBell.event.type).toBe("signal-bell-rung");
    expect(afterBell.wardens[0].mode).toBe("lured");
    expect({ row: afterBell.wardens[0].row, col: afterBell.wardens[0].col }).toEqual(wardenTile);
  });

  it("helpers.everyReachableTileReachesObjectives treats EchoBridge shortcuts as open when checking one-way pockets", () => {
    // 5x7 labyrinth with left chamber (cols 1..2) and isolated right pocket (col 4..5) joined by a closed EchoBridge across wall (2,3).
    const lab = [
      [0, 0, 0, 0, 0, 0, 0],
      [0, 1, 1, 0, 1, 1, 0],
      [0, 1, 1, 0, 1, 1, 0],
      [0, 1, 1, 0, 1, 1, 0],
      [0, 0, 0, 0, 0, 0, 0]
    ];
    const start = { row: 2, col: 1 };
    const objectives = [{ row: 2, col: 2 }];
    const echoBridges = [
      /** @type {any} */ ({
        echoIndex: 0,
        from: { row: 2, col: 2 },
        to: { row: 2, col: 4 },
        open: false
      })
    ];
    // With EchoBridge open in forward BFS (withShortcuts=true), (2,4) is reachable,
    // but cannot return to (2,2) when shortcuts are closed (withShortcuts=false) -> false.
    expect(reachabilityGen2(lab, start, objectives, [], echoBridges)).toBe(false);
  });
});
