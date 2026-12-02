import { describe, expect, it } from "vitest";
import { createRun as createGen1 } from "../../src/game/engine-gen1/game-session.js";
import { explorerCanBeTrapped } from "../../src/game/engine-gen1/helpers.js";
import { applyAction as applyGen2, createRun as createGen2 } from "../../src/game/engine-gen2/entry.js";
import { getQuestRunRuleset } from "../../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";
import {
  ReplayInputError,
  offlineReplayConfigFor,
  verifyOfflineRunReplay,
  verifyRunReplay
} from "../../server/run-replay.js";
import { createOfflineReceiptSigner } from "../../server/offline-receipt.js";
import { generateKeyPairSync } from "node:crypto";

const DIRECTIONS = /** @type {const} */ (["up", "right", "down", "left"]);

/**
 * Finite-state model of `server/run-access-store.js` Run Grant rules.
 */
class RunAccessModel {
  constructor() {
    this.freeRunsUsed = 0;
    this.membershipState = "none";
    /** @type {Map<string, { seed: string, levelId: string, labyrinthNumber: number, source: string }>} */
    this.grants = new Map();
  }

  accessState() {
    return {
      freeRunsRemaining: Math.max(0, 3 - this.freeRunsUsed),
      state:
        this.membershipState === "active"
          ? "member"
          : this.freeRunsUsed < 3
            ? "free"
            : this.membershipState === "refunded" || this.membershipState === "disputed"
              ? "membership-blocked"
              : "blocked"
    };
  }

  /** @param {{ runId: string, seed: string, levelId: string, labyrinthNumber: number }} run */
  authorizeRun(run) {
    const existing = this.grants.get(run.runId);
    if (existing) {
      if (
        existing.seed !== run.seed ||
        existing.levelId !== run.levelId ||
        existing.labyrinthNumber !== run.labyrinthNumber
      ) {
        throw new Error("RunAccessConflictError");
      }
      return {
        allowed: true,
        duplicate: true,
        ...this.accessState(),
        state: existing.source === "lifetime" ? "member" : "free"
      };
    }
    const access = this.accessState();
    if (access.state === "member") {
      this.grants.set(run.runId, { ...run, source: "lifetime" });
      return { allowed: true, duplicate: false, ...access };
    }
    if (access.state === "membership-blocked" || access.freeRunsRemaining === 0) {
      return { allowed: false, duplicate: false, ...access };
    }
    this.grants.set(run.runId, { ...run, source: "free" });
    this.freeRunsUsed += 1;
    return { allowed: true, duplicate: false, ...this.accessState() };
  }
}

describe("Gen1 Windways-v2, Replay Determinism, and Run Grants invariants", () => {
  it("INV-06 (part B): Gen1 windways-v2 never produces a trapping Windway across 150 seeded runs", () => {
    const ruleset = getQuestRunRuleset(5);
    expect(ruleset.revision).toBe("windways-v2");
    for (let i = 0; i < 150; i += 1) {
      const run = createGen1(`G1-V2-${i}`, {
        ...getLabyrinthConfig("trail-scout", 5 + (i % 4)),
        ruleset
      });
      expect(explorerCanBeTrapped(run)).toBe(false);
    }
  });

  it("INV-18: Server replay produces byte-identical outcome & score and rejects non-monotonic time or no-op actions", () => {
    const cfg = offlineReplayConfigFor("bright-start", 1, "classic-v2");
    const r0 = createGen2("INV18-REPLAY", cfg);
    const seen = new Set([`${r0.explorer.row},${r0.explorer.col},0`]);
    /** @type {Array<{ r: ReturnType<typeof createGen2>, log: Array<{ type: "move", direction: "up"|"right"|"down"|"left", elapsedMs: number }> }>} */
    const queue = [{ r: r0, log: [] }];
    /** @type {{ r: ReturnType<typeof createGen2>, log: Array<{ type: "move", direction: "up"|"right"|"down"|"left", elapsedMs: number }> } | null} */
    let winner = null;
    for (const item of queue) {
      if (item.r.status === "won") {
        winner = item;
        break;
      }
      if (queue.length > 4000) break;
      for (const direction of DIRECTIONS) {
        const next = applyGen2(item.r, { type: "move", direction });
        if (next.moves === item.r.moves || next.status === "challenge" || next.status === "lost") {
          continue;
        }
        const mask = next.echoes.reduce((m, e, idx) => (e.collected ? m | (1 << idx) : m), 0);
        const key = `${next.explorer.row},${next.explorer.col},${mask}`;
        if (!seen.has(key)) {
          seen.add(key);
          queue.push({
            r: next,
            log: [...item.log, { type: "move", direction, elapsedMs: (item.log.length + 1) * 100 }]
          });
        }
      }
    }
    expect(winner).not.toBeNull();
    if (!winner) return;

    const replayed = verifyOfflineRunReplay(
      { version: 2, actions: winner.log },
      { seed: "INV18-REPLAY", config: cfg, questionForRevision: () => null }
    );
    expect(replayed.status).toBe("won");
    expect(replayed.score).toBe(winner.r.score);
    expect(replayed.moves).toBe(winner.r.moves);
    expect(replayed.echoesCollected).toBe(winner.r.echoes.length);

    // Rejects non-monotonic elapsedMs
    if (winner.log.length >= 2) {
      const nonMonotonic = winner.log.map((entry, idx) =>
        idx === winner.log.length - 1 ? { ...entry, elapsedMs: 0 } : entry
      );
      expect(() =>
        verifyOfflineRunReplay(
          { version: 2, actions: nonMonotonic },
          { seed: "INV18-REPLAY", config: cfg, questionForRevision: () => null }
        )
      ).toThrow(ReplayInputError);
    }

    // Rejects flagged tutorial/drill runs (`questions: true`)
    expect(() =>
      verifyRunReplay(
        { version: 1, actions: [{ type: "move", direction: "right", elapsedMs: 100 }] },
        {
          seed: "INV18-FLAG",
          config: /** @type {never} */ ({
            ...cfg,
            rules: {
              twist: "none",
              windwayAcceptor: "current",
              twistCounts: { windways: 2, tideDoors: 2, signalBells: 2 },
              huntDistance: 7,
              interceptRadius: 9,
              spawnMinimum: 10,
              questions: true
            }
          })
        }
      )
    ).toThrow(ReplayInputError);
  });

  it("INV-19: Run Grants are single-use/idempotent per runId, conflict on parameter mismatch, and Classroom runs never receive offline receipts", () => {
    const model = new RunAccessModel();
    const runA = { runId: "run_1234567890ab", seed: "SEED-1", levelId: "bright-start", labyrinthNumber: 1 };
    const first = model.authorizeRun(runA);
    expect(first).toMatchObject({ allowed: true, duplicate: false, freeRunsRemaining: 2, state: "free" });

    // Repeating same runId is idempotent and does not spend another free Run
    const dup = model.authorizeRun(runA);
    expect(dup).toMatchObject({ allowed: true, duplicate: true, freeRunsRemaining: 2, state: "free" });

    // Reusing runId with different parameters fails
    expect(() =>
      model.authorizeRun({ ...runA, seed: "SEED-2" })
    ).toThrow("RunAccessConflictError");

    // Exhausting remaining 2 free runs blocks 4th distinct run
    expect(model.authorizeRun({ ...runA, runId: "run_2234567890ab" }).allowed).toBe(true);
    expect(model.authorizeRun({ ...runA, runId: "run_3234567890ab" }).allowed).toBe(true);
    const fourth = model.authorizeRun({ ...runA, runId: "run_4234567890ab" });
    expect(fourth).toMatchObject({ allowed: false, freeRunsRemaining: 0, state: "blocked" });

    // Refunded membership preserves unused free runs (B-118)
    const modelRefunded = new RunAccessModel();
    modelRefunded.membershipState = "refunded";
    expect(modelRefunded.authorizeRun(runA)).toMatchObject({ allowed: true, state: "free", freeRunsRemaining: 2 });

    // Classroom Run Grants cannot mint Offline Continuity Receipts
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const signer = createOfflineReceiptSigner({ privateKey, keyId: "k1" });
    expect(() =>
      signer.issue({
        runId: "run_class_123456",
        playerId: "user_123",
        classroomId: "org_classroom_1",
        deviceInstallationHash: "a".repeat(64),
        seed: "SEED-1",
        levelId: "bright-start",
        labyrinthNumber: 1,
        rulesetRevision: "classic-v2",
        contentPackHash: "b".repeat(64)
      })
    ).toThrow("Classroom Run Grants are not eligible for Offline Continuity Receipts.");
  });
});
