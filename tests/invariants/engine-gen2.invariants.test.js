import { describe, expect, it, vi } from "vitest";
import { applyAction, createRun } from "../../src/game/engine-gen2/entry.js";
import {
  distancesFrom,
  escapeScore,
  everyReachableTileReachesObjectives,
  passageNeighbors,
  positionKey,
  pulseRadius,
  tidePhaseOpen
} from "../../src/game/engine-gen2/helpers.js";
import { validateRun } from "../../src/game/engine-gen2/validator.js";
import { SUCCESSOR_REVISIONS } from "../../src/game/engine-gen2/successor-revisions.js";
import { successorRulesRow } from "../../src/game/engine-gen2/successor-table.js";
import { describeCompassState, describeListenTargets } from "../../src/game/trail-compass.js";
import { summarizeWardenMode } from "../../src/game/warden-mode.js";
import { findSoftLock } from "../../scripts/sweep-e4-soft-lock.mjs";
import { offlineReplayConfigFor } from "../../server/run-replay.js";
import { QUEST_LEVELS, getLabyrinthConfig } from "../../src/questions/quest-levels.js";
import { RUN_REPLAY_MAX_SCORE } from "../../src/game/run-replay-contract.js";

/** @typedef {import("../../src/game/engine-gen2/game-session.js").GameRun} Gen2Run */
/** @typedef {import("../../src/game/engine-gen2/game-session.js").Direction} Direction */

const DIRECTIONS = /** @type {const} */ (["up", "right", "down", "left"]);
const LEVELS = /** @type {const} */ (["bright-start", "trail-scout", "maze-master"]);
/** @type {Readonly<Record<string, number>>} */
const FIRST_LABYRINTH = Object.freeze({
  "classic-v2": 1,
  "echo-hush-v2": 1,
  "windways-v3": 5,
  "echo-bridges-v2": 9,
  "tide-doors-v2": 13,
  "warden-bells-v2": 17
});

const QUESTION = {
  id: "inv-q",
  prompt: "1+1?",
  choices: [
    { id: "a", label: "2" },
    { id: "b", label: "3" }
  ],
  answerId: "a",
  hint: "2",
  explanation: "1+1=2",
  difficultyBand: "foundation",
  topicId: "arithmetic",
  learningObjectiveId: "inv-obj"
};

/** @param {number} seed */
function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** @param {Gen2Run} run @param {Direction} direction */
function neighborOf(run, direction) {
  const delta = { up: [-1, 0], right: [0, 1], down: [1, 0], left: [0, -1] }[direction];
  return { row: run.explorer.row + delta[0], col: run.explorer.col + delta[1] };
}

describe("Gen2 engine invariants", () => {
  it("INV-01: validated non-fallback runs across all 6 successor revisions have zero soft-locks", () => {
    for (let i = 0; i < 36; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      const level = LEVELS[Math.floor(i / SUCCESSOR_REVISIONS.length) % LEVELS.length];
      const run = createRun(`INV01-${i}`, {
        ...offlineReplayConfigFor(level, num, revision),
        wardenCount: 0
      });
      if (!run.fallback) {
        expect(validateRun(run)).toEqual([]);
        const shortcuts = [...run.echoBridges, ...run.tideDoors];
        expect(
          everyReachableTileReachesObjectives(
            run.labyrinth,
            run.explorer,
            [run.gate, ...run.echoes],
            run.windways,
            shortcuts
          )
        ).toBe(true);
        // Full (tile x mask x tidePhase) state-graph soft-lock search on bright-start boards (<= 15x15, <= 4 echoes).
        if (level === "bright-start") {
          expect(findSoftLock(run)).toBeNull();
        }
      }
    }
  });

  it("INV-02: findPar equals exact shortest Move count without Pulse in applyAction across all 6 revisions", () => {
    for (let i = 0; i < 24; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      const run = createRun(`INV02-${i}`, {
        ...offlineReplayConfigFor("bright-start", num, revision),
        wardenCount: 0,
        gateWarden: false
      });
      const startPhase = run.tideDoors.length ? run.moves % (2 * (run.tidePeriod ?? 2)) : 0;
      const seen = new Set([`${run.explorer.row},${run.explorer.col},0,${startPhase}`]);
      /** @type {Gen2Run[]} */
      const queue = [run];
      let shortest = Number.POSITIVE_INFINITY;
      for (const cur of queue) {
        if (cur.status === "won") {
          shortest = cur.moves;
          break;
        }
        if (cur.moves > run.par) continue;
        for (const direction of DIRECTIONS) {
          const next = applyAction(cur, { type: "move", direction });
          if (next.moves === cur.moves) continue;
          const mask = next.echoes.reduce(
            (m, echo, idx) => (echo.collected ? m | (1 << idx) : m),
            0
          );
          const phase = next.tideDoors.length ? next.moves % (2 * (next.tidePeriod ?? 2)) : 0;
          const key = `${next.explorer.row},${next.explorer.col},${mask},${phase}`;
          if (!seen.has(key)) {
            seen.add(key);
            queue.push(next);
          }
        }
      }
      expect(shortest).toBe(run.par);
    }
  });

  it("INV-04: validated non-fallback runs satisfy N-01, N-16, N-17, R-17, and R-30", () => {
    for (let i = 0; i < 60; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      const level = LEVELS[Math.floor(i / SUCCESSOR_REVISIONS.length) % LEVELS.length];
      const run = createRun(`INV04-${i}`, successorRulesRow(revision, level, num));
      if (run.fallback) continue;
      expect(validateRun(run)).toEqual([]);
      const area = run.config.size ** 2;
      expect(run.par).toBeGreaterThanOrEqual(0.15 * area);
      expect(run.par).toBeLessThanOrEqual(0.39 * area);
      expect(pulseRadius(run.config.size)).toBe(Math.floor(run.config.size / 2) - 1);
    }
  });

  it("INV-07: Tide phase is strictly tidePhaseOpen(moves, period, offset) and never changes on bumps", () => {
    for (let i = 0; i < 20; i += 1) {
      const num = 13 + (i % 4);
      let run = createRun(`INV07-${i}`, {
        ...offlineReplayConfigFor("bright-start", num, "tide-doors-v2"),
        wardenCount: 0
      });
      const period = /** @type {number} */ (run.tidePeriod);
      const offset = /** @type {number} */ (run.tideOffset);
      const rand = mulberry32(i + 500);
      for (let step = 0; step < 50 && run.status === "active"; step += 1) {
        const expectedOpen = tidePhaseOpen(run.moves, period, offset);
        for (const door of run.tideDoors) {
          expect(door.open).toBe(expectedOpen);
        }
        const dir = DIRECTIONS[Math.floor(rand() * 4)];
        const adj = neighborOf(run, dir);
        const isWall =
          run.labyrinth[adj.row]?.[adj.col] !== 1 &&
          !run.tideDoors.some(
            (d) =>
              d.open &&
              (d.from.row + d.to.row) / 2 === adj.row &&
              (d.from.col + d.to.col) / 2 === adj.col &&
              ((d.from.row === run.explorer.row && d.from.col === run.explorer.col) ||
                (d.to.row === run.explorer.row && d.to.col === run.explorer.col))
          );
        const prevMoves = run.moves;
        const prevOpen = run.tideDoors[0]?.open;
        run = applyAction(run, { type: "move", direction: dir });
        if (isWall) {
          expect(run.moves).toBe(prevMoves);
          expect(run.tideDoors[0]?.open).toBe(prevOpen);
        }
        for (const door of run.tideDoors) {
          expect(door.open).toBe(tidePhaseOpen(run.moves, period, offset));
        }
      }
    }
  });

  it("INV-08 & INV-09 & INV-11: Fog LOS blocks through walls, revealed grows monotonically, Pulse refusal is idempotent, and Compass Listen hides Fog entities", () => {
    for (let i = 0; i < 30; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      let run = createRun(`INV08-${i}`, offlineReplayConfigFor("bright-start", num, revision));
      const rand = mulberry32(i + 900);
      for (let step = 0; step < 30 && run.status === "active"; step += 1) {
        // INV-08: Every d=2 tile in inSight must have an open intermediate passage.
        for (const key of run.inSight) {
          const [r, c] = key.split(",").map(Number);
          const dr = r - run.explorer.row;
          const dc = c - run.explorer.col;
          const dist = Math.abs(dr) + Math.abs(dc);
          expect(dist).toBeLessThanOrEqual(2);
          if (dist === 2) {
            const viaRow = dr !== 0 && run.labyrinth[run.explorer.row + Math.sign(dr)]?.[run.explorer.col] === 1;
            const viaCol = dc !== 0 && run.labyrinth[run.explorer.row]?.[run.explorer.col + Math.sign(dc)] === 1;
            expect(viaRow || viaCol).toBe(true);
          }
        }
        // INV-11: Compass Listen targets only appear on inSight + pulseVisible.
        const seen = new Set([...run.inSight, ...run.pulseVisible]);
        for (const target of describeListenTargets(run)) {
          expect(seen.has(target.key)).toBe(true);
        }
        // INV-09: Pulse refusal is state-idempotent (only event changes).
        const pulsed = applyAction(run, { type: "pulse" });
        if (pulsed.event.type === "pulse-refused" || pulsed.event.type === "pulse-empty") {
          expect({ ...pulsed, event: run.event, events: run.events }).toEqual(run);
        }
        const prevRevealed = new Set(run.revealed);
        const next = applyAction(run, { type: "move", direction: DIRECTIONS[Math.floor(rand() * 4)] });
        for (const key of prevRevealed) {
          expect(next.revealed).toContain(key);
        }
        if (next.status === "challenge") break;
        run = next;
      }
    }
  });

  it("INV-13 & INV-14 & INV-16: Telegraph matches step (N-02), Lured never approaches (N-12), wardensDefeated bounded (B-128), and terminal states immutable (R-28)", () => {
    for (let i = 0; i < 60; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      const level = LEVELS[Math.floor(i / SUCCESSOR_REVISIONS.length) % LEVELS.length];
      let run = createRun(`INV13-${i}`, offlineReplayConfigFor(level, num, revision));
      const rand = mulberry32(i + 2024);
      for (let step = 0; step < 50 && (run.status === "active" || run.status === "challenge"); step += 1) {
        const before = run;
        /** @type {import("../../src/game/engine-gen2/game-session.js").GameAction} */
        const action =
          before.status === "challenge"
            ? !before.challenge?.question
              ? { type: "provide-question", question: QUESTION }
              : { type: "answer-question", answerId: rand() < 0.75 ? "a" : "b" }
            : rand() < 0.12
              ? { type: "pulse" }
              : rand() < 0.24
                ? { type: "ring-bell" }
                : { type: "move", direction: DIRECTIONS[Math.floor(rand() * 4)] };
        run = applyAction(before, action);
        // INV-16: vitality non-increasing and bounded, wardensDefeated bounded.
        expect(run.explorer.vitality).toBeLessThanOrEqual(before.explorer.vitality);
        expect(run.explorer.vitality).toBeGreaterThanOrEqual(0);
        expect(run.wardensDefeated).toBeLessThanOrEqual(
          run.config.wardenCount + (run.gateWarden ? 1 : 0)
        );
        if (run.status !== "active" && run.status !== "challenge") continue;
        if (before.status !== "active") continue;
        const contact = run.events.some((e) => e.type === "warden-contact");
        const hushed = run.event.type === "echo-collected" && run.rules.twist === "echo-hush";
        const challengeStart = run.status === "challenge";
        if (run.moves !== before.moves && !contact && !hushed && !challengeStart && action.type !== "ring-bell") {
          for (const warden of before.wardens) {
            const after = run.wardens.find((w) => w.id === warden.id);
            expect(after).toBeDefined();
            if (after) {
              expect({ row: after.row, col: after.col }).toEqual(warden.next);
            }
          }
          // INV-14: Lured wardens do not decrease distance to Explorer at ring/pre-step state.
          const lured = before.wardens.filter((w) => w.mode === "lured");
          if (lured.length > 0) {
            const reserved = new Set([
              ...(before.explorer.row === before.gate.row && before.explorer.col === before.gate.col
                ? []
                : [positionKey(before.gate)]),
              ...before.windways.map((w) => positionKey(w.source)),
              ...before.echoes.filter((e) => !e.collected).map((e) => positionKey(e))
            ]);
            const shortcuts = [...before.echoBridges, ...before.tideDoors];
            const distMap = distancesFrom(before.labyrinth, before.explorer, shortcuts, reserved);
            const rawAt = (/** @type {{ row: number, col: number }} */ p) =>
              distMap.get(positionKey(p)) ?? Number.POSITIVE_INFINITY;
            const at = (/** @type {{ row: number, col: number }} */ p) =>
              distMap.has(positionKey(p))
                ? rawAt(p)
                : Math.min(...passageNeighbors(before.labyrinth, p, shortcuts).map(rawAt)) + 1;
            for (const w of lured) {
              const after = run.wardens.find((c) => c.id === w.id);
              if (after) expect(at(after)).toBeGreaterThanOrEqual(at(w));
            }
          }
        }
      }
      if (run.status === "won" || run.status === "lost") {
        expect(applyAction(run, { type: "move", direction: "up" })).toBe(run);
        expect(applyAction(run, { type: "pulse" })).toBe(run);
        expect(applyAction(run, { type: "ring-bell" })).toBe(run);
        expect(applyAction(run, { type: "tick", deltaMs: 500 })).toBe(run);
      }
    }
  });

  it("INV-17: Run Score on shipped Quest Levels stays within [0, RUN_REPLAY_MAX_SCORE] and [500, 1500] on escape", () => {
    for (const level of QUEST_LEVELS) {
      for (let num = 1; num <= 20; num += 1) {
        const cfg = getLabyrinthConfig(level.id, num);
        const maxGen1 = cfg.echoCount * 50 + cfg.wardenCount * 100 + 500;
        const maxGen2Vitality = cfg.vitality + (num >= 17 ? 1 : 0);
        const maxGen2 = escapeScore(maxGen2Vitality, 10, 10);
        expect(maxGen1).toBeLessThanOrEqual(RUN_REPLAY_MAX_SCORE);
        expect(maxGen2).toBeLessThanOrEqual(RUN_REPLAY_MAX_SCORE);
        expect(escapeScore(1, 10_000, 10)).toBe(500);
      }
    }
  });

  it("INV-23 (bounded N>=1000): across 1,200 seeded states, start sight >= 2, par is finite, and Warden mode rank matches intercept > hunt > lured > patrol", () => {
    let statesChecked = 0;
    const rankOrder = ["intercept", "hunt", "lured", "patrol"];
    for (let i = 0; i < 60; i += 1) {
      const revision = SUCCESSOR_REVISIONS[i % SUCCESSOR_REVISIONS.length];
      const num = FIRST_LABYRINTH[revision] + (Math.floor(i / 6) % 4);
      let run = createRun(`INV23-${i}`, offlineReplayConfigFor("bright-start", num, revision));
      expect(run.inSight.length).toBeGreaterThanOrEqual(2);
      expect(Number.isFinite(run.par)).toBe(true);
      const rand = mulberry32(i + 7777);
      for (let step = 0; step < 20 && (run.status === "active" || run.status === "challenge"); step += 1) {
        statesChecked += 1;
        const summary = summarizeWardenMode(run);
        if (run.wardens.length === 0) {
          expect(summary).toBe("cleared");
        } else {
          const expected = rankOrder.find((m) => run.wardens.some((w) => w.mode === m)) ?? "patrol";
          expect(summary).toBe(expected);
        }
        run = applyAction(
          run,
          run.status === "challenge"
            ? !run.challenge?.question
              ? { type: "provide-question", question: QUESTION }
              : { type: "answer-question", answerId: "a" }
            : rand() < 0.15
              ? { type: "ring-bell" }
              : { type: "move", direction: DIRECTIONS[Math.floor(rand() * 4)] }
        );
      }
    }
    expect(statesChecked).toBeGreaterThanOrEqual(1000);
  });

  it("INV-12: Trail Compass describeExit matches gen2 Windway entry direction on non-carry and carry exits", () => {
    const words = /** @type {const} */ ({ up: "north", right: "east", down: "south", left: "west" });
    const r0 = createRun("TC-WW-1", offlineReplayConfigFor("trail-scout", 6, "windways-v3"));
    const seen = new Set([positionKey(r0.explorer)]);
    const queue = [r0];
    let nonCarryChecked = 0;
    let carryChecked = 0;

    for (let qi = 0; qi < queue.length && queue.length <= 200; qi += 1) {
      const cur = queue[qi];
      const text = describeCompassState(cur);
      for (const direction of DIRECTIONS) {
        const adj = neighborOf(cur, direction);
        const w = cur.windways.find((ww) => ww.source.row === adj.row && ww.source.col === adj.col);
        const next = applyAction(cur, { type: "move", direction });
        const word = words[direction];
        if (w && w.direction !== direction) {
          nonCarryChecked += 1;
          expect(next.event.type).not.toBe("windway-travel");
          expect(text).toContain(`${word} open`);
          expect(text).not.toContain(`${word} onto a Windway`);
        } else if (w && w.direction === direction) {
          carryChecked += 1;
          if (next.status === "active") {
            expect(next.event.type).toBe("windway-travel");
          }
          expect(text).toContain(`${word} onto a Windway`);
        }
      }
      for (const direction of DIRECTIONS) {
        let nxt = applyAction(cur, { type: "move", direction });
        if (nxt.status === "challenge") {
          nxt = applyAction(nxt, { type: "provide-question", question: QUESTION });
          nxt = applyAction(nxt, { type: "answer-question", answerId: "a" });
        }
        if (nxt.status !== "active") continue;
        const k = positionKey(nxt.explorer);
        if (!seen.has(k)) {
          seen.add(k);
          queue.push(nxt);
        }
      }
    }

    expect(nonCarryChecked).toBeGreaterThan(0);
    expect(carryChecked).toBeGreaterThan(0);
  });

  it("INV-15: returnToPost never places a defeated Warden onto a Windway source or unshared Gate", () => {
    /** @type {Array<[string, number, string, number, number]>} */
    const runs = [
      ["R2P-LIVE-380", 8, "windways-v3", 381, 120],
      ["R2P-GATE-1", 17, "warden-bells-v2", 4242, 120]
    ];
    let totalDefeated = 0;

    for (const [seed, num, revision, rngSeed, maxSteps] of runs) {
      let run = createRun(seed, offlineReplayConfigFor("maze-master", num, revision));
      const rand = mulberry32(rngSeed);
      for (let step = 0; step < maxSteps && (run.status === "active" || run.status === "challenge"); step += 1) {
        const prevDefeated = run.wardensDefeated;
        run = applyAction(
          run,
          run.status === "challenge"
            ? !run.challenge?.question
              ? { type: "provide-question", question: QUESTION }
              : { type: "answer-question", answerId: "a" }
            : { type: "move", direction: DIRECTIONS[Math.floor(rand() * 4)] }
        );
        if (run.wardensDefeated > prevDefeated) totalDefeated += 1;
        if (run.status === "active") {
          const windwaySources = new Set(run.windways.map((w) => positionKey(w.source)));
          const gateKey = positionKey(run.gate);
          const explorerOnGate = positionKey(run.explorer) === gateKey;
          for (const warden of run.wardens) {
            const wKey = positionKey(warden);
            expect(windwaySources.has(wKey)).toBe(false);
            // ADR 0076:36 permits uncollected Echoes on returnToPost (locked by frozen golden logs); unshared Gate stays excluded.
            if (!explorerOnGate) {
              expect(wKey).not.toBe(gateKey);
            }
          }
        }
      }
    }

    expect(totalDefeated).toBeGreaterThan(0);
  });

  it("helpers: findPar keeps parSeen and parQ atomic when the second Int32Array allocation throws", async () => {
    vi.resetModules();
    const helpers = await import("../../src/game/engine-gen2/helpers.js");
    const run = createRun("PAR-ALLOC-SAFE", offlineReplayConfigFor("bright-start", 1, "classic-v2"));
    const expectedPar = run.par;
    const RealInt32Array = globalThis.Int32Array;
    const area = run.labyrinth.length * run.labyrinth[0].length;
    let parAllocCalls = 0;

    vi.stubGlobal(
      "Int32Array",
      new Proxy(RealInt32Array, {
        construct(target, args, newTarget) {
          if (typeof args[0] === "number" && args[0] > area) {
            parAllocCalls += 1;
            if (parAllocCalls === 2) {
              throw new RangeError("simulated OOM on parQ");
            }
          }
          return Reflect.construct(target, args, newTarget);
        }
      })
    );

    try {
      expect(() => helpers.findPar(run, 0)).toThrow(RangeError);
      vi.unstubAllGlobals();
      expect(helpers.findPar(run, 0)).toBe(expectedPar);
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
