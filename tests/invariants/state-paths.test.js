import { explore } from "./path-helpers.js";
import {
  clearPendingGuestDemo, markGuestDemoComplete, markGuestDemoPendingAuthentication, requiresDemoAccount
} from "../../src/game/demo-access.js";
import {
  addEchoFossil, createEchoFossil, createFossilCollection, mergeEchoFossilCollections, normalizeFossilCollection
} from "../../src/game/quest-fossils.js";
import { createRunActionLog, tryAppendRunAction } from "../../src/game/run-action-log.js";
import { createRunActionLogV2, tryAppendRunActionV2 } from "../../src/game/run-action-log-v2.js";
import { isAdmittedRunResume } from "../../src/game/run-access.js";
import { applyAction, loadEngineForRevision } from "../../src/game/engine-handle.js";
import { createFirstLightRun, getFirstLightQuestion } from "../../src/game/first-light.js";
import { reconcileOfflineRun } from "../../src/game/offline-continuity.js";
import { transitionLifetimeState } from "../../server/lifetime-state.js";
import { expect, it } from "vitest";
import {
  createQuestProgress, advanceQuest, normalizeQuestProgress, rememberMap, rememberQuestion
} from "../../src/game/quest-progress.js";
import { validateCloudQuestWrite } from "../../server/quest-progress-validation.js";
import { getPublishedLearningDeckOptions } from "../../src/questions/learning-deck-catalog.js";
import { reconcileQuestProgress, selectDeferredQuestProgress, mergeSameQuestProgress } from "../../src/game/quest-continuity.js";

const initial = createQuestProgress("trail-scout", 1, "quest_state_paths");

it("exhausts Quest advance, restart, restore, merge and history permutations", () => {
  const count = explore(initial, {
    advance: advanceQuest,
    restart: () => initial,
    restore: state => validateCloudQuestWrite({ progress: state, expectedRevision: 0 }).progress,
    merge: state => mergeSameQuestProgress(state, initial),
    map: state => {
      if (!state.usedMapFingerprints.length) return rememberMap(state, "map");
      expect(() => rememberMap(state, " map ")).toThrow(/repeat/);
      return state;
    },
    question: state => {
      if (!state.usedQuestionIds.length) return rememberQuestion(state, "question");
      expect(() => rememberQuestion(state, " question ")).toThrow(/repeat/);
      return state;
    }
  }, state => {
    expect(normalizeQuestProgress(state)).toEqual(state);
    expect(state.completedLabyrinths).toBe(state.complete ? 20 : state.labyrinthNumber - 1);
  });
  expect(count).toBe(21 * 2 * 2);
});

it("admits exactly the Quest completion states in migration 0004", () => {
  for (let labyrinthNumber = 1; labyrinthNumber <= 20; labyrinthNumber++) {
    for (let completedLabyrinths = 0; completedLabyrinths <= 20; completedLabyrinths++) {
      for (const complete of [true, false]) {
        const progress = { ...initial, labyrinthNumber, completedLabyrinths, complete };
        const valid = complete ? labyrinthNumber === 20 && completedLabyrinths === 20
          : completedLabyrinths === labyrinthNumber - 1;
        expect(Boolean(normalizeQuestProgress(progress)), JSON.stringify(progress)).toBe(valid);
      }
    }
  }
});

it("keeps the Question ordinal within the cloud column constraint", () => {
  const progress = rememberQuestion(initial, "last", 99999);
  expect(normalizeQuestProgress(progress)).toEqual(progress);
  expect(() => validateCloudQuestWrite({
    expectedRevision: 0, progress: { ...progress, nextQuestionOrdinal: 100001 }
  })).toThrow();
  expect(() => rememberQuestion(progress, "overflow")).toThrow();
});

it("never appends history that the next restore rejects", () => {
  expect(() => rememberMap(initial, "m".repeat(1001))).toThrow();
  expect(() => rememberQuestion(initial, "q".repeat(121))).toThrow();
});

it("closes the Lifetime graph under out-of-order events and retries", () => {
  const initialState = { state: "none", eventCreated: 0 };
  /** @type {Record<string, (s: typeof initialState) => typeof initialState>} */
  const events = {};
  for (const eventCreated of [1, 2, 3]) {
    for (const requestedState of /** @type {const} */ (["active", "refunded", "disputed"])) {
      for (const source of /** @type {const} */ (["provider", "checkout"])) {
        if (source === "checkout" && requestedState !== "active") continue;
        events[[eventCreated, requestedState, source].join("/")] = s => {
          const result = transitionLifetimeState({
            currentState: s.state, currentEventCreated: s.eventCreated, eventCreated, requestedState, source
          });
          if (s.state === "refunded") expect(result.state).toBe("refunded");
          if (result.outcome !== "processed") expect(result).toMatchObject(s);
          expect(result.eventCreated).toBeGreaterThanOrEqual(s.eventCreated);
          return { state: result.state, eventCreated: result.eventCreated };
        };
      }
    }
  }
  expect(explore(initialState, events, s => expect(s.state).toBeTruthy())).toBe(10);
});

it("keeps the offline log only while a retry is possible", () => {
  for (const status of /** @type {const} */ (["accepted", "expired", "invalid", "rejected", null])) {
    for (const duplicate of [true, false]) {
      for (const transportFailed of [true, false]) {
        const result = reconcileOfflineRun({ outcome: status && { status, duplicate }, transportFailed });
        const pending = transportFailed || !status;
        expect(result.retry).toBe(pending);
        expect(result.discardDetailedLog).toBe(!pending);
        expect(result.cloudWritten).toBe(!pending && !duplicate && status === "accepted");
        expect(result.verification).toBe(pending ? "pending" : status === "accepted" ? "verified" : "unverified");
      }
    }
  }
});

it.each([false, true])("explores First Light action orders with Offer %s", async offer => {
  await loadEngineForRevision(offer ? "classic-v2" : "classic-v1");
  const start = createFirstLightRun({ offer });
  const question = getFirstLightQuestion({ wardenId: 0, attempt: 0 });
  /** @type {Parameters<typeof applyAction>[1][]} */
  const actions = [
    { type: "move", direction: "up" }, { type: "move", direction: "down" },
    { type: "move", direction: "left" }, { type: "move", direction: "right" },
    { type: "pause" }, { type: "pulse" }, { type: "ring-bell" },
    { type: "tick", deltaMs: 1 }, { type: "tick", deltaMs: -1 },
    { type: "provide-question", question }, { type: "reveal-hint" },
    { type: "answer-question", answerId: question.answerId },
    { type: "answer-question", answerId: "wrong" }, { type: "skip-question" }
  ];
  // Terminal witnesses extend beyond the breadth limit. Exercise every action after each.
  const win = offer ? "duddddrruuuurrdddd" : "dddddqadrrrrrr";
  const loss = (offer ? "dddrru" : "ddddd") + "qxqxqx";
  const directions = /** @type {const} */ ({ d: "down", u: "up", r: "right" });
  for (const [status, route] of Object.entries({ won: win, lost: loss })) {
    let run = start;
    for (const event of route) {
      if (event === "q") {
        run = applyAction(run, { type: "provide-question", question: getFirstLightQuestion(run.challenge) });
      } else if (event === "a" || event === "x") {
        const answerId = event === "a" ? run.challenge?.question?.answerId : "wrong";
        if (!answerId) throw new Error(route);
        run = applyAction(run, { type: "answer-question", answerId });
      } else {
        const direction = directions[/** @type {keyof typeof directions} */ (event)];
        run = applyAction(run, { type: "move", direction });
      }
    }
    expect(run.status, route).toBe(status);
    for (const action of actions) expect(applyAction(run, action)).toBe(run);
    const restarted = applyAction(run, { type: "restart" });
    expect(restarted.status).toBe("active");
    expect(restarted.explorer).toEqual(start.explorer);
    expect(restarted.challenge).toBeNull();
  }
  const queue = [{ run: start, trace: /** @type {string[]} */ ([]) }];
  const seen = new Set([JSON.stringify(start)]);
  const statuses = new Set();
  for (const { run, trace } of queue) {
    const before = JSON.stringify(run);
    const restarted = applyAction(run, { type: "restart" });
    if (JSON.stringify(run) !== before || restarted.status !== "active" || restarted.elapsedMs !== 0 || restarted.challenge ||
        JSON.stringify(restarted.explorer) !== JSON.stringify(start.explorer)) {
      throw new Error([...trace, "restart"].join(" > "));
    }
    statuses.add(run.status);
    if (trace.length === 8) continue;
    for (const action of actions) {
      const path = [...trace, JSON.stringify(action)];
      const next = applyAction(run, action);
      if (JSON.stringify(run) !== before || next.elapsedMs < run.elapsedMs || next.explorer.vitality < 0 ||
          (next.status === "challenge") !== Boolean(next.challenge) ||
          ((run.status === "won" || run.status === "lost") && next !== run) ||
          (run.status === "paused" && action.type !== "pause" && next.status !== "paused")) {
        throw new Error(path.join(" > "));
      }
      const key = JSON.stringify(next);
      if (!seen.has(key)) {
        seen.add(key);
        queue.push({ run: next, trace: path });
      }
    }
  }
  expect(statuses).toContain("paused");
  expect(statuses).toContain("challenge");
});

it("requires a Run ID for an admitted resume", () => {
  for (const version of [1, 2, 3, 4]) {
    for (const pending of [true, false, undefined]) {
      for (const runId of [undefined, "", "short", "access_existing"]) {
        const locator = { version, pending, runId };
        expect(isAdmittedRunResume(locator, { runId })).toBe(
          (version === 2 || version === 3) && pending === false && runId === "access_existing"
        );
      }
    }
  }
});

it("merges divergent Quest histories in either order without loss", () => {
  const left = rememberQuestion(rememberMap(initial, "a"), "z", 3);
  let right = rememberQuestion(rememberMap(initial, "b"), "y");
  for (let completed = 0; completed <= 20; completed++) {
    const merged = mergeSameQuestProgress(left, right);
    expect(merged).toEqual({
      ...right, usedQuestionIds: ["y", "z"], usedMapFingerprints: ["a", "b"], nextQuestionOrdinal: 4
    });
    expect(mergeSameQuestProgress(right, left)).toEqual(merged);
    expect(mergeSameQuestProgress(merged, merged)).toEqual(merged);
    right = advanceQuest(right);
  }
});

it("closes the guest demo graph through authentication, cancellation and reload", () => {
  /** @param {string | null} value */
  function storage(value) {
    return {
      getItem: () => value,
      /** @param {string} key @param {string} data */
      setItem(key, data) { value = data; },
      removeItem() { value = null; }
    };
  }
  /** @param {typeof markGuestDemoComplete} change */
  function apply(change) {
    /** @param {string | null} value */
    return value => {
      const store = storage(value);
      change(store);
      return store.getItem();
    };
  }
  const count = explore(/** @type {string | null} */ (null), {
    complete: apply(markGuestDemoComplete),
    pending: value => {
      const next = apply(markGuestDemoPendingAuthentication)(value);
      if (value && !JSON.parse(value).pendingAuthentication) expect(next).toBe(value);
      return next;
    },
    cancel: apply(clearPendingGuestDemo)
  }, value => {
    expect(requiresDemoAccount(true, storage(value))).toBe(false);
    expect(requiresDemoAccount(false, storage(value))).toBe(value !== null);
    const canceled = apply(clearPendingGuestDemo)(value);
    expect(canceled).toBe(value && JSON.parse(value).pendingAuthentication ? null : value);
  });
  expect(count).toBe(3);
});

it("closes Fossil Collection under duplicate awards and cloud merges", () => {
  const empty = createFossilCollection(initial.questId);
  const [first, second, third] = [1, 2, 3].map(n => createEchoFossil({
    questId: initial.questId, labyrinthNumber: n, atlasRegionId: "foundation",
    outcome: n === 2 ? "defeated" : "escaped",
    fossilId: "fossil_00000000-0000-4000-8000-00000000000" + n
  }));
  const cloud = addEchoFossil(empty, third);
  const count = explore(empty, {
    escape: state => addEchoFossil(state, first),
    defeat: state => addEchoFossil(state, second),
    sync: state => mergeEchoFossilCollections(state, cloud)
  }, state => {
    expect(normalizeFossilCollection(state)).toEqual(state);
    expect(mergeEchoFossilCollections(state, state)).toEqual(state);
    expect(new Set(state.fossils.map(f => f.fossilId)).size).toBe(state.fossils.length);
  });
  expect(count).toBe(8);
});

it("preserves a full replay log on refusal and signals overflow on the next move", async () => {
  await loadEngineForRevision("classic-v1");
  const run = createFirstLightRun();
  const move = /** @type {const} */ ({ type: "move", direction: "down" });
  const tick = /** @type {const} */ ({ type: "tick", deltaMs: 10 });
  const moved = applyAction(run, move);
  const timed = applyAction(run, tick);
  const entry = /** @type {const} */ ({ ...move, elapsedMs: 0 });
  const daily = createRunActionLog();
  const offline = createRunActionLogV2();
  daily.actions = Array(1023).fill(entry);
  offline.actions = Array(4095).fill(entry);
  const fullDaily = tryAppendRunAction(daily, run, move, moved);
  const fullOffline = tryAppendRunActionV2(offline, run, move, moved);
  if (!fullDaily || !fullOffline) throw new Error("Premature overflow");
  expect(tryAppendRunAction(fullDaily, run, tick, timed)).toBe(fullDaily);
  expect(tryAppendRunActionV2(fullOffline, run, tick, timed)).toBe(fullOffline);
  expect(tryAppendRunAction(fullDaily, run, move, moved)).toBeNull();
  expect(tryAppendRunActionV2(fullOffline, run, move, moved)).toBeNull();
});

it("checks all six Quest reconciliation decisions and deferred identity changes", () => {
  const deck = getPublishedLearningDeckOptions().find(option => option.deckId === "number-trail");
  if (!deck) throw new Error("Missing Number Trail");
  const variants = [
    null, initial, advanceQuest(initial),
    createQuestProgress("trail-scout", 2, "quest_another_123"),
    createQuestProgress("bright-start", 2, initial.questId),
    createQuestProgress("trail-scout", 2, initial.questId, deck)
  ];
  const decisions = new Set();
  for (const local of variants) for (const remote of variants) {
    const result = reconcileQuestProgress(local, remote && { progress: remote, revision: 7, updatedAt: "2026-08-01" });
    decisions.add(result.kind);
    if (!local || !remote) {
      expect(result.kind).toBe(local ? "upload-local" : remote ? "restore-cloud" : "empty");
      continue;
    }
    const same = local.questId === remote.questId && local.levelId === remote.levelId &&
      local.learningDeckId === remote.learningDeckId;
    if (!same) {
      expect(result.kind).toBe("conflict");
      expect(selectDeferredQuestProgress(local, remote)).toEqual(local.questId === remote.questId ? local : remote);
    } else {
      const ahead = local.completedLabyrinths > remote.completedLabyrinths;
      expect(result.kind).toBe(ahead ? "merge-and-upload" : "cloud-current");
      expect(selectDeferredQuestProgress(local, remote)).toEqual(ahead ? local : remote);
    }
  }
  expect(decisions.size).toBe(6);
});

it("bounds Fossil Collection unions and repeated awards at the 40th slot", () => {
  const empty = createFossilCollection(initial.questId);
  const awards = Array.from({ length: 42 }, (_, index) => createEchoFossil({
    questId: initial.questId, labyrinthNumber: 1, atlasRegionId: "foundation", outcome: "escaped",
    fossilId: "fossil_00000000-0000-4000-8000-" + String(index + 1).padStart(12, "0")
  }));
  for (const length of [39, 40, 41, 42]) {
    const batch = awards.slice(0, length);
    const left = batch.slice(0, 20).reduce(addEchoFossil, empty);
    const right = batch.slice(20).reduce(addEchoFossil, empty);
    const merged = mergeEchoFossilCollections(left, right);
    expect(merged.fossils).toEqual(batch.slice(0, 40));
    expect(mergeEchoFossilCollections(right, left)).toEqual(merged);
    expect(batch.reduce(addEchoFossil, empty)).toEqual(merged);
    expect(addEchoFossil(merged, awards[0])).toEqual(merged);
  }
});
