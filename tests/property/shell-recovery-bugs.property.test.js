// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  forall,
  forallAsync,
  shrinkInt
} from "./_prng.js";
import {
  resolveStorage,
  storageFailureReason
} from "../../src/game/storage-safe.js";
import {
  GUEST_REPLAY_OWNER_ID,
  loadRunRecords,
  saveRunRecord
} from "../../src/game/storage.js";
import {
  ACTIVE_RUN_RECOVERY_MAX_ACTIONS,
  createActiveRunRecoveryController
} from "../../src/game/active-run-recovery.js";
import {
  loadActiveRunLocator,
  saveActiveRunLocator
} from "../../src/game/active-run-locator.js";
import {
  hasCompletedGuestDemo,
  markGuestDemoComplete,
  requiresDemoAccount
} from "../../src/game/demo-access.js";
import {
  createDailyContract,
  loadDailyRecord,
  resolveDailyRequest,
  saveDailyResult
} from "../../src/game/daily-labyrinth.js";
import {
  createQuestProgress,
  loadQuestProgress
} from "../../src/game/quest-progress.js";
import { projectQuestAtlas } from "../../src/game/quest-atlas.js";
import {
  applyThemeChoice,
  nextThemeChoice,
  onThemeChoiceChange,
  readThemeChoice,
  THEME_COLORS
} from "../../src/player/theme.js";
import { applyAction, createRun } from "../../src/game/engine-gen1/game-session.js";
import { getQuestRunRuleset } from "../../src/game/run-ruleset.js";
import { getLabyrinthConfig, getQuestLevel } from "../../src/questions/quest-levels.js";
import { persistOutcome } from "../../src/game/shell/terminal-outcome.js";
import { createJournalWorkshopShell } from "../../src/game/shell/journal-workshop-shell.js";
import { shellState } from "../../src/game/shell/state.js";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  delete document.documentElement.dataset.theme;
  shellState.run = /** @type {any} */ (null);
  shellState.runRecords = [];
  shellState.questProgress = /** @type {any} */ (null);
  shellState.pendingRunReplay = null;
  shellState.pendingRunActionLogV2 = null;
  shellState.offlineContinuityActive = false;
  shellState.offlineContinuityBridgePromise = null;
  shellState.latestRunAccess = null;
  shellState.activeRunLocator = null;
  shellState.modalLoadCount = 0;
});

/**
 * In-memory Storage double that optionally fails writes.
 * @param {{ failOnKey?: string, failError?: unknown }} [opts]
 */
function memoryStorage(opts = {}) {
  /** @type {Map<string, string>} */
  const map = new Map();
  let failOnKey = opts.failOnKey ?? "";
  return {
    map,
    setFailOnKey(/** @type {string} */ key) {
      failOnKey = key;
    },
    getItem(/** @type {string} */ k) {
      return map.get(k) ?? null;
    },
    setItem(/** @type {string} */ k, /** @type {string} */ v) {
      if (failOnKey && k === failOnKey) {
        throw opts.failError ?? Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
      }
      map.set(k, String(v));
    },
    removeItem(/** @type {string} */ k) {
      map.delete(k);
    }
  };
}

describe("Shell, Storage, Recovery, Theme & Atlas bug-fix properties", () => {
  it("3a5c391: resolveStorage and storageFailureReason handle throwing getters and quota errors safely", () => {
    forall(
      (rng) => ({
        errorKind: rng.pick([
          "QuotaExceededError",
          "NS_ERROR_DOM_QUOTA_REACHED",
          "code22",
          "code1014",
          "SecurityError",
          "string",
          "null"
        ])
      }),
      ({ errorKind }) => {
        const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
        Object.defineProperty(globalThis, "localStorage", {
          configurable: true,
          get() {
            throw new Error("Storage disabled");
          }
        });
        try {
          expect(resolveStorage(undefined)).toBeUndefined();
          expect(loadActiveRunLocator(undefined)).toBeNull();
          expect(hasCompletedGuestDemo(undefined)).toBe(false);
          expect(requiresDemoAccount(false, undefined)).toBe(false);
          expect(loadDailyRecord("2026-07-26", undefined)).toBeNull();
          expect(() => markGuestDemoComplete(undefined)).not.toThrow();
        } finally {
          if (descriptor) Object.defineProperty(globalThis, "localStorage", descriptor);
        }

        const err =
          errorKind === "QuotaExceededError"
            ? Object.assign(new Error("q"), { name: "QuotaExceededError" })
            : errorKind === "NS_ERROR_DOM_QUOTA_REACHED"
              ? Object.assign(new Error("q"), { name: "NS_ERROR_DOM_QUOTA_REACHED" })
              : errorKind === "code22"
                ? { code: 22 }
                : errorKind === "code1014"
                  ? { code: 1014 }
                  : errorKind === "SecurityError"
                    ? Object.assign(new Error("s"), { name: "SecurityError" })
                    : errorKind === "string"
                      ? "boom"
                      : null;

        const isQuota =
          errorKind === "QuotaExceededError" ||
          errorKind === "NS_ERROR_DOM_QUOTA_REACHED" ||
          errorKind === "code22" ||
          errorKind === "code1014";
        expect(storageFailureReason(err)).toBe(isQuota ? "quota" : "storage");
      },
      { seed: "3a5c391-storage-safe", runs: 28, label: "storage-safe" }
    );
  });

  it("3a5c391: saveRunRecord keeps new records above legacy un-stamped retention floor and isolates replays by owner", () => {
    forall(
      (rng) => {
        const legacyCount = rng.int(12, 18);
        const ownerA = `user_${rng.string(4, 6)}`;
        const ownerB = `user_${rng.string(4, 6)}`;
        const newOwner = rng.bool(0.5) ? ownerA : ownerB;
        return { legacyCount, ownerA, ownerB: ownerA === ownerB ? `${ownerB}_2` : ownerB, newOwner };
      },
      ({ legacyCount, ownerA, ownerB, newOwner }) => {
        const storage = memoryStorage();
        // Seed legacy un-stamped records (no savedOrder) across distinct questIds.
        const legacyRecords = Array.from({ length: legacyCount }, (_, i) => ({
          elapsedMs: 4000 + i,
          moves: 10,
          seed: `LEG-${i}`,
          outcome: "escaped",
          echoesCollected: 2,
          echoTotal: 2,
          questId: `quest_legacy_${String(i).padStart(4, "0")}`,
          questLevelId: "bright-start",
          labyrinthNumber: 1,
          atlasRegionId: "foundation",
          rulesetRevision: "classic-v1",
          replay: { version: 1, actions: ["up"] },
          replayOwnerId: i % 2 === 0 ? ownerA : ownerB
        }));
        storage.setItem("echo-maze:run-records:v1", JSON.stringify(legacyRecords));

        const saved = saveRunRecord(
          {
            elapsedMs: 9000,
            moves: 20,
            seed: "NEW-QUEST-RUN",
            outcome: "escaped",
            echoesCollected: 2,
            echoTotal: 2,
            questId: "quest_newest_9999",
            questLevelId: "bright-start",
            labyrinthNumber: 1,
            atlasRegionId: "foundation",
            rulesetRevision: "classic-v1",
            replay: { version: 1, actions: ["right"] }
          },
          storage,
          newOwner
        );
        expect(saved.saved).toBe(true);
        // Even with >10 legacy records without savedOrder, the new record gets savedOrder > floor and is retained.
        expect(saved.records.some((r) => r.seed === "NEW-QUEST-RUN")).toBe(true);
        // No savedOrder leaks to projected records, and foreign replays are stripped.
        const loadedAsA = loadRunRecords(storage, ownerA);
        const loadedAsGuest = loadRunRecords(storage, null);
        for (const rec of loadedAsA) {
          expect("savedOrder" in rec).toBe(false);
          if (rec.replay) {
            expect(rec.replayOwnerId ?? GUEST_REPLAY_OWNER_ID).toBe(ownerA);
          }
        }
        for (const rec of loadedAsGuest) {
          expect(rec.replay).toBeUndefined();
        }
      },
      { seed: "3a5c391-records-recency", runs: 30, label: "records-recency-and-isolation" }
    );
  });

  it("3a5c391: ActiveRunRecovery keeps in-memory play alive on storage failure and resolves terminal cleanly", () => {
    forall(
      (rng) => ({
        failAfterSteps: rng.int(0, 4),
        steps: Array.from({ length: rng.int(2, 7) }, () =>
          rng.pick(["up", "right", "down", "left"])
        )
      }),
      ({ failAfterSteps, steps }) => {
        let writes = 0;
        const backing = memoryStorage();
        const storage = {
          getItem: (/** @type {string} */ k) => backing.getItem(k),
          removeItem: (/** @type {string} */ k) => backing.removeItem(k),
          setItem: (/** @type {string} */ k, /** @type {string} */ v) => {
            writes += 1;
            if (writes > failAfterSteps) {
              throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
            }
            backing.setItem(k, v);
          }
        };

        const controller = createActiveRunRecoveryController({ storage });
        const config = getLabyrinthConfig("bright-start", 1);
        const ruleset = getQuestRunRuleset(1);
        const locator = {
          version: /** @type {const} */ (3),
          runId: "run_prop_recovery_1",
          pending: false,
          seed: "REC-PROP",
          levelId: /** @type {const} */ ("bright-start"),
          labyrinthNumber: 1,
          atlasRegionId: ruleset.atlasRegionId,
          rulesetRevision: ruleset.revision
        };
        let run = createRun("REC-PROP", { ...config, ruleset });
        const startRes = controller.begin(locator);
        expect(startRes.status).toBe("active");

        let sawQuota = false;
        for (const dir of steps) {
          const prev = run;
          run = applyAction(run, { type: "move", direction: /** @type {any} */ (dir) });
          const rec = controller.record(prev, { type: "move", direction: /** @type {any} */ (dir) }, run);
          if (rec.status === "unavailable") {
            expect(rec.reason).toBe("quota");
            sawQuota = true;
          } else if (sawQuota) {
            expect(rec.status).toBe("inactive");
          }
        }
        expect(ACTIVE_RUN_RECOVERY_MAX_ACTIONS).toBe(2048);

        // Terminal Run still returns status "terminal" even when storageDisabled was triggered.
        const terminalRun = { ...run, status: /** @type {const} */ ("won") };
        const term = controller.record(run, { type: "move", direction: "up" }, terminalRun);
        expect(term.status).toBe("terminal");
      },
      { seed: "3a5c391-recovery-bounds", runs: 30, label: "active-run-recovery-storage-failure" }
    );
  });

  it("57f31ed & 397367e & e8d16b7: persistOutcome retries failed saves without duplicating Run Records or double-advancing Quest, and records finishedLabyrinthNumber", async () => {
    await forallAsync(
      (rng) => ({
        labNumber: rng.int(1, 19),
        failRecordFirst: rng.bool(0.5),
        failQuestFirst: rng.bool(0.5),
        extraRetries: rng.int(1, 2)
      }),
      async ({ labNumber, failRecordFirst, failQuestFirst, extraRetries }) => {
        localStorage.clear();
        const config = getLabyrinthConfig("trail-scout", labNumber);
        const ruleset = getQuestRunRuleset(labNumber);
        const baseRun = createRun(`OUT-${labNumber}`, { ...config, ruleset });
        const finishedRun = {
          ...baseRun,
          status: /** @type {const} */ ("won"),
          moves: 14,
          elapsedMs: 4200,
          score: 250,
          wardensDefeated: 1,
          echoes: baseRun.echoes.map((e) => ({ ...e, collected: true }))
        };
        const initialProgress = createQuestProgress(
          "trail-scout",
          labNumber,
          `quest_out_${String(labNumber).padStart(4, "0")}`
        );

        let failRecord = failRecordFirst;
        let failQuest = failQuestFirst;
        const origSetItem = Storage.prototype.setItem;
        const setItemSpy = vi
          .spyOn(Storage.prototype, "setItem")
          .mockImplementation(
            /** @this {Storage} @param {string} key @param {string} value */
            function (key, value) {
              if (failRecord && key === "echo-maze:run-records:v1") {
                throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
              }
              if (failQuest && key === "echo-maze:quest-progress:v1") {
                throw Object.assign(new Error("QuotaExceededError"), { name: "QuotaExceededError" });
              }
              return origSetItem.call(this, key, value);
            }
          );

        try {
          shellState.run = finishedRun;
          shellState.runRecords = [];
          shellState.questProgress = initialProgress;
          shellState.pendingRunReplay = null;
          shellState.pendingRunActionLogV2 = null;
          shellState.offlineContinuityActive = false;
          shellState.offlineContinuityBridgePromise = null;
          shellState.latestRunAccess = null;
          shellState.activeRunLocator = null;

          const shellDeps = {
            shellState,
            applyPendingDeferredCloudQuest: () => false,
            bestEscape: (/** @type {any[]} */ recs) => recs[0] ?? null,
            clearActiveRunLocator: () => {},
            clearPendingGuestDemo: () => {},
            ensureDailyShell: async () => null,
            formatStorageSaveWarning: (/** @type {string} */ subj) => `${subj} failed`,
            loadClassExpeditionPlay: () => null,
            loadQuestContinuityController: async () => null,
            markFirstLightSeen: () => {},
            markGuestDemoComplete: () => {},
            markGuestDemoPendingAuthentication: () => {},
            playerController: {
              hasAuthenticatedUser: () => false,
              isAuthenticated: async () => false,
              submitEscapedRun: async () => ({ submitted: false })
            },
            activeRegionTheme: () => null,
            runLoopDeps: { saveQuestSyncOutcome: async () => {} },
            saveNextBoundaryLocator: () => {}
          };

          const finishedCtx = {
            activeFirstLight: false,
            activeDaily: null,
            currentLabyrinthNumber: labNumber,
            currentLevel: getQuestLevel("trail-scout"),
            questProgress: initialProgress,
            activeRunLocator: null,
            replayOwnerId: null
          };

          await persistOutcome(finishedRun, finishedCtx, shellDeps);
          failRecord = false;
          failQuest = false;
          for (let r = 0; r < extraRetries; r += 1) {
            await persistOutcome(
              finishedRun,
              { ...finishedCtx, questProgress: shellState.questProgress },
              shellDeps
            );
          }

          const storedRecords = loadRunRecords(localStorage, null);
          expect(storedRecords).toHaveLength(1);
          expect(storedRecords[0].labyrinthNumber).toBe(labNumber);
          const reloadedProgress = loadQuestProgress(localStorage);
          expect(reloadedProgress?.completedLabyrinths).toBe(
            initialProgress.completedLabyrinths + 1
          );
          expect(reloadedProgress?.labyrinthNumber).toBe(labNumber + 1);
          expect(shellState.questProgress.completedLabyrinths).toBe(
            initialProgress.completedLabyrinths + 1
          );
          expect(shellState.questProgress.labyrinthNumber).toBe(labNumber + 1);
        } finally {
          setItemSpy.mockRestore();
        }
      },
      { seed: "57f31ed-persist-outcome", runs: 10, label: "persist-outcome-idempotency" }
    );
  });

  it("3607239: projectQuestAtlas fossilCount equals the sum of region node fossilCounts", () => {
    forall(
      (rng) => {
        const levelId = rng.pick(["bright-start", "trail-scout", "maze-master"]);
        const lab = rng.int(1, 20);
        const progress = createQuestProgress(levelId, lab, `quest_atlas_${lab}`);
        const fossilCount = rng.int(0, 12);
        const fossils = Array.from({ length: fossilCount }, (_, i) => ({
          id: `fos_${i}`,
          questId: progress.questId,
          levelId,
          labyrinthNumber: rng.int(1, 20),
          atlasRegionId: "foundation",
          seed: `F-${i}`,
          outcome: "escaped",
          moves: 10,
          elapsedMs: 1000,
          echoesCollected: 2,
          recordedAt: "2026-10-01T00:00:00.000Z"
        }));
        return { progress, fossils };
      },
      ({ progress, fossils }) => {
        const atlas = projectQuestAtlas(progress, {
          fossilCollection: { version: 1, fossils },
          fossilStatus: "ready"
        });
        const nodeSum = atlas.regions.reduce(
          (sum, region) =>
            sum + region.nodes.reduce((ns, node) => ns + node.fossilCount, 0),
          0
        );
        expect(atlas.fossilCount).toBe(nodeSum);
      },
      { seed: "3607239-atlas-fossils", runs: 40, label: "atlas-fossil-count" }
    );
  });

  it("c31e1f5 & e687d39: applyThemeChoice updates both theme-color metas and onThemeChoiceChange protects unsaved in-memory choice", () => {
    forall(
      (rng) => ({
        choices: Array.from({ length: rng.int(2, 6) }, () =>
          rng.pick(["system", "light", "dark"])
        ),
        storageFails: rng.bool(0.5)
      }),
      ({ choices, storageFails }) => {
        document.head.innerHTML = `
          <meta name="theme-color" content="${THEME_COLORS.light}" media="(prefers-color-scheme: light)" />
          <meta name="theme-color" content="${THEME_COLORS.dark}" media="(prefers-color-scheme: dark)" />`;
        const metas = [...document.querySelectorAll('meta[name="theme-color"]')];
        const storage = memoryStorage();
        const throwingStorage = {
          getItem: () => {
            throw new Error("blocked");
          },
          setItem: () => {
            throw new Error("blocked");
          },
          removeItem: () => {
            throw new Error("blocked");
          }
        };

        for (const choice of choices) {
          applyThemeChoice(/** @type {any} */ (choice), {
            storage: storageFails ? throwingStorage : storage
          });
          if (choice === "system") {
            expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
            expect(metas[0].getAttribute("content")).toBe(THEME_COLORS.light);
            expect(metas[1].getAttribute("content")).toBe(THEME_COLORS.dark);
          } else {
            expect(document.documentElement.getAttribute("data-theme")).toBe(choice);
            const expected = THEME_COLORS[/** @type {"light" | "dark"} */ (choice)];
            expect(metas[0].getAttribute("content")).toBe(expected);
            expect(metas[1].getAttribute("content")).toBe(expected);
          }
        }

        // Listener does not overwrite unsavedChoice when storage write failed.
        const seen = /** @type {string[]} */ ([]);
        const target = new EventTarget();
        storage.setItem("echo-maze:theme", "light");
        onThemeChoiceChange((c) => seen.push(c), {
          target: /** @type {any} */ (target),
          storage
        });
        target.dispatchEvent(Object.assign(new Event("pageshow"), { persisted: true }));
        if (storageFails) {
          expect(seen).toHaveLength(0);
        } else {
          expect(seen).toEqual(["light"]);
        }

        // Cycle order: light -> dark -> system -> light.
        expect(nextThemeChoice("light")).toBe("dark");
        expect(nextThemeChoice("dark")).toBe("system");
        expect(nextThemeChoice("system")).toBe("light");
        // Throwing storage fallback on readThemeChoice returns "system".
        expect(readThemeChoice(throwingStorage)).toBe("system");
      },
      { seed: "c31e1f5-theme-sync", runs: 30, label: "theme-meta-and-sync" }
    );
  });

  it("3a5c391 & 9142706: locator, daily, and modalLoadCount invariants hold across random valid/invalid inputs", async () => {
    await forallAsync(
      {
        generate: (rng) => ({
          labyrinthNumber: rng.int(1, 20),
          seed: `LOC-${rng.string(3, 8, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`,
          deltas: [-1, ...Array.from({ length: rng.int(1, 10) }, () => (rng.bool(0.5) ? 1 : -1))],
          badDate: rng.pick(["2026-7-1", "2026-07-26T00:00", "not-a-date", "2026-07-26"])
        }),
        shrink: (v) =>
          shrinkInt(v.labyrinthNumber, 1).map((n) => ({ ...v, labyrinthNumber: n }))
      },
      async ({ labyrinthNumber, seed, deltas, badDate }) => {
        const storage = memoryStorage();
        const ruleset = getQuestRunRuleset(labyrinthNumber);
        const locator = {
          version: /** @type {const} */ (3),
          runId: `run_prop_${seed}`,
          pending: false,
          seed,
          levelId: /** @type {const} */ ("bright-start"),
          labyrinthNumber,
          atlasRegionId: ruleset.atlasRegionId,
          rulesetRevision: ruleset.revision
        };
        saveActiveRunLocator(locator, storage);
        expect(loadActiveRunLocator(storage)).toEqual(locator);

        // Drive the shell's production modalLoadCount acquire/release handler (including release at zero).
        shellState.modalLoadCount = 0;
        let expectedCount = 0;
        let observedPauseLocked = false;
        const trigger = document.createElement("button");
        const shell = createJournalWorkshopShell({
          elements: /** @type {any} */ ({}),
          shellState,
          readRequired: /** @type {any} */ (
            /** @param {string} key */ (key) =>
              key === "run"
                ? { status: "active" }
                : key === "questProgress"
                  ? createQuestProgress("bright-start", 1)
                  : []
          ),
          playerController: /** @type {any} */ ({}),
          recordLearningOutcome: () => {},
          togglePause: () => {},
          announce: () => {},
          openDialog: () => {},
          updateInterface: () => {
            observedPauseLocked = shellState.modalLoadCount > 0;
          },
          lazyShellView: /** @type {any} */ (() => async () => ({
            showQuestAtlas: async (/** @type {{ onLoadPending?: (pending: boolean) => void }} */ openerDeps) => {
              for (const delta of deltas) {
                openerDeps.onLoadPending?.(delta > 0);
                expectedCount = Math.max(0, expectedCount + delta);
                expect(shellState.modalLoadCount).toBe(expectedCount);
                expect(shellState.modalLoadCount).toBeGreaterThanOrEqual(0);
                expect(observedPauseLocked).toBe(expectedCount > 0);
              }
            }
          })),
          loadLanternJournalUi: /** @type {any} */ (async () => ({})),
          reportLanternJournalUnavailable: () => {}
        });
        await shell.showQuestAtlas(trigger);

        // 9142706 daily query parser + 3a5c391 daily saveDailyResult on null storage.
        const parsedDaily = resolveDailyRequest(
          badDate,
          new Date("2026-07-26T00:00:00.000Z")
        );
        expect(parsedDaily.requestedDate).toBe(
          badDate === "2026-07-26" ? "2026-07-26" : null
        );
        expect(parsedDaily.status).toBe(
          badDate === "2026-07-26" ? "current" : "expired"
        );
        const saved = saveDailyResult(
          createDailyContract("2026-07-26", 1),
          { outcome: "escaped", moves: 10, elapsedMs: 1000 },
          /** @type {any} */ (null)
        );
        expect(saved.persisted).toBe(false);
      },
      { seed: "9142706-shell-bounds", runs: 35, label: "locator-daily-and-modal-count" }
    );
  });
});
