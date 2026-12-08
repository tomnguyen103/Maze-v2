import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { applyAction, createRun } from "../src/game/engine-gen2/entry.js";
import { escapeScore, holdsQuestions } from "../src/game/engine-gen2/helpers.js";
import { offlineReplayConfigFor, ReplayInputError, verifyOfflineRunReplay, verifyRunReplay } from "../server/run-replay.js";
import { validateScoreSubmission } from "../server/player-validation.js";
import { ACTIVE_RUN_RECOVERY_KEY, createActiveRunRecoveryController } from "../src/game/active-run-recovery.js";
import { RUN_REPLAY_MAX_SCORE } from "../src/game/run-replay-contract.js";
import { selectReviewedDeckQuestion } from "../src/questions/learning-deck-selection.js";
import { getPublishedLearningDeckOptions } from "../src/questions/learning-deck-catalog.js";
import { FIXTURE_DIR, GEN2_GOLDEN_SPECS, goldenConfig } from "../scripts/generate-gen2-golden.mjs";
import { GOLDEN_QUESTION } from "../scripts/generate-golden-run-logs.mjs";

// Active Run Recovery replays through the engine handle. The suite mock loads generation 1, so this file loads generation 2.
vi.mock("../src/game/engine-handle.js", async () => {
  const engine = await import("../src/game/engine-gen2/entry.js");
  return { ...engine, loadEngineForRevision: async () => engine };
});

const QUESTION = GOLDEN_QUESTION;
const SPAWN = { row: 4, col: 9 };

/**
 * An 11 x 11 Labyrinth with one corridor on row 4. The Explorer stands at 4,5 and one Warden at 4,6 with its spawn at 4,9.
 * @param {string} revision
 * @param {Record<string, any>} [overrides]
 */
function hand(revision, overrides = {}) {
  const config = { ...offlineReplayConfigFor("trail-scout", { "warden-bells-v2": 20, "windways-v3": 6 }[revision] ?? 2, revision), wardenCount: 0, gateWarden: false };
  const base = createRun("G2-E6", config);
  const labyrinth = Array.from({ length: 11 }, (_, row) =>
    Array.from({ length: 11 }, (_, col) => (row === 4 && col >= 1 && col <= 9 ? 1 : 0))
  );
  const warden = { id: 0, row: 4, col: 6, mode: /** @type {const} */ ("patrol"), next: { row: 4, col: 6 }, spawn: { ...SPAWN } };
  return {
    ...base,
    labyrinth,
    explorer: { ...base.explorer, row: 4, col: 5 },
    echoes: [],
    windways: [],
    echoBridges: [],
    tideDoors: [],
    signalBells: [],
    revealed: [],
    inSight: [],
    wardens: [warden],
    gate: { ...base.gate, row: 4, col: 1 },
    ...overrides
  };
}

const classic = (/** @type {Record<string, any>} */ overrides) => hand("classic-v2", overrides);
const quest = (/** @type {Record<string, any>} */ overrides) => hand("warden-bells-v2", overrides);
const touch = (/** @type {any} */ run) => applyAction(run, { type: "move", direction: "right" });
const answered = (/** @type {any} */ run, /** @type {string} */ answerId) =>
  applyAction(applyAction(run, { type: "provide-question", question: QUESTION }), { type: "answer-question", answerId });
const againAtContact = (/** @type {any} */ run) =>
  touch({ ...run, explorer: { ...run.explorer, row: 4, col: 5 }, wardens: [{ ...run.wardens[0], row: 4, col: 6, next: { row: 4, col: 6 } }] });
const ask = (/** @type {any} */ run) => applyAction(run, { type: "provide-question", question: QUESTION });

describe("N-04 a Classic Run holds no Question (rule 9, rule 10)", () => {
  it("holdsQuestions follows the twist of the rules row", () => {
    expect(holdsQuestions(classic({}))).toBe(false);
    expect(holdsQuestions(quest({}))).toBe(true);
  });

  it("contact costs 1 Vitality, sends the Warden to its spawn and keeps the Run active", () => {
    const run = classic({});
    const hit = touch(run);
    expect(hit.status).toBe("active");
    expect(hit.challenge).toBeNull();
    expect(hit.explorer.vitality).toBe(run.explorer.vitality - 1);
    expect(hit.wardens[0]).toMatchObject(SPAWN);
    expect(hit.events.map((event) => event.type)).toEqual(["warden-contact"]);
    expect(hit.event.message).toBe("A Warden caught you. 1 Vitality lost. The Warden returns to its post.");
  });

  it("the Run is lost at 0 Vitality", () => {
    const run = classic({});
    const hit = touch({ ...run, explorer: { ...run.explorer, vitality: 1 } });
    expect(hit.status).toBe("lost");
    expect(hit.explorer.vitality).toBe(0);
    expect(hit.score).toBe(0);
  });

  it("an occupied spawn sends the Warden to the nearest free tile", () => {
    const run = classic({});
    // The contact tile is the spawn of the Warden, so the Explorer stands on it.
    const there = { ...run, wardens: [{ ...run.wardens[0], spawn: { row: 4, col: 6 } }] };
    const hit = touch(there);
    expect(hit.explorer).toMatchObject({ row: 4, col: 6 });
    expect(hit.wardens[0]).toMatchObject({ row: 4, col: 7 });
  });

  it("a returned Warden never takes the next tile of another Warden", () => {
    const run = classic({});
    // Warden 1 telegraphs a step onto the spawn of Warden 0.
    const other = { id: 1, row: 4, col: 8, mode: /** @type {const} */ ("patrol"), next: { ...SPAWN }, spawn: { row: 4, col: 8 } };
    const hit = touch({ ...run, wardens: [run.wardens[0], other] });
    expect(hit.status).toBe("active");
    const tiles = hit.wardens.map((/** @type {any} */ warden) => `${warden.row},${warden.col}`);
    expect(new Set(tiles).size).toBe(tiles.length);
    expect(hit.wardens[1]).toMatchObject(SPAWN);
  });
});

describe("N-05 a Question action never changes a Classic Run", () => {
  it.each([
    { type: "provide-question", question: QUESTION },
    { type: "answer-question", answerId: "a" },
    { type: "skip-question" }
  ])("the engine returns the same state for $type", (action) => {
    const run = classic({});
    expect(applyAction(run, /** @type {any} */ (action))).toBe(run);
  });

  it("a Classic Run never enters a Challenge", () => {
    expect(touch(classic({})).status).not.toBe("challenge");
  });

  it("the server replay rejects an answer entry in a Classic log", () => {
    const spec = /** @type {any} */ (GEN2_GOLDEN_SPECS.find((entry) => entry.revision === "classic-v2"));
    const golden = JSON.parse(readFileSync(`${FIXTURE_DIR}gen2-golden-classic-v2.json`, "utf8"));
    const log = { ...golden.log, actions: [{ type: "answer-question", answerId: "a", elapsedMs: 0 }, ...golden.log.actions] };
    expect(() => verifyRunReplay(log, { seed: golden.seed, config: goldenConfig(spec), questionFor: () => QUESTION })).toThrow(ReplayInputError);
  });
});

describe("rule 14 events keep each step of one action", () => {
  it("a Windway carry onto an Echo reports the carry and the Echo", () => {
    const run = hand("windways-v3", {
      wardens: [],
      echoes: [{ row: 4, col: 2, collected: false }],
      windways: [{ source: { row: 4, col: 4 }, direction: "left", destination: { row: 4, col: 2 } }]
    });
    const next = applyAction(run, { type: "move", direction: "left" });
    expect(next.events.map((/** @type {any} */ event) => event.type)).toEqual(["windway-travel", "echo-collected"]);
  });
});

describe("N-04 a Quest Run holds Questions", () => {
  it("contact starts a Challenge and costs nothing yet", () => {
    const run = quest({});
    const hit = touch(run);
    expect(hit.status).toBe("challenge");
    expect(hit.explorer.vitality).toBe(run.explorer.vitality);
  });

  it("a correct answer costs no Vitality and returns the Warden to its spawn", () => {
    const hit = touch(quest({}));
    const next = answered(hit, "a");
    expect(next.status).toBe("active");
    expect(next.explorer.vitality).toBe(hit.explorer.vitality);
    expect(next.wardens[0]).toMatchObject(SPAWN);
    expect(next.score).toBe(0);
  });

  it("a wrong answer costs 1 Vitality and gives a fresh Question", () => {
    const hit = touch(quest({}));
    const next = answered(hit, "b");
    expect(next.status).toBe("challenge");
    expect(next.explorer.vitality).toBe(hit.explorer.vitality - 1);
    expect(next.challenge?.question).toBeNull();
  });

  it("a Skip costs 1 Vitality and there is no free Skip", () => {
    const hit = touch(quest({}));
    expect(hit.freeQuestionSkipAvailable).toBe(false);
    const next = applyAction(ask(hit), { type: "skip-question" });
    expect(next.explorer.vitality).toBe(hit.explorer.vitality - 1);
    expect(next.event.type).toBe("question-skipped-paid");
  });

  it("the Run is lost when a wrong answer takes the last Vitality", () => {
    const hit = touch(quest({}));
    const low = { ...hit, explorer: { ...hit.explorer, vitality: 1 } };
    expect(answered(low, "b")).toMatchObject({ status: "lost", score: 0 });
  });

  it("answering the same Warden twice plans a fresh telegraph from its spawn", () => {
    let run = answered(touch(quest({})), "a");
    // The same Warden stands next to the Explorer again, and the Explorer touches it.
    run = againAtContact(run);
    expect(run.status).toBe("challenge");
    run = answered(run, "a");
    expect(run.wardens[0]).toMatchObject(SPAWN);
    expect(run.wardens[0].next).not.toEqual({ row: run.explorer.row, col: run.explorer.col });
    expect(run.wardensDefeated).toBe(1);
  });
});

describe("R-26 the Gate Warden is extra to wardenCount in a Quest Run", () => {
  const config = offlineReplayConfigFor("trail-scout", 20, "warden-bells-v2");

  it("holds wardenCount Wardens plus one Gate Warden", () => {
    const run = createRun("G2-E6-R26", config);
    expect(/** @type {any} */ (config).gateWarden).toBe(true);
    expect(run.wardens).toHaveLength(config.wardenCount);
    expect(run.gateWarden).toMatchObject({ defeated: false });
  });

  it("a Classic Run ignores the Gate Warden flag", () => {
    const run = createRun("G2-E6-R26", offlineReplayConfigFor("trail-scout", 20, "classic-v2"));
    expect(run.wardens).toHaveLength(config.wardenCount);
    expect(run.gateWarden).toBeUndefined();
  });
});

describe("B-128 wardensDefeated is at most wardenCount + 1", () => {
  it("one Warden counts once however often it is answered", () => {
    let run = answered(touch(quest({})), "a");
    run = answered(againAtContact(run), "a");
    expect(run.wardensDefeated).toBe(1);
  });

  it("the server replay accepts wardenCount + 1 with a Gate Warden and ignores inflated claims", () => {
    const config = /** @type {any} */ (offlineReplayConfigFor("trail-scout", 20, "warden-bells-v2"));
    const steps = /** @type {const} */ ([["up", -1, 0], ["right", 0, 1], ["down", 1, 0], ["left", 0, -1]]);
    const nextStep = (/** @type {any} */ state, /** @type {{ row: number, col: number }[]} */ goals) => {
      const key = (/** @type {{ row: number, col: number }} */ at) => `${at.row},${at.col}`;
      const open = (/** @type {{ row: number, col: number }} */ at) => state.labyrinth[at.row]?.[at.col] === 1;
      /** @type {Map<string, "up" | "right" | "down" | "left" | null>} */
      const first = new Map([[key(state.explorer), null]]);
      const queue = [{ row: state.explorer.row, col: state.explorer.col }];
      for (let i = 0; i < queue.length; i += 1) {
        const at = queue[i];
        if (i > 0 && goals.some((goal) => key(goal) === key(at))) return first.get(key(at)) ?? null;
        for (const [direction, dRow, dCol] of steps) {
          const next = { row: at.row + dRow, col: at.col + dCol };
          if (!open(next) || first.has(key(next))) continue;
          first.set(key(next), i === 0 ? direction : first.get(key(at)) ?? null);
          queue.push(next);
        }
      }
      return null;
    };
    let run = createRun("E6-B128", config);
    /** @type {Record<string, unknown>[]} */
    const actions = [];
    const defeated = new Set();
    while ((run.status === "active" || run.status === "challenge") && actions.length < 2000) {
      if (run.status === "challenge") {
        const wardenId = run.challenge?.wardenId;
        run = applyAction(run, { type: "provide-question", question: QUESTION });
        actions.push({ type: "answer-question", questionRevisionId: QUESTION.id, optionId: QUESTION.answerId, elapsedMs: Math.round(run.elapsedMs) });
        run = applyAction(run, { type: "answer-question", answerId: QUESTION.answerId });
        defeated.add(wardenId);
        continue;
      }
      const echoes = run.echoes.filter((echo) => !echo.collected);
      const wardens = run.wardens.filter((warden) => !defeated.has(warden.id));
      const direction = nextStep(run, echoes.length > 0 ? echoes : wardens.length > 0 ? wardens : [run.gate]);
      expect(direction).toBeTruthy();
      run = applyAction(run, { type: "tick", deltaMs: 250 });
      actions.push({ type: "move", direction, elapsedMs: Math.round(run.elapsedMs) });
      run = applyAction(run, {
        type: "move",
        direction: /** @type {"up" | "right" | "down" | "left"} */ (direction)
      });
    }
    const actionLog = { version: 2, actions };
    const submission = validateScoreSubmission({
      idempotencyKey: "run_01J1E6B128_REPLAY",
      runId: "access_01J1E6B128",
      levelId: "trail-scout",
      labyrinthNumber: 20,
      seed: "E6-B128",
      wardensDefeated: config.wardenCount + 2,
      atlasRegionId: config.ruleset.atlasRegionId,
      rulesetRevision: "warden-bells-v2",
      actionLog
    });
    expect("wardensDefeated" in submission).toBe(false);
    const replayed = verifyOfflineRunReplay(submission.actionLog, {
      seed: submission.seed,
      config,
      questionForRevision: (id) => (id === QUESTION.id ? QUESTION : null)
    });
    expect(replayed.status).toBe("won");
    expect(replayed.wardensDefeated).toBe(config.wardenCount + 1);
    const inflatedLog = {
      version: 2,
      actions: [...actions, { type: "answer-question", questionRevisionId: QUESTION.id, optionId: QUESTION.answerId, elapsedMs: replayed.elapsedMs }]
    };
    expect(() =>
      verifyOfflineRunReplay(inflatedLog, {
        seed: submission.seed,
        config,
        questionForRevision: (id) => (id === QUESTION.id ? QUESTION : null)
      })
    ).toThrow(ReplayInputError);
  });

  it("the replay score bound still covers the best escape score", () => {
    expect(RUN_REPLAY_MAX_SCORE).toBeGreaterThanOrEqual(escapeScore(5, 0, 0));
  });
});

describe("N-11 escape score (rule 11)", () => {
  it("is 1000 + 100 * Vitality, less 10 per Move over par, never below 500", () => {
    expect(escapeScore(3, 40, 40)).toBe(1300);
    expect(escapeScore(3, 30, 40)).toBe(1300);
    expect(escapeScore(2, 45, 40)).toBe(1150);
    expect(escapeScore(1, 1000, 40)).toBe(500);
  });

  it("the server replay of a golden Classic Run and a Quest Run returns the formula", () => {
    for (const revision of ["classic-v2", "echo-hush-v2"]) {
      const spec = /** @type {any} */ (GEN2_GOLDEN_SPECS.find((entry) => entry.revision === revision));
      const golden = JSON.parse(readFileSync(`${FIXTURE_DIR}gen2-golden-${revision}.json`, "utf8"));
      const config = goldenConfig(spec);
      const result = verifyRunReplay(golden.log, { seed: golden.seed, config, questionFor: () => QUESTION });
      expect(result.score).toBe(escapeScore(config.vitality, result.moves, createRun(golden.seed, config).par));
    }
  });
});

describe("N-22 an action reports each event in order", () => {
  it("an Echo and a Challenge in one Move give both events, the Challenge last", () => {
    const run = quest({});
    const echo = { id: 0, row: 4, col: 6, collected: false };
    const hit = touch({ ...run, echoes: [echo] });
    expect(hit.events.map((event) => event.type)).toEqual(["echo-collected", "challenge-started"]);
    expect(hit.event).toEqual(hit.events.at(-1));
  });

  it("a plain Move gives one event", () => {
    const run = quest({ wardens: [] });
    const next = applyAction(run, { type: "move", direction: "left" });
    expect(next.events).toEqual([next.event]);
  });
});

describe("N-23 provide-question while a Question is active", () => {
  it("is refused and keeps the hint state", () => {
    const hit = ask(touch(quest({})));
    const hinted = applyAction(hit, { type: "reveal-hint" });
    expect(hinted.challenge?.hintRevealed).toBe(true);
    const other = { ...QUESTION, id: "other" };
    expect(applyAction(hinted, { type: "provide-question", question: other })).toBe(hinted);
  });
});

describe("Active Run Recovery needs spawn and par", () => {
  const locator = { version: 3, runId: "run_e6_recovery", pending: false, seed: "E6-RECOVERY", levelId: "trail-scout", labyrinthNumber: 2, atlasRegionId: "foundation", rulesetRevision: "classic-v2" };

  /** @param {(checkpoint: any) => void} tamper */
  const loadTampered = (tamper) => {
    const values = new Map();
    const storage = {
      getItem: (/** @type {string} */ key) => values.get(key) ?? null,
      setItem: (/** @type {string} */ key, /** @type {string} */ value) => void values.set(key, value),
      removeItem: (/** @type {string} */ key) => void values.delete(key)
    };
    const writer = createActiveRunRecoveryController({ storage });
    writer.begin(locator);
    const run = createRun(locator.seed, offlineReplayConfigFor("trail-scout", 2, "classic-v2"));
    const action = /** @type {const} */ (["up", "right", "down", "left"])
      .map((direction) => ({ type: /** @type {const} */ ("move"), direction }))
      .find((candidate) => applyAction(run, candidate).moves > run.moves);
    const next = applyAction(run, /** @type {any} */ (action));
    writer.record(run, /** @type {any} */ (action), next);
    const envelope = JSON.parse(storage.getItem(ACTIVE_RUN_RECOVERY_KEY) ?? "{}");
    tamper(envelope.checkpoint);
    storage.setItem(ACTIVE_RUN_RECOVERY_KEY, JSON.stringify(envelope));
    return createActiveRunRecoveryController({ storage }).load(locator);
  };

  it("recovers an untouched checkpoint", () => {
    expect(loadTampered(() => {}).status).toBe("recovered");
  });

  it("drops a Run whose checkpoint has no par", () => {
    expect(loadTampered((checkpoint) => delete checkpoint.par).status).toBe("invalid");
  });

  it("drops a Run whose Warden has no spawn", () => {
    expect(loadTampered((checkpoint) => delete checkpoint.wardens[0].spawn).status).toBe("invalid");
  });
});

describe("every Challenge of a Quest Run with the Gate Warden gets a Question from each shipped Deck", () => {
  it.each(getPublishedLearningDeckOptions().map((deck) => [deck.deckId]))("%s", (deckId) => {
    const config = offlineReplayConfigFor("trail-scout", 20, "warden-bells-v2");
    /** @type {string[]} */
    const used = [];
    let ordinal = 0;
    for (const id of [...Array.from({ length: config.wardenCount }, (_, index) => index), config.wardenCount]) {
      const selection = selectReviewedDeckQuestion({
        learningDeckId: deckId,
        levelId: "trail-scout",
        labyrinthNumber: 20,
        questionOrdinal: ordinal,
        wardenId: id,
        challengeKind: id === config.wardenCount ? "gate-warden" : "warden",
        usedQuestionIds: used
      });
      expect(selection.question.id).toBeTruthy();
      expect(used).not.toContain(selection.question.id);
      used.push(selection.question.id);
      ordinal += 1;
    }
  });
});
