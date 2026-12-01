// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  describeCompassAction,
  describeCompassState,
  describeListenTargets,
  listenCueVoice,
  createTrailCompass
} from "../src/game/trail-compass.js";
import { createRun, applyAction } from "../src/game/engine-gen1/game-session.js";
import {
  getClassicRunRuleset,
  getQuestRunRuleset
} from "../src/game/run-ruleset.js";

/**
 * The Grid reference of a tile: column letter, then row number.
 *
 * @param {{ row: number, col: number }} position
 */
function gridRef(position) {
  return `${String.fromCharCode(65 + position.col)}${position.row + 1}`;
}

/** @param {Record<string, unknown>} [input] */
function runFixture(input = {}) {
  return createRun("compass-seed-1", {
    size: 9,
    echoCount: 3,
    wardenCount: 2,
    ...input
  });
}

describe("Trail Compass descriptions", () => {
  it("describes the current tile, legal revealed exits, and resources", () => {
    const run = runFixture();
    const text = describeCompassState(run);
    expect(text).toContain(`You are at ${gridRef(run.explorer)}.`);
    expect(text).toMatch(/Exits?:/);
    expect(text).toContain(`Vitality ${run.explorer.vitality}`);
    expect(text).toContain(`Pulses ${run.pulses}`);
  });

  describe("R-08 the Trail Compass names an entity only on a revealed tile (B-05)", () => {
    const run = () => runFixture({ wardenCount: 1, echoCount: 1 });
    /** @param {ReturnType<typeof runFixture>} base @param {string[]} revealed */
    const fogged = (base, revealed) => ({ ...base, revealed, pulseVisible: [] });
    const cases = /** @type {const} */ ([
      ["Warden", "warden", (/** @type {any} */ r) => r.wardens[0], /Warden/],
      ["Gate", "gate", (/** @type {any} */ r) => r.gate, /Gate/],
      ["Echo", "echo", (/** @type {any} */ r) => r.echoes[0], /Echo 1/]
    ]);

    it.each(cases)("hides the %s under Fog and names it once revealed", (_label, kind, pick, sentence) => {
      const base = run();
      const at = pick(base);
      const key = `${at.row},${at.col}`;
      const unseen = fogged(base, []);
      expect(describeListenTargets(unseen).filter((t) => t.kind === kind)).toEqual([]);
      expect(describeCompassState(unseen)).not.toMatch(sentence);
      const seen = fogged(base, [key]);
      expect(describeListenTargets(seen).filter((t) => t.kind === kind)).toHaveLength(1);
      expect(describeCompassState(seen)).toMatch(sentence);
    });
  });

  describe("R-08 on a gen2 Run (inSight) the Compass skips a remembered-only tile", () => {
    const base = () => runFixture({ wardenCount: 1, echoCount: 1 });
    const cases = /** @type {const} */ ([
      ["Warden", "warden", (/** @type {any} */ r) => r.wardens[0], /Warden/],
      ["Gate", "gate", (/** @type {any} */ r) => r.gate, /Gate/],
      ["Echo", "echo", (/** @type {any} */ r) => r.echoes[0], /Echo 1/]
    ]);

    it.each(cases)("does not name the %s on a remembered tile, and names it in sight", (_label, kind, pick, sentence) => {
      const run = base();
      const at = pick(run);
      const key = `${at.row},${at.col}`;
      const remembered = { ...run, revealed: [key], inSight: [], pulseVisible: [] };
      expect(describeListenTargets(remembered).filter((t) => t.kind === kind)).toEqual([]);
      expect(describeCompassState(remembered)).not.toMatch(sentence);
      const inSight = { ...remembered, inSight: [key] };
      expect(describeListenTargets(inSight).filter((t) => t.kind === kind)).toHaveLength(1);
      expect(describeCompassState(inSight)).toMatch(sentence);
    });
  });

  it("never describes a Fog-hidden Echo, Warden, or Gate", () => {
    const run = runFixture();
    const revealed = new Set([...run.revealed, ...run.pulseVisible]);
    const hiddenEchoes = run.echoes.filter(
      (echo) => !revealed.has(`${echo.row},${echo.col}`)
    );
    const hiddenWardens = run.wardens.filter(
      (warden) => !revealed.has(`${warden.row},${warden.col}`)
    );
    const gateHidden = !revealed.has(`${run.gate.row},${run.gate.col}`);
    // The fixture must actually have hidden state for this test to bite.
    expect(hiddenEchoes.length + hiddenWardens.length).toBeGreaterThan(0);
    const text = describeCompassState(run);
    for (const hidden of [...hiddenEchoes, ...hiddenWardens]) {
      expect(text).not.toMatch(new RegExp(`\\b${gridRef(hidden)}\\b`));
    }
    if (gateHidden) {
      expect(text).not.toMatch(/Gate/);
    }
    expect(describeListenTargets(run).every((target) =>
      ["echo", "gate", "warden"].includes(target.kind)
    )).toBe(true);
    for (const target of describeListenTargets(run)) {
      expect(revealed.has(target.key)).toBe(true);
    }
  });

  it("describes each Trail Twist state without leaking hidden geometry", () => {
    for (const [atlasRegionId, revision] of [
      ["foundation", "echo-hush-v1"],
      ["developing", "windways-v2"],
      ["capable", "echo-bridges-v1"],
      ["advanced", "tide-doors-v1"],
      ["mastery", "warden-bells-v1"]
    ]) {
      const run = runFixture({
        ruleset: { atlasRegionId, revision }
      });
      const text = describeCompassState(run);
      expect(typeof text).toBe("string");
      if (revision === "tide-doors-v1" && run.tideDoors.length > 0) {
        expect(text).toMatch(/Tide Doors/);
      }
      if (revision === "echo-hush-v1") {
        expect(text).toMatch(/Echo Hush/);
      }
    }
  });

  it("summarizes one action result in one concise status", () => {
    const run = runFixture();
    const moved = applyAction(run, { type: "move", direction: "right" });
    const status = describeCompassAction(moved);
    expect(typeof status).toBe("string");
    expect(status.length).toBeGreaterThan(0);
    expect(status.length).toBeLessThan(240);
    expect(status.split("\n")).toHaveLength(1);
  });
});

describe("Trail Compass controller", () => {
  it("describes on demand, listens on demand, and dispatches no Run action", async () => {
    document.body.innerHTML = `
      <div id="trail-compass" hidden>
        <button id="compass-describe" type="button">Describe Trail</button>
        <button id="compass-listen" type="button">Listen</button>
      </div>
    `;
    let run = runFixture();
    const announce = vi.fn();
    const playCue = vi.fn();
    const compass = createTrailCompass({
      getRun: () => run,
      announce,
      playCue
    });
    expect(document.getElementById("trail-compass")?.hidden).toBe(false);

    document.getElementById("compass-describe")?.click();
    expect(announce).toHaveBeenCalledTimes(1);
    expect(String(announce.mock.calls[0][0])).toContain("You are at");

    // Tones follow revealed entities and an explicit Listen press, never the
    // press alone and never automatically. Nothing is revealed in this Run, so
    // Listen says so and still plays nothing. Asserted as an exact absence:
    // `toBeGreaterThanOrEqual(0)` could not have failed either way.
    expect(playCue).not.toHaveBeenCalled();
    document.getElementById("compass-listen")?.click();
    expect(announce).toHaveBeenCalledTimes(2);
    expect(String(announce.mock.calls[1][0])).toContain("Nothing revealed");
    expect(playCue).not.toHaveBeenCalled();

    const before = JSON.stringify(run);
    compass.onTransition(run);
    expect(JSON.stringify(run)).toBe(before);
    expect(announce).toHaveBeenCalledTimes(3);
  });

  it("returns focus to #maze-canvas after pointer click on Describe or Listen while keeping Enter/Space focus on button (B-01)", () => {
    document.body.innerHTML = `
      <canvas id="maze-canvas" tabindex="0"></canvas>
      <div id="trail-compass" hidden>
        <button id="compass-describe" type="button">Describe Trail</button>
        <button id="compass-listen" type="button">Listen</button>
      </div>
    `;
    const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById("maze-canvas"));
    const describe = /** @type {HTMLButtonElement} */ (document.getElementById("compass-describe"));
    const listen = /** @type {HTMLButtonElement} */ (document.getElementById("compass-listen"));
    const run = runFixture();
    createTrailCompass({
      getRun: () => run,
      announce: vi.fn(),
      playCue: vi.fn()
    });

    describe.focus();
    describe.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(document.activeElement).toBe(canvas);

    listen.focus();
    listen.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    expect(document.activeElement).toBe(canvas);

    describe.focus();
    describe.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 0 }));
    expect(document.activeElement).toBe(describe);
  });
});

/** @type {readonly [string, "up" | "right" | "down" | "left", number, number][]} */
const COMPASS_DIRECTIONS = Object.freeze([
  ["north", "up", -1, 0],
  ["east", "right", 0, 1],
  ["south", "down", 1, 0],
  ["west", "left", 0, -1]
]);

/**
 * The named exit for one Compass direction, or null when the Compass names none.
 *
 * @param {string} statement
 * @param {string} name
 */
function namedExit(statement, name) {
  const exits = statement.match(/Exits: (.*?)\.(?: [A-Z]|$)/)?.[1] ?? "";
  return exits.split("; ").find((exit) => exit.startsWith(`${name} `)) ?? null;
}

/**
 * A Run with its first shortcut open and the Explorer on its `from` end.
 *
 * @param {"echo-bridges-v1" | "tide-doors-v1"} revision
 * @param {"capable" | "advanced"} atlasRegionId
 */
function openShortcutFixture(revision, atlasRegionId) {
  const run = structuredClone(
    runFixture({ ruleset: { atlasRegionId, revision } })
  );
  const shortcuts =
    revision === "echo-bridges-v1" ? run.echoBridges : run.tideDoors;
  expect(shortcuts.length).toBeGreaterThan(0);
  for (const shortcut of shortcuts) {
    shortcut.open = true;
  }
  const [shortcut] = shortcuts;
  run.explorer = { ...run.explorer, row: shortcut.from.row, col: shortcut.from.col };
  const rowStep = (shortcut.to.row - shortcut.from.row) / 2;
  const colStep = (shortcut.to.col - shortcut.from.col) / 2;
  const direction = COMPASS_DIRECTIONS.find(
    ([, , row, col]) => row === rowStep && col === colStep
  );
  if (!direction) {
    throw new Error("The fixture shortcut is not straight across one wall.");
  }
  return { run, shortcut, direction };
}

describe("Trail Compass exits match the engine", () => {
  it("names an open shortcut as an exit", () => {
    for (const [revision, atlasRegionId, eventType] of /** @type {const} */ ([
      ["echo-bridges-v1", "capable", "echo-bridge-travel"],
      ["tide-doors-v1", "advanced", "tide-door-travel"]
    ])) {
      const { run, shortcut, direction } = openShortcutFixture(
        revision,
        atlasRegionId
      );
      const [name, engineDirection] = direction;
      // B-51: the exit names its destination, as a Windway exit does. B-13:
      // an Echo Bridge names its pair number.
      const kind =
        revision === "echo-bridges-v1"
          ? `Echo Bridge ${/** @type {any} */ (shortcut).echoIndex + 1}`
          : "a Tide Door";
      expect(namedExit(describeCompassState(run), name)).toBe(
        `${name} open through ${kind} to ${gridRef(shortcut.to)}`
      );
      expect(describeCompassAction(run)).toContain(name);
      const moved = applyAction(run, {
        type: "move",
        direction: engineDirection
      });
      expect(moved.event.type).toBe(eventType);
      expect({ row: moved.explorer.row, col: moved.explorer.col }).toEqual({
        row: shortcut.to.row,
        col: shortcut.to.col
      });
    }
  });

  it("every named exit agrees with the engine", () => {
    const rulesets = [
      getClassicRunRuleset(1),
      ...[1, 5, 9, 13, 17].map((labyrinthNumber) =>
        getQuestRunRuleset(labyrinthNumber)
      )
    ];
    expect(new Set(rulesets.map((ruleset) => ruleset.revision)).size).toBe(6);
    /** @type {Record<string, number>} */
    const shortcutMoves = { "echo-bridges-v1": 0, "tide-doors-v1": 0 };
    let windwayBackHere = 0;
    let windwayCarries = 0;
    for (const ruleset of rulesets) {
      for (const size of [9, 13]) {
        for (let seed = 0; seed < 20; seed += 1) {
          // Wardens never change which tiles a Move reaches, so the sweep
          // removes them and no Warden challenge ends the walk early.
          /** @type {import("../src/game/engine-gen1/game-session.js").GameRun} */
          let run = structuredClone({
            ...createRun(`compass-sweep-${seed}`, {
              size,
              echoCount: 3,
              wardenCount: 2,
              ruleset
            }),
            wardens: []
          });
          // Open every shortcut on the Run copy, as US-01.1 does, so the
          // walk meets open Echo Bridges and Tide Doors.
          for (const shortcut of [...run.echoBridges, ...run.tideDoors]) {
            shortcut.open = true;
          }
          /** @type {Map<string, number>} */
          const visits = new Map([[`${run.explorer.row},${run.explorer.col}`, 1]]);
          for (let step = 0; step < 60 && run.status === "active"; step += 1) {
            const statement = describeCompassState(run);
            const legal = [];
            for (const [name, engineDirection] of COMPASS_DIRECTIONS) {
              const exit = namedExit(statement, name);
              const moved = applyAction(run, {
                type: "move",
                direction: engineDirection
              });
              const blocked = moved.event.type === "blocked";
              const context = `${ruleset.revision} size ${size} seed ${seed} step ${step} ${name}: ${exit}`;
              if (exit === null) {
                expect(blocked, context).toBe(true);
              } else {
                expect(blocked, context).toBe(false);
              }
              if (
                moved.event.type === "echo-bridge-travel" ||
                moved.event.type === "tide-door-travel"
              ) {
                shortcutMoves[ruleset.revision] += 1;
                expect(exit, context).toMatch(
                  new RegExp(
                    `^${name} open through (Echo Bridge \\d+|a Tide Door) to [A-Z]\\d+$`
                  )
                );
              }
              if (exit?.includes("Windway")) {
                expect(exit, context).not.toContain(
                  `to ${gridRef(run.explorer)}`
                );
                if (exit.includes("back here")) {
                  windwayBackHere += 1;
                  expect(moved.explorer.row, context).toBe(run.explorer.row);
                  expect(moved.explorer.col, context).toBe(run.explorer.col);
                } else {
                  const target = exit.match(/to ([A-Z]\d+)$/);
                  expect(target, context).not.toBeNull();
                  windwayCarries += 1;
                  expect(gridRef(moved.explorer), context).toBe(target?.[1]);
                }
              }
              if (!blocked) {
                legal.push(moved);
              }
            }
            if (legal.length === 0) {
              break;
            }
            // Take the least visited destination, so the walk covers the board.
            const visitCount = (/** @type {import("../src/game/engine-gen1/game-session.js").GameRun} */ next) =>
              visits.get(`${next.explorer.row},${next.explorer.col}`) ?? 0;
            const fewest = Math.min(...legal.map(visitCount));
            const choices = legal.filter((next) => visitCount(next) === fewest);
            run = choices[(step + seed) % choices.length];
            const key = `${run.explorer.row},${run.explorer.col}`;
            visits.set(key, (visits.get(key) ?? 0) + 1);
          }
        }
      }
    }
    expect(shortcutMoves["echo-bridges-v1"]).toBeGreaterThan(0);
    expect(shortcutMoves["tide-doors-v1"]).toBeGreaterThan(0);
    expect(windwayCarries).toBeGreaterThan(0);
    expect(windwayBackHere).toBeGreaterThan(0);
  });
});

/**
 * A classic Run with fixed target positions around the Explorer at row 5,
 * column 5. Echoes come first in Run order and sit nearer than the Wardens.
 *
 * @param {string[] | null} revealedKeys every tile when null
 */
function listenFixture(revealedKeys) {
  const run = structuredClone(runFixture({ echoCount: 5, wardenCount: 2 }));
  run.explorer = { ...run.explorer, row: 4, col: 4 };
  const echoTiles = [[2, 4], [4, 5], [3, 4], [5, 4], [4, 3]];
  run.echoes = run.echoes.map((echo, index) => ({
    ...echo,
    row: echoTiles[index][0],
    col: echoTiles[index][1],
    collected: false
  }));
  run.gate = { ...run.gate, row: 0, col: 0 };
  // Run order puts the far Warden first, so nearest first must reorder them.
  run.wardens = [
    { ...run.wardens[0], row: 8, col: 8 },
    { ...run.wardens[1], row: 4, col: 7 }
  ];
  const size = run.labyrinth.length;
  run.revealed =
    revealedKeys ??
    Array.from({ length: size * size }, (_, index) =>
      `${Math.floor(index / size)},${index % size}`
    );
  run.pulseVisible = [];
  return run;
}

/** @param {() => import("../src/game/engine-gen1/game-session.js").GameRun} getRun */
function compassController(getRun) {
  document.body.innerHTML = `
    <div id="trail-compass" hidden>
      <button id="compass-listen" type="button">Listen</button>
    </div>
  `;
  const announce = vi.fn();
  const playCue = vi.fn();
  const compass = createTrailCompass({ getRun, announce, playCue });
  return { compass, announce, playCue };
}

describe("Trail Compass Listen and Bell status", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("Listen tones pan east right and ring north higher, clamped (A-15)", () => {
    const { row, col } = runFixture().explorer;
    const run = /** @type {any} */ ({ explorer: { row, col } });
    const at = (/** @type {number} */ dRow, /** @type {number} */ dCol) =>
      listenCueVoice(run, { row: row + dRow, col: col + dCol });
    expect(at(0, 2).pan).toBe(0.5);
    expect(at(0, -2).pan).toBe(-0.5);
    expect(at(-2, 0).detune).toBe(200);
    expect(at(2, 0).detune).toBe(-200);
    expect(at(9, 9)).toEqual({ pan: 1, detune: -400 });
    expect(at(-9, -9)).toEqual({ pan: -1, detune: 400 });
  });

  it("Listen passes each target voice as the second Cue argument (A-15)", () => {
    const small = listenFixture(["4,4", "4,5", "3,4", "4,7"]);
    vi.useFakeTimers();
    const { playCue } = compassController(() => small);
    document.getElementById("compass-listen")?.click();
    vi.runAllTimers();
    const targets = describeListenTargets(small);
    expect(playCue.mock.calls.map(([, voice]) => voice)).toEqual(
      targets.map((target) => listenCueVoice(small, target.item))
    );
  });

  it("Listen names revealed Wardens first, inside the cap", () => {
    // US-01.1: one revealed Warden and two revealed Echoes.
    const small = listenFixture(["4,4", "4,5", "3,4", "4,7"]);
    vi.useFakeTimers();
    const first = compassController(() => small);
    document.getElementById("compass-listen")?.click();
    vi.advanceTimersByTime(0);
    expect(first.playCue.mock.calls.map(([cue]) => cue)).toEqual(["compass-warden"]);
    vi.advanceTimersByTime(159);
    expect(first.playCue).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    expect(first.playCue).toHaveBeenCalledTimes(2);
    expect(String(first.announce.mock.calls[0][0])).toMatch(/^Listen: warden/);

    // US-01.2: more than 6 revealed targets, Echoes first in Run order.
    const run = listenFixture(null);
    expect(describeListenTargets(run).length).toBeGreaterThan(6);
    const { announce, playCue } = compassController(() => run);
    document.getElementById("compass-listen")?.click();
    vi.runAllTimers();
    expect(playCue.mock.calls.map(([cue]) => cue)).toEqual([
      "compass-warden",
      "compass-warden",
      "compass-gate",
      "compass-echo",
      "compass-echo",
      "compass-echo"
    ]);
    expect(announce).toHaveBeenCalledWith(
      "Listen: warden 3 east; warden 4 south and 4 east; " +
        "gate 4 north and 4 west; echo 2, 1 east; echo 3, 1 north; echo 4, 1 south."
    );
  });

  it("a new Listen, a Run change, or hide cancels queued tones", () => {
    vi.useFakeTimers();
    const run = listenFixture(null);
    const { compass, playCue } = compassController(() => run);
    const listen = () => document.getElementById("compass-listen")?.click();

    listen();
    vi.advanceTimersByTime(200);
    expect(playCue).toHaveBeenCalledTimes(2);
    listen();
    vi.runAllTimers();
    // 2 tones from the first press, then all 6 from the second press only.
    expect(playCue).toHaveBeenCalledTimes(8);
    expect(playCue.mock.calls[2][0]).toBe("compass-warden");

    playCue.mockClear();
    listen();
    vi.advanceTimersByTime(0);
    compass.onTransition(run);
    vi.runAllTimers();
    expect(playCue).toHaveBeenCalledTimes(1);

    playCue.mockClear();
    listen();
    vi.advanceTimersByTime(0);
    compass.hide();
    vi.runAllTimers();
    expect(playCue).toHaveBeenCalledTimes(1);
  });

  it("says every Signal Bell has rung", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "mastery", revision: "warden-bells-v1" } })
    );
    expect(run.signalBells.length).toBeGreaterThan(0);
    run.signalBells = run.signalBells.map((bell) => ({ ...bell, spent: true }));
    const text = describeCompassState(run);
    expect(text).toContain("Every Signal Bell has rung.");
    expect(text).not.toContain("wait elsewhere");

    // One unspent Bell, three steps from the Explorer, is not beside it.
    run.signalBells[0] = {
      ...run.signalBells[0],
      row: run.explorer.row + 3,
      col: run.explorer.col,
      spent: false
    };
    expect(describeCompassState(run)).toContain("Signal Bells wait elsewhere");

    run.signalBells = [];
    expect(describeCompassState(run)).not.toContain("Every Signal Bell has rung.");
  });

  it("a Ring Bell with no Bell says so", () => {
    const action = /** @type {const} */ ({ type: "ring-bell" });
    const bellRun = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "mastery", revision: "warden-bells-v1" } })
    );
    const spentBells = structuredClone(bellRun);
    spentBells.signalBells = spentBells.signalBells.map((bell) => ({
      ...bell,
      spent: true
    }));
    for (const previous of [spentBells, structuredClone(runFixture())]) {
      previous.event = { type: "echo-collected", message: "Echo recovered. 2 remain." };
      const next = applyAction(previous, action);
      const { compass, announce } = compassController(() => next);
      compass.onTransition(next, previous, action);
      expect(announce).toHaveBeenCalledWith("No Signal Bell is beside you.");
      expect(String(announce.mock.calls[0][0])).not.toContain("Echo recovered");
    }

    // A real ring still announces the engine event.
    const ready = structuredClone(bellRun);
    const beside = ready.explorer.row > 0
      ? { row: ready.explorer.row - 1, col: ready.explorer.col }
      : { row: ready.explorer.row + 1, col: ready.explorer.col };
    ready.signalBells[0] = { ...ready.signalBells[0], ...beside, spent: false };
    const rung = applyAction(ready, action);
    expect(rung.event.type).toBe("signal-bell-rung");
    const { compass, announce } = compassController(() => rung);
    compass.onTransition(rung, ready, action);
    expect(String(announce.mock.calls[0][0])).toContain(rung.event.message);
  });
});

describe("Trail Compass parity with the board", () => {
  it("names the Echo pair number in Describe and in Bridge text (B-13)", () => {
    const run = listenFixture(null);
    const text = describeCompassState(run);
    expect(text).toContain("Echo 3 shimmers 1 north");
    expect(text).toContain("Echo 1 shimmers 2 north");

    const { run: bridgeRun, shortcut } = openShortcutFixture(
      "echo-bridges-v1",
      "capable"
    );
    bridgeRun.echoBridges.forEach((bridge, index) => {
      bridge.open = index === 0;
    });
    expect(describeCompassState(bridgeRun)).toContain(
      `Echo Bridges opened: 1 of ${bridgeRun.echoBridges.length} ` +
        `(Echo ${/** @type {any} */ (shortcut).echoIndex + 1}).`
    );
  });

  it("names each revealed Windway source, not only exits (B-14)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    const [windway] = run.windways;
    expect(windway).toBeDefined();
    run.explorer = {
      ...run.explorer,
      row: windway.source.row,
      col: windway.source.col + 2
    };
    run.revealed = [`${windway.source.row},${windway.source.col}`];
    run.pulseVisible = [];
    expect(describeCompassState(run)).toContain(
      `A Windway starts 2 west and carries you to ${gridRef(windway.destination)}.`
    );
    run.revealed = [];
    expect(describeCompassState(run)).not.toContain("A Windway starts");
  });

  it("names a Windway whose destination is known and whose source is not (US-03.1, B-83)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    const [windway] = run.windways;
    const destinationKey = `${windway.destination.row},${windway.destination.col}`;
    run.pulseVisible = [];
    run.revealed = [destinationKey];
    expect(describeCompassState(run)).toMatch(
      new RegExp(`A Windway starts [^.]* and carries you to ${gridRef(windway.destination)}[.]`)
    );
    run.revealed = [];
    run.pulseVisible = [destinationKey];
    expect(describeCompassState(run)).toContain(
      `and carries you to ${gridRef(windway.destination)}, seen by Pulse.`
    );
  });

  it("R-08 on a gen2 Run gives a remembered Windway no Pulse label (ADR 0074)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    const [windway] = run.windways;
    const sourceKey = `${windway.source.row},${windway.source.col}`;
    run.revealed = [sourceKey];
    /** @type {any} */ (run).inSight = [];
    run.pulseVisible = [sourceKey];
    const text = describeCompassState(run);
    expect(text).toContain(`and carries you to ${gridRef(windway.destination)}.`);
    expect(text).not.toContain(`and carries you to ${gridRef(windway.destination)}, seen by Pulse.`);
  });

  it("leaves a Windway unnamed when its known destination is not a passage (US-03.1, B-83)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    const [windway] = run.windways;
    const { row, col } = windway.destination;
    run.labyrinth[row][col] = 0;
    run.pulseVisible = [];
    run.revealed = [`${row},${col}`];
    expect(describeCompassState(run)).not.toContain("A Windway starts");
  });

  it("leaves a Windway unnamed when neither end is known (US-03.2, B-83)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    run.revealed = [];
    run.pulseVisible = [];
    expect(describeCompassState(run)).not.toContain("A Windway starts");
  });

  it("keeps the unrevealed Windway partner tile in Fog, as the canvas does (R1a)", () => {
    const run = structuredClone(
      runFixture({ ruleset: { atlasRegionId: "developing", revision: "windways-v2" } })
    );
    const [windway] = run.windways;
    const destinationKey = `${windway.destination.row},${windway.destination.col}`;
    run.revealed = [`${windway.source.row},${windway.source.col}`];
    run.pulseVisible = [];
    run.wardens = [{ ...run.wardens[0], row: windway.destination.row, col: windway.destination.col }];
    expect(describeListenTargets(run).map((target) => target.key)).not.toContain(destinationKey);
  });

  it("lists Wardens nearest first, then the Gate, then Echoes (B-53)", () => {
    const text = describeCompassState(listenFixture(null));
    expect(text).toMatch(
      /Warden on \w+ duty is 3 east\..*Warden on \w+ duty is 4 south and 4 east\..*The Gate is.*Echo 2 shimmers/
    );
  });

  it("says 1 Echo remains for one Echo and plural otherwise (B-54)", () => {
    const run = structuredClone(runFixture());
    run.echoes = run.echoes.map((echo, index) => ({ ...echo, collected: index > 0 }));
    expect(describeCompassState(run)).toContain("1 Echo remains.");
    expect(describeCompassState(run)).not.toContain("1 Echoes");
    run.echoes[1].collected = false;
    expect(describeCompassState(run)).toContain("2 Echoes remain.");
    run.echoes.forEach((echo) => {
      echo.collected = true;
    });
    expect(describeCompassState(run)).toContain("0 Echoes remain.");
  });

  it("says the new Tide Door phase when a Move starts a Challenge (B-55)", () => {
    const run = createRun("TIDE-SHARED-PHASE", {
      echoCount: 0,
      size: 9,
      wardenCount: 1,
      ruleset: getQuestRunRuleset(13)
    });
    const openLabyrinth = Array.from({ length: 9 }, (_, row) =>
      Array.from({ length: 9 }, (_, col) =>
        row > 0 && row < 8 && col > 0 && col < 8 ? 1 : 0
      )
    );
    openLabyrinth[4][4] = 0;
    const staged = {
      ...run,
      labyrinth: openLabyrinth,
      explorer: { ...run.explorer, row: 4, col: 3 },
      gate: { row: 7, col: 7, open: true },
      wardens: [{ row: 4, col: 6, id: 0, mode: /** @type {const} */ ("patrol") }],
      tideDoors: [
        { id: 0, from: { row: 4, col: 3 }, to: { row: 4, col: 5 }, open: true },
        { id: 1, from: { row: 2, col: 3 }, to: { row: 2, col: 5 }, open: true }
      ]
    };
    const next = applyAction(staged, { type: "move", direction: "right" });
    expect(next.status).toBe("challenge");
    expect(describeCompassAction(next, staged)).toContain("Tide Doors are now sealed.");
    // A Challenge action that changes no phase adds nothing.
    expect(describeCompassAction(next, next)).not.toContain("Tide Doors");
  });

  it("says the Run status when paused or ended (B-56)", () => {
    const run = runFixture();
    expect(describeCompassState(run)).not.toMatch(/paused|Run over/);
    expect(describeCompassState(applyAction(run, { type: "pause" }))).toContain(
      "Run paused."
    );
    expect(describeCompassState({ ...run, status: "won" })).toContain(
      "Run over: you escaped."
    );
    expect(describeCompassState({ ...run, status: "lost" })).toContain(
      "Run over: you were defeated."
    );
    expect(describeCompassState({ ...run, status: "challenge" })).toContain(
      "Warden Challenge in progress."
    );
  });

  it("gives no board facts under the paused cover (A-40)", () => {
    const paused = applyAction(runFixture(), { type: "pause" });
    const text = describeCompassState(paused);
    expect(text).toMatch(/^Run paused\. Vitality \d+ of \d+, Pulses \d+, \d+ Echo/);
    expect(text).not.toMatch(/You are at|Exits|Warden|Gate|shimmers|Windway/);
    const silent = /** @type {never} */ (null);
    expect(describeCompassAction({ ...paused, event: silent })).toBe("Run paused.");
    expect(describeCompassAction({ ...paused, status: "won", event: silent })).toBe(
      "Run over: you escaped."
    );
  });

  it("includes the Run Score total (B-57)", () => {
    expect(describeCompassState({ ...runFixture(), score: 150 })).toContain(
      "Score 150."
    );
  });

  it("omits place, exits and Warden mode in a Challenge and after the Run (B-58)", () => {
    const run = listenFixture(null);
    run.event = { type: "moved", message: "Moved right." };
    expect(describeCompassAction(run)).toMatch(/At E5\. Open:.*Warden mode:/);
    for (const status of /** @type {const} */ (["challenge", "won", "lost"])) {
      expect(describeCompassAction({ ...run, status })).toBe("Moved east.");
    }
  });

  it("speaks compass words for engine move directions (A-36)", () => {
    const run = listenFixture(null);
    run.status = "won";
    run.event = { type: "windway-travel", message: "Windway carried you down." };
    expect(describeCompassAction(run)).toBe("Windway carried you south.");
    run.event = { type: "moved", message: "Moved up. Tide Doors are now open." };
    expect(describeCompassAction(run)).toBe("Moved north. Tide Doors are now open.");
    run.event = { type: "blocked", message: "Wall. Choose another direction." };
    expect(describeCompassAction(run)).toBe("Wall. Choose another direction.");
  });

  it("uses the Grid reference for the place (B-59)", () => {
    const run = listenFixture(null);
    expect(describeCompassState(run)).toContain("You are at E5.");
    expect(describeCompassAction(run)).toContain("At E5.");
  });

  it("marks an entity on a Pulse-only tile, and only that one (B-60, R-08)", () => {
    const run = listenFixture(null);
    run.revealed = ["4,4"];
    run.pulseVisible = ["4,5", "4,7"];
    const text = describeCompassState(run);
    expect(text).toContain("Echo 2 shimmers 1 east, seen by Pulse.");
    expect(text).toMatch(/Warden on \w+ duty is 3 east, seen by Pulse\./);
    // Echo 3 sits on neither list: Fog hides it.
    expect(text).not.toContain("Echo 3");
    run.revealed = ["4,4", "4,5"];
    expect(describeCompassState(run)).toContain("Echo 2 shimmers 1 east.");
  });

  it("R-08 on a gen2 Run marks a Pulse-shown entity on a remembered tile (B-60)", () => {
    const run = listenFixture(null);
    run.revealed = ["4,4", "4,5", "4,7"];
    /** @type {any} */ (run).inSight = ["4,4"];
    run.pulseVisible = ["4,5", "4,7"];
    const text = describeCompassState(run);
    expect(text).toContain("Echo 2 shimmers 1 east, seen by Pulse.");
    expect(text).toMatch(/Warden on \w+ duty is 3 east, seen by Pulse\./);
    expect(describeCompassAction({ ...run, event: { type: "pulse", message: "Pulse sent." } })).toMatch(/In range: .*Echo.*Warden/);
  });

  it("ADR 0075: a gen2 Pulse counts out-of-sight passages that joined the memory", () => {
    const run = listenFixture(null);
    run.revealed = ["4,4", "4,5", "4,6"];
    /** @type {any} */ (run).inSight = ["4,4"];
    run.pulseVisible = ["4,4", "4,5", "4,6"];
    expect(describeCompassAction({ ...run, event: { type: "pulse", message: "Pulse sent." } })).toMatch(/In range: \d+ passages?/);
  });

  it("states the Gate by the Echo lock before the Gate Warden seal (A-16, B-62)", () => {
    const run = listenFixture(null);
    run.gate = { ...run.gate, open: false, sealed: true };
    expect(describeCompassState(run)).toContain(
      "locked until you collect every Echo"
    );
    expect(describeCompassState(run)).not.toContain("sealed by the Gate Warden");
    run.gate = { ...run.gate, open: true, sealed: true };
    expect(describeCompassState(run)).toContain("open but sealed by the Gate Warden");
    run.gate = { ...run.gate, open: true, sealed: false };
    expect(describeCompassState(run)).toMatch(/The Gate is [^,]+, open\./);
  });

  it("names what a Pulse revealed (A-19, B-62)", () => {
    const run = listenFixture(null);
    run.revealed = ["4,4"];
    run.pulseVisible = ["4,4", "4,5", "4,7", "3,4", "3,3"];
    run.labyrinth = run.labyrinth.map((row) => row.map(() => 1));
    run.event = { type: "pulse", message: "Pulse reveals nearby tiles briefly." };
    expect(describeCompassAction(run)).toContain(
      "In range: 4 passages, 2 Echoes, 1 Warden."
    );
    run.pulseVisible = ["4,4"];
    expect(describeCompassAction(run)).toContain("In range: nothing new.");
  });

  it("gives the nearest revealed Warden distance, direction and mode (A-22, B-62)", () => {
    const run = listenFixture(null);
    run.event = { type: "moved", message: "Moved right." };
    run.wardens[1] = { ...run.wardens[1], mode: "hunt" };
    expect(describeCompassAction(run)).toContain("Nearest Warden: hunt, 3 east.");
    run.revealed = ["4,4"];
    expect(describeCompassAction(run)).not.toContain("Nearest Warden");
  });
});

describe("R5g generation 2 marks", () => {
  /**
   * A generation 2 Run: an inSight array marks it. One Warden stands at 4,7 with a step to 4,6.
   *
   * @param {{ inSight?: string[], pulseVisible?: string[], revealed?: string[], next?: { row: number, col: number } | null, size?: number }} [input]
   */
  function gen2Fixture({ inSight = ["4,4", "4,6", "4,7"], pulseVisible = [], revealed = inSight, next = { row: 4, col: 6 }, size } = {}) {
    const run = /** @type {any} */ (listenFixture(null));
    if (size) run.labyrinth = Array.from({ length: size }, () => Array(size).fill(1));
    run.wardens = [{ ...run.wardens[1], row: 4, col: 7, ...(next ? { next } : {}) }];
    if (!next) delete run.wardens[0].next;
    run.revealed = revealed;
    run.inSight = inSight;
    run.pulseVisible = pulseVisible;
    return run;
  }
  const pulse = (/** @type {any} */ run) => ({ ...run, event: { type: "pulse", message: "Pulse sent." } });

  it("names the Telegraph step in both the state and the action text", () => {
    const run = gen2Fixture();
    expect(describeCompassState(run)).toContain("A Warden on patrol duty is 3 east, next step west.");
    expect(describeCompassAction(run)).toContain("Nearest Warden: patrol, 3 east, next step west.");
  });

  it("keeps the Pulse suffix last", () => {
    const run = gen2Fixture({ inSight: ["4,4"], pulseVisible: ["4,6", "4,7"], revealed: ["4,4", "4,6", "4,7"] });
    expect(describeCompassState(run)).toContain("3 east, next step west, seen by Pulse.");
  });

  it.each([
    ["next equals the Warden tile", { next: { row: 4, col: 7 } }],
    ["next is out of seen", { inSight: ["4,4", "4,7"] }],
    ["the next tile is out of seen while the Warden is a Pulse tile", { inSight: ["4,4", "4,6"], pulseVisible: ["4,7"], next: { row: 4, col: 8 } }],
    ["there is no next", { next: null }]
  ])("omits the Telegraph when %s", (_label, input) => {
    const run = gen2Fixture(/** @type {any} */ (input));
    expect(describeCompassState(run)).not.toContain("next step");
    expect(describeCompassAction(run)).not.toContain("next step");
  });

  it("omits the Telegraph on a generation 1 Run", () => {
    const run = gen2Fixture();
    delete run.inSight;
    expect(describeCompassState(run)).not.toContain("next step");
    expect(describeCompassAction(run)).not.toContain("next step");
  });

  it("counts a Pulse tile as seen for the Telegraph", () => {
    const run = gen2Fixture({ inSight: ["4,4"], pulseVisible: ["4,6", "4,7"], revealed: ["4,4"] });
    expect(describeCompassState(run)).toContain("next step west");
  });

  it("counts Remembered passages only, skipping walls and seen tiles", () => {
    const run = gen2Fixture({ inSight: ["4,4"], revealed: ["4,4", "1,1", "1,2", "1,3", "0,0"], pulseVisible: ["1,3"] });
    run.labyrinth[1][1] = run.labyrinth[1][2] = run.labyrinth[1][3] = 1;
    run.labyrinth[0][0] = 0;
    const text = describeCompassState(run);
    expect(text).toContain("Remembered tiles: 2 passages out of sight.");
    expect(text.indexOf("Exits")).toBeLessThan(text.indexOf("Remembered tiles"));
    run.revealed = ["4,4", "1,1"];
    expect(describeCompassState(run)).toContain("Remembered tiles: 1 passage out of sight.");
  });

  it("omits Remembered tiles at 0 and on generation 1", () => {
    const run = gen2Fixture();
    expect(describeCompassState(run)).not.toContain("Remembered tiles");
    run.revealed = ["4,4", "1,1"];
    run.labyrinth[1][1] = 1;
    delete run.inSight;
    expect(describeCompassState(run)).not.toContain("Remembered tiles");
  });

  it("gives the Pulse radius from the Labyrinth size on generation 2 only", () => {
    expect(describeCompassAction(pulse(gen2Fixture({ size: 19 })))).toContain("Pulse radius: 8 tiles. In range:");
    expect(describeCompassAction(pulse(gen2Fixture({ size: 11 })))).toContain("Pulse radius: 4 tiles. In range:");
    const one = gen2Fixture();
    delete one.inSight;
    const text = describeCompassAction(pulse(one));
    expect(text).not.toContain("Pulse radius");
    expect(text).toContain("In range:");
  });

  it("says Remembered tiles on a real generation 2 Run after Moves leave tiles out of sight", async () => {
    const two = await import("../src/game/engine-gen2/entry.js");
    const { FIRST_LIGHT_SUCCESSOR_ROW } = await import("../src/game/first-light.js");
    const { seed, ruleset, rules } = FIRST_LIGHT_SUCCESSOR_ROW;
    let run = /** @type {any} */ (two.createRun(seed, { size: 7, echoCount: 1, wardenCount: 1, vitality: 3, pulses: 1, ruleset, rules }));
    /** @type {import("../src/game/engine-gen2/game-session.js").Direction[]} */
    const ways = ["right", "down", "left", "up"];
    const moved = (/** @type {any} */ from, /** @type {any} */ to) => to.explorer.row !== from.explorer.row || to.explorer.col !== from.explorer.col;
    for (let step = 0; step < 12 && !describeCompassState(run).includes("Remembered tiles:"); step += 1) {
      const next = ways.map((direction) => two.applyAction(run, { type: "move", direction })).filter((state) => moved(run, state));
      run = next[step % next.length];
    }
    expect(describeCompassState(run)).toContain("Remembered tiles:");
  });
});
