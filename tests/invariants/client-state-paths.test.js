// @vitest-environment happy-dom
import { markFirstLightSeen, shouldOfferFirstLight } from "../../src/game/first-light.js";
import { mountChallengeDom, narration } from "../helpers/question-narration-fixture.js";
import { EchoAudio } from "../../src/game/audio.js";
import { createAccessSettingsContinuity } from "../../src/player/access-settings-continuity.js";
import { it, expect, vi, afterEach } from "vitest";
import { barrier, memoryStorage } from "./path-helpers.js";
import { createDailyContract, isDailyCurrent, resolveDailyRequest, saveDailyResult, loadDailyRecord } from "../../src/game/daily-labyrinth.js";
import { refreshVerifiedDailyBoard } from "../../src/game/shell/verified-daily-board.js";
import { createRunFinishShell } from "../../src/game/shell/run-finish-shell.js";
import { createRecordsShell } from "../../src/game/shell/records-shell.js";
import { createEngineHandle, loadEngineForRevision } from "../../src/game/engine-handle.js";
import * as classic from "../../src/game/engine-gen1/game-session.js";
import * as successor from "../../src/game/engine-gen2/entry.js";
import { createActiveRunRecoveryController, ACTIVE_RUN_RECOVERY_KEY } from "../../src/game/active-run-recovery.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";
import { applyAccessSettings, saveAccessSettings, loadAccessSettings, DEFAULT_ACCESS_SETTINGS } from "../../src/player/access-settings.js";
import { motionReduced } from "../../src/game/reduced-motion.js";
import { THEME_CHOICES, nextThemeChoice } from "../../src/player/theme.js";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  applyAccessSettings(DEFAULT_ACCESS_SETTINGS);
});

const day = "2028-02-29";
it.each(/** @type {const} */ ([1, 2]))("keeps Daily v%i bests across midnight, ties and defeats", version => {
  const daily = createDailyContract(day, version);
  for (const offset of [-1, 0, 1]) {
    const now = new Date(Date.parse("2028-03-01T00:00:00Z") + offset);
    expect(isDailyCurrent(daily, now), `offset ${offset} ms`).toBe(offset < 0);
    expect(resolveDailyRequest(day, now).status, `offset ${offset} ms`).toBe(offset < 0 ? "current" : "expired");
  }
  const results = /** @type {const} */ ([
    { outcome: "escaped", elapsedMs: 12, moves: 8 },
    { outcome: "escaped", elapsedMs: 12, moves: 7 },
    { outcome: "escaped", elapsedMs: 10, moves: 10 },
    { outcome: "defeated", elapsedMs: 1, moves: 1 }
  ]);
  for (const a of results) for (const b of results) for (const c of results) {
    const storage = memoryStorage();
    const path = [a, b, c];
    for (const [index, result] of path.entries()) {
      expect(saveDailyResult(daily, result, storage).persisted, JSON.stringify({ path, index })).toBe(true);
    }
    const best = path.filter(r => r.outcome === "escaped")
      .sort((x, y) => x.elapsedMs - y.elapsedMs || x.moves - y.moves)[0];
    expect(loadDailyRecord(day, storage), JSON.stringify(path)).toMatchObject({
      completed: Boolean(best), bestElapsedMs: best?.elapsedMs ?? null, bestMoves: best?.moves ?? null
    });
  }
});

it.each(["success", "failure", "midnight"])("isolates overlapping board responses after %s", async latest => {
  for (const staleFails of [true, false]) for (const staleFirst of [true, false]) {
    const board = {
      list: document.createElement("ol"), retry: document.createElement("button"),
      date: document.createElement("span"), status: document.createElement("p")
    };
    board.date.textContent = day;
    board.retry.hidden = true;
    const requests = [staleFails, latest === "failure"].map((fails, i) => {
      const { pending, release } = barrier();
      const done = refreshVerifiedDailyBoard(board, {
        async load() {
          await pending;
          if (fails) throw new Error("offline");
          return { date: day, entries: [{ username: i ? "new" : "old" }] };
        },
        errorStatus: () => 0
      }, day);
      return async () => { release(); await done; };
    });
    if (latest === "midnight") board.date.textContent = "2028-03-01";
    for (const index of staleFirst ? [0, 1] : [1, 0]) await requests[index]();
    expect(board.list.textContent).not.toContain("old");
    expect(board.status.dataset.state).toBe(latest === "midnight" ? undefined : latest === "failure" ? "error" : "success");
    expect(board.retry.hidden).toBe(latest !== "failure");
    if (latest === "success") expect(board.list.textContent).toContain("new");
  }
});

it.each(["same", "replaced", "resumed"])("guards deferred Daily result cards when the Run is %s", async change => {
  for (const available of [true, false]) {
    const original = {};
    let current = original;
    let finished = true;
    const finishDailyRun = vi.fn();
    const showEvent = vi.fn();
    const shell = createRunFinishShell(/** @type {Parameters<typeof createRunFinishShell>[0]} */ (/** @type {unknown} */ ({
      elements: { resultPlaySeed: document.createElement("button"), resultDialog: document.createElement("dialog"), resultAtlas: document.createElement("button"),
        freshRun: document.createElement("button") },
      getRun: () => current, isRunFinished: () => finished, showEvent,
      ensureDailyShell: async () => available ? { finishDailyRun } : null
    })));
    const pending = shell.finishRun({ kind: "daily", run: original, activeDaily: {}, won: true, dailyOutcome: {} });
    if (change === "replaced") current = {};
    if (change === "resumed") finished = false;
    await pending;
    expect(finishDailyRun).toHaveBeenCalledTimes(Number(change === "same" && available));
    expect(showEvent).toHaveBeenCalledTimes(Number(change === "same" && !available));
  }
});

it.each(["first-light", "daily", "removed", "quest", "stale"])("ignores an obsolete summary of kind %s before any dialog write", async kind => {
  const run = {};
  const setResultDialogOpener = vi.fn();
  const shell = createRunFinishShell(/** @type {Parameters<typeof createRunFinishShell>[0]} */ (/** @type {unknown} */ ({
    elements: { resultPlaySeed: document.createElement("button"), resultDialog: document.createElement("dialog") },
    setResultDialogOpener,
    getRun: () => kind === "stale" ? run : {}, isRunFinished: () => true
  })));
  const outcome = /** @type {Parameters<typeof shell.finishRun>[0]} */ ({ kind, run, won: true });
  await expect(shell.finishRun(outcome)).resolves.toBeUndefined();
  expect(setResultDialogOpener).not.toHaveBeenCalled();
});

it("pauses and resumes Records only when the Run still permits it", async () => {
  for (const status of ["active", "paused", "challenge"]) for (const rendered of [true, false]) {
    const state = { run: { status: "active" }, resumeAfterRecords: false, runRecords: [] };
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    const shell = createRecordsShell(/** @type {Parameters<typeof createRecordsShell>[0]} */ (/** @type {unknown} */ ({
      elements: { recordsDialog: dialog, recordsButton: document.createElement("button"),
        recordsClose: document.createElement("button"), runRecords: document.createElement("ol"), pause: document.createElement("button") },
      shellState: state,
      lazyShellView: () => async () => ({ renderRunRecords: () => rendered }),
      togglePause() { state.run.status = state.run.status === "active" ? "paused" : "active"; }
    })));
    const opening = shell.openRecords();
    state.run.status = status;
    await opening;
    expect(dialog.open).toBe(rendered && status !== "challenge");
    if (dialog.open) {
      expect(state.run.status).toBe("paused");
      dialog.close();
      await vi.waitFor(() => expect(state.resumeAfterRecords).toBe(false));
    }
    expect(state.run.status).toBe(status);
    dialog.remove();
  }
});

it("recovers a paused Campfire only for the matching durable Run", async () => {
  await loadEngineForRevision("classic-v1");
  for (const change of ["same", "questId", "runId", "seed", "corrupt", "clear"]) {
    const storage = memoryStorage();
    const controller = createActiveRunRecoveryController({ storage });
    const locator = { version: 3, atlasRegionId: "foundation", rulesetRevision: "classic-v1", pending: false, seed: "CAMPFIRE-17", levelId: "bright-start",
      labyrinthNumber: 1, runId: "run_recovery_123", questId: "quest_identity_123" };
    expect(controller.begin(locator).status).toBe("active");
    const run = classic.createRun(locator.seed, getLabyrinthConfig(locator.levelId, 1));
    const action = /** @type {const} */ ({ type: "pulse" });
    const next = classic.applyAction(run, action);
    expect(controller.record(run, action, next).status).toBe("saved");
    if (change === "corrupt") storage.setItem(ACTIVE_RUN_RECOVERY_KEY, "{");
    if (change === "clear") controller.clear();
    const candidate = ["runId", "questId", "seed"].includes(change) ? { ...locator, [change]: locator[/** @type {"runId" | "questId" | "seed"} */ (change)] + "2" } : locator;
    const result = createActiveRunRecoveryController({ storage }).load(candidate);
    expect(result.status, change).toBe(change === "same" ? "recovered" : change === "clear" ? "none" : "invalid");
    if (result.status === "recovered") expect(result.run).toMatchObject({ status: "paused", pulses: next.pulses });
    else expect(controller.load(locator).status).toBe("none");
  }
});

it("isolates shared lazy imports through both retry orders", async () => {
  for (const failFirst of [true, false]) for (const failSecond of [true, false]) {
    const first = vi.fn(async () => classic);
    const second = vi.fn(async () => successor);
    if (failFirst) first.mockRejectedValueOnce(new Error("gen1"));
    if (failSecond) second.mockRejectedValueOnce(new Error("gen2"));
    const handle = createEngineHandle({ 1: first, 2: second });
    const revisions = ["classic-v1", "windways-v1", "classic-v2", "windways-v3"];
    const replies = await Promise.allSettled(revisions.map(r => handle.loadEngineForRevision(r)));
    expect(replies.map(r => r.status)).toEqual([failFirst, failFirst, failSecond, failSecond].map(f => f ? "rejected" : "fulfilled"));
    for (const r of revisions.reverse()) expect(await handle.loadEngineForRevision(r)).toBe(r.endsWith("v1") ? classic : successor);
    expect(first).toHaveBeenCalledTimes(1 + Number(failFirst));
    expect(second).toHaveBeenCalledTimes(1 + Number(failSecond));
  }
});

it("round-trips the settings matrix without overriding system motion", () => {
  for (const theme of THEME_CHOICES) expect(nextThemeChoice(nextThemeChoice(nextThemeChoice(theme)))).toBe(theme);
  for (let mask = 0; mask < 32; mask++) for (const system of [true, false]) {
    const settings = { ...DEFAULT_ACCESS_SETTINGS, highContrast: !!(mask & 1), largeMarks: !!(mask & 2),
      reducedEffects: !!(mask & 4), readerFriendlyQuestions: !!(mask & 8), trailCompassEnabled: !!(mask & 16) };
    const storage = memoryStorage();
    saveAccessSettings(settings, storage);
    expect(loadAccessSettings(storage)).toEqual(settings);
    applyAccessSettings(loadAccessSettings(storage));
    vi.stubGlobal("matchMedia", () => ({ matches: system }));
    expect(motionReduced()).toBe(system || settings.reducedEffects);
  }
});

it.each(["stop", "end", "error", "replace"])("keeps narration controls current after %s", event => {
  mountChallengeDom();
  const { synthesis } = narration();
  /** @param {string} action */
  function button(action) {
    const node = document.querySelector(".challenge-support [data-narration='" + action + "']");
    if (!(node instanceof HTMLButtonElement)) throw new Error(action);
    return node;
  }
  button("read").click();
  button("pause").click();
  expect(button("pause").textContent).toBe("Resume");
  const first = synthesis.spoken[0];
  if (event === "stop") button("stop").click();
  else {
    if (event === "replace") button("read").click();
    const finish = first[event === "error" ? "onerror" : "onend"];
    if (typeof finish === "function") finish();
  }
  expect(synthesis.resume).toHaveBeenCalledOnce();
  expect(button("pause").textContent).toBe("Pause");
  button("pause").click();
  expect(synthesis.pause).toHaveBeenCalledTimes(event === "replace" ? 2 : 1);
});

it("settles rapid sound changes at the last explicit request", async () => {
  for (let bits = 0; bits < 8; bits++) {
    const gate = barrier();
    vi.stubGlobal("AudioContext", class {
      state = "suspended";
      async resume() { await gate.pending; this.state = "running"; }
      async suspend() { this.state = "suspended"; }
    });
    const audio = new EchoAudio();
    const transitions = [audio.enable()];
    for (const mask of [4, 2, 1]) transitions.push(bits & mask ? audio.enable() : audio.disable());
    gate.release();
    await Promise.all(transitions);
    expect(audio.enabled, bits.toString(2)).toBe(Boolean(bits & 1));
    await audio.disable();
  }
});

it("keeps the selected Explorer settings across reordered fetches", async () => {
  for (const firstFails of [true, false]) for (const olderFirst of [true, false]) {
    const gates = [barrier(), barrier()];
    let calls = 0;
    const storage = memoryStorage();
    const continuity = createAccessSettingsContinuity({
      storage, client: {
        async getAccessSettings() {
          const i = calls++;
          await gates[i].pending;
          if (!i && firstFails) throw new Error("offline");
          return { record: { revision: i + 1, updatedAt: "2026-07-28T00:00:00.000Z",
            settings: { ...DEFAULT_ACCESS_SETTINGS, highContrast: Boolean(i) } } };
        },
        saveAccessSettings: vi.fn()
      }
    });
    const requests = [continuity.selectUser("user_one"), continuity.selectUser("user_two")];
    for (const i of olderFirst ? [0, 1] : [1, 0]) {
      gates[i].release();
      await requests[i];
    }
    expect(continuity.current().revision).toBe(2);
    expect(loadAccessSettings(storage).highContrast).toBe(true);
  }
});

it("ignores a late close from a different narration surface", () => {
  mountChallengeDom();
  const { synthesis } = narration();
  document.querySelector(".challenge-support [data-narration='read']")?.dispatchEvent(new Event("click"));
  expect(synthesis.spoken).toHaveLength(1);
  document.getElementById("practice-dialog")?.dispatchEvent(new Event("close"));
  expect(synthesis.cancel).not.toHaveBeenCalled();
  document.getElementById("challenge-dialog")?.dispatchEvent(new Event("close"));
  expect(synthesis.cancel).toHaveBeenCalledOnce();
});

it.each([true, false])("routes First Light retry and Quest handoff after dismissal %s", async dismissed => {
  const storage = memoryStorage();
  expect(shouldOfferFirstLight(storage)).toBe(true);
  if (dismissed) markFirstLightSeen(storage);
  const run = { elapsedMs: 1000, moves: 12 };
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  const elements = {
    resultDialog: dialog, replay: document.createElement("button"), freshRun: document.createElement("button"),
    ...Object.fromEntries(["PlaySeed", "Atlas", "AccessNote", "Practice", "Kicker", "Title", "Summary",
      "Time", "Moves", "Echoes", "Seed", "Rank"].map(key => ["result" + key, document.createElement("span")]))
  };
  const shell = createRunFinishShell(/** @type {Parameters<typeof createRunFinishShell>[0]} */ (/** @type {unknown} */ ({
    elements, getRun: () => run, isRunFinished: () => true, markFirstLightSeen: () => markFirstLightSeen(storage),
    formatTime: String, updateInterface: vi.fn(), announce: vi.fn(), setSimpleResultCard: vi.fn()
  })));
  let seen = dismissed;
  for (const won of [false, true, false]) {
    await shell.finishRun({ kind: "first-light", run, won });
    seen ||= won;
    expect(shouldOfferFirstLight(storage)).toBe(!seen);
    expect(dialog.open).toBe(true);
    expect(elements.replay.dataset.resultAction).toBe(won ? "first-light-levels" : "first-light-retry");
    expect(elements.freshRun.textContent).toBe(won ? "Replay First Light" : "Choose Quest Level");
    dialog.close();
  }
});
