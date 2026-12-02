// @vitest-environment happy-dom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createRng,
  forall,
  shrinkArray,
  shrinkInt,
  shrinkRecord
} from "./_prng.js";
import {
  applyAction as applyGen1Action,
  createRun as createGen1Run
} from "../../src/game/engine-gen1/game-session.js";
import { openShortcutAcrossWall } from "../../src/game/engine-gen1/helpers.js";
import {
  createTrailCompass,
  describeCompassAction,
  describeCompassState,
  describeListenTargets,
  listenCueVoice
} from "../../src/game/trail-compass.js";
import { EchoAudio } from "../../src/game/audio.js";
import { announceInto } from "../../src/game/live-announcer.js";
import { createTacticsLabView } from "../../src/learning/tactics-lab-view.js";
import {
  createCanvasRenderer,
  followOffset,
  tileFloor
} from "../../src/game/canvas-renderer.js";
import { getQuestRunRuleset } from "../../src/game/run-ruleset.js";
import { getLabyrinthConfig } from "../../src/questions/quest-levels.js";
import { resolveBoardToken, seedBoardTokens } from "../helpers/board-tokens.js";

/** @type {Array<{ destroy: () => void }>} */
const createdRenderers = [];

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const renderer of createdRenderers.splice(0)) {
    renderer.destroy();
  }
  delete document.documentElement.dataset.theme;
  delete document.documentElement.dataset.accessContrast;
  document.body.innerHTML = "";
});

const DIR_OFFSETS = /** @type {const} */ ([
  { engine: "up", compass: "north", row: -1, col: 0 },
  { engine: "right", compass: "east", row: 0, col: 1 },
  { engine: "down", compass: "south", row: 1, col: 0 },
  { engine: "left", compass: "west", row: 0, col: -1 }
]);

/**
 * @param {import("./_prng.js").Rng} rng
 * @param {number} [labyrinthNumber]
 */
function buildSeededRun(rng, labyrinthNumber = rng.int(1, 20)) {
  const levelId = rng.pick(["bright-start", "trail-scout", "maze-master"]);
  const seed = `CMP-${rng.string(4, 9, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`;
  const config = getLabyrinthConfig(levelId, labyrinthNumber);
  const ruleset = getQuestRunRuleset(labyrinthNumber);
  return createGen1Run(seed, { ...config, ruleset });
}

function stubCanvas() {
  /** @type {Array<{ op: string, fillStyle?: unknown, strokeStyle?: unknown, text?: string }>} */
  const drawLog = [];
  const state = {
    fillStyle: "",
    strokeStyle: "",
    font: "",
    textAlign: "",
    textBaseline: "",
    lineCap: "",
    lineJoin: "",
    lineWidth: 1,
    globalAlpha: 1
  };
  const context = new Proxy(state, {
    get(target, prop) {
      if (prop in target) return target[/** @type {keyof typeof target} */ (prop)];
      if (prop === "createPattern") return () => ({ pattern: true });
      if (prop === "createRadialGradient") return () => ({ addColorStop: () => {} });
      if (prop === "measureText") return () => ({ width: 12 });
      return (/** @type {unknown[]} */ ...args) => {
        if (prop === "fill" || prop === "fillRect" || prop === "stroke") {
          drawLog.push({
            op: String(prop),
            fillStyle: target.fillStyle,
            strokeStyle: target.strokeStyle
          });
        } else if (prop === "fillText") {
          drawLog.push({ op: "fillText", text: String(args[0] ?? "") });
        }
      };
    },
    set(target, prop, value) {
      /** @type {Record<string | symbol, unknown>} */ (target)[prop] = value;
      return true;
    }
  });
  let connected = true;
  let rects = [{}];
  const canvas = /** @type {HTMLCanvasElement} */ (
    /** @type {unknown} */ ({
      get isConnected() {
        return connected;
      },
      getBoundingClientRect: () => ({ width: 640, height: 640 }),
      getClientRects: () => rects,
      getContext: () => context,
      width: 640,
      height: 640,
      style: { setProperty: () => {} },
      parentElement: null
    })
  );
  const createLayer = () => ({ width: 640, height: 640, getContext: () => context });
  return {
    canvas,
    drawLog,
    setConnected: (/** @type {boolean} */ next) => {
      connected = next;
    },
    setRects: (/** @type {object[]} */ next) => {
      rects = next;
    },
    createLayer
  };
}

describe("Compass, Audio, A11y & Renderer bug-fix properties", () => {
  it("3d7b502: Trail Compass exits strictly agree with engine openShortcutAcrossWall and Windway passage rules", () => {
    forall(
      (rng) => {
        const labyrinthNumber = rng.pick([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]);
        const run = buildSeededRun(rng, labyrinthNumber);
        const steps = Array.from({ length: rng.int(1, 8) }, () =>
          rng.pick(DIR_OFFSETS).engine
        );
        const forceOpenShortcuts = rng.bool(0.5);
        const corruptWindwayDest = rng.bool(0.35);
        return { run, steps, forceOpenShortcuts, corruptWindwayDest };
      },
      ({ run, steps, forceOpenShortcuts, corruptWindwayDest }) => {
        let current = run;
        for (const dir of steps) {
          if (current.status !== "active") break;
          current = applyGen1Action(current, { type: "move", direction: dir });
        }
        if (current.status !== "active") return;

        // Remove wardens so move probe doesn't hit Challenge before move resolves.
        const probeBase = {
          ...current,
          wardens: [],
          echoBridges: current.echoBridges.map((b) =>
            forceOpenShortcuts ? { ...b, open: true } : b
          ),
          tideDoors: current.tideDoors.map((d) =>
            forceOpenShortcuts ? { ...d, open: true } : d
          ),
          windways:
            corruptWindwayDest && current.windways.length > 0
              ? current.windways.map((w, idx) =>
                  idx === 0 ? { ...w, destination: { row: 0, col: 0 } } : w
                )
              : current.windways
        };

        const stateText = describeCompassState(probeBase);
        const exitsClause = stateText.match(/Exits: ([^.]+)\.|No open exits\./);
        expect(exitsClause).not.toBeNull();

        for (const d of DIR_OFFSETS) {
          const nextPos = {
            row: probeBase.explorer.row + d.row,
            col: probeBase.explorer.col + d.col
          };
          const shortcuts = [...probeBase.echoBridges, ...probeBase.tideDoors];
          const shortcut = openShortcutAcrossWall(shortcuts, probeBase.explorer, nextPos);
          const isPassage = probeBase.labyrinth[nextPos.row]?.[nextPos.col] === 1;
          const windway = isPassage
            ? probeBase.windways.find(
                (w) => w.source.row === nextPos.row && w.source.col === nextPos.col
              )
            : undefined;
          const validWindway =
            windway &&
            probeBase.labyrinth[windway.destination.row]?.[windway.destination.col] === 1;

          const engineAccepts = Boolean(shortcut) || (isPassage && (!windway || validWindway));
          const mentionsExit = new RegExp(`\\b${d.compass}\\b`).test(exitsClause?.[1] ?? "");
          expect(mentionsExit).toBe(engineAccepts);

          if (shortcut) {
            const expectedKind =
              "echoIndex" in shortcut.shortcut
                ? `Echo Bridge ${shortcut.shortcut.echoIndex + 1}`
                : "a Tide Door";
            expect(exitsClause?.[1]).toContain(
              `${d.compass} open through ${expectedKind}`
            );
          }
          // 414c772: reveal radius 2 means exits never emit "unexplored".
          expect(stateText).not.toContain(`${d.compass} unexplored`);
        }
      },
      { seed: "3d7b502-compass-exits", runs: 40, label: "compass-exit-parity" }
    );

    // Fixed adjacent fixtures guaranteeing both Echo Bridge and Tide Door branches run.
    const baseShortcutRun = /** @type {any} */ ({
      version: 1,
      seed: "CMP-SHORTCUT",
      status: "active",
      ruleset: { atlasRegionId: "capable", revision: "echo-bridges-v1", label: "Echo Bridges" },
      labyrinth: [
        [0, 0, 0, 0, 0, 0],
        [0, 1, 0, 0, 0, 0],
        [0, 1, 1, 0, 1, 0],
        [0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0],
        [0, 0, 0, 0, 0, 0]
      ],
      explorer: { row: 2, col: 2, vitality: 3, maxVitality: 3 },
      gate: { row: 2, col: 4, open: false },
      wardens: [],
      echoes: [{ row: 1, col: 1, collected: false }],
      windways: [],
      echoBridges: [],
      tideDoors: [],
      signalBells: [],
      revealed: ["1,1", "2,1", "2,2", "2,3", "2,4"],
      pulseVisible: [],
      event: { type: "started", message: "" }
    });
    expect(
      describeCompassState({
        ...baseShortcutRun,
        echoBridges: [{ echoIndex: 1, from: { row: 2, col: 2 }, to: { row: 2, col: 4 }, open: true }]
      })
    ).toContain("east open through Echo Bridge 2 to E3");
    expect(
      describeCompassState({
        ...baseShortcutRun,
        ruleset: { atlasRegionId: "advanced", revision: "tide-doors-v1", label: "Tide Doors" },
        tideDoors: [{ id: 0, from: { row: 2, col: 2 }, to: { row: 2, col: 4 }, open: true }]
      })
    ).toContain("east open through a Tide Door to E3");
  });

  it("4dae3aa: describeListenTargets ranks Wardens nearest-first, then Gate, then Echoes nearest-first, and hides Fog-hidden entities", () => {
    forall(
      (rng) => {
        const size = 13;
        const explorer = { row: 6, col: 6 };
        const revealed = new Set(["6,6"]);
        const makePos = () => ({
          row: rng.int(1, size - 2),
          col: rng.int(1, size - 2)
        });
        const wardens = Array.from({ length: rng.int(0, 4) }, (_, idx) => {
          const p = makePos();
          if (rng.bool(0.65)) revealed.add(`${p.row},${p.col}`);
          return { id: idx + 1, ...p, mode: "patrol", next: p };
        });
        const gatePos = makePos();
        if (rng.bool(0.65)) revealed.add(`${gatePos.row},${gatePos.col}`);
        const echoes = Array.from({ length: rng.int(0, 5) }, () => {
          const p = makePos();
          if (rng.bool(0.65)) revealed.add(`${p.row},${p.col}`);
          return { ...p, collected: rng.bool(0.3) };
        });
        const bells = Array.from({ length: rng.int(0, 3) }, () => ({
          ...makePos(),
          spent: rng.bool(0.6)
        }));
        return { explorer, wardens, gatePos, echoes, bells, revealed: [...revealed] };
      },
      ({ explorer, wardens, gatePos, echoes, bells, revealed }) => {
        const run = /** @type {any} */ ({
          version: 1,
          seed: "CMP-TEST",
          status: "active",
          ruleset: { atlasRegionId: "mastery", revision: "warden-bells-v1", label: "Warden Bells" },
          labyrinth: Array.from({ length: 13 }, (_, r) =>
            Array.from({ length: 13 }, (_, c) => (r === 0 || c === 0 || r === 12 || c === 12 ? 0 : 1))
          ),
          explorer: { ...explorer, vitality: 3, maxVitality: 3 },
          wardens,
          gate: { ...gatePos, open: echoes.every((e) => e.collected) },
          echoes,
          windways: [],
          echoBridges: [],
          tideDoors: [],
          signalBells: bells,
          revealed,
          pulseVisible: [],
          pulses: 2,
          score: 0,
          moves: 0,
          event: { type: "started", message: "" }
        });

        const targets = describeListenTargets(run);
        const dist = (/** @type {{ row: number, col: number }} */ p) =>
          Math.abs(p.row - explorer.row) + Math.abs(p.col - explorer.col);

        // Eligible target membership derived directly from the fixture before ordering checks.
        const revealedSet = new Set(revealed);
        const expectedWardenIds = wardens
          .filter((w) => revealedSet.has(`${w.row},${w.col}`))
          .map((w) => w.id)
          .sort((a, b) => a - b);
        const expectGate = revealedSet.has(`${gatePos.row},${gatePos.col}`);
        const expectedEchoNumbers = echoes
          .map((e, index) => ({ ...e, number: index + 1 }))
          .filter((e) => !e.collected && revealedSet.has(`${e.row},${e.col}`))
          .map((e) => e.number)
          .sort((a, b) => a - b);

        expect(
          targets
            .filter((t) => t.kind === "warden")
            .map((t) => t.item.id)
            .sort((a, b) => a - b)
        ).toEqual(expectedWardenIds);
        expect(targets.some((t) => t.kind === "gate")).toBe(expectGate);
        expect(
          targets
            .filter((t) => t.kind === "echo")
            .map((t) => t.item.number)
            .sort((a, b) => a - b)
        ).toEqual(expectedEchoNumbers);

        // Kind precedence: all wardens before gate before all echoes.
        const kinds = targets.map((t) => t.kind);
        const firstGate = kinds.indexOf("gate");
        const firstEcho = kinds.indexOf("echo");
        for (let i = 0; i < kinds.length; i += 1) {
          if (kinds[i] === "warden") {
            if (firstGate !== -1) expect(i).toBeLessThan(firstGate);
            if (firstEcho !== -1) expect(i).toBeLessThan(firstEcho);
          }
          if (kinds[i] === "gate" && firstEcho !== -1) {
            expect(i).toBeLessThan(firstEcho);
          }
        }

        // Nearest-first within wardens and within echoes.
        const wardenDists = targets.filter((t) => t.kind === "warden").map((t) => dist(t.item));
        for (let i = 1; i < wardenDists.length; i += 1) {
          expect(wardenDists[i]).toBeGreaterThanOrEqual(wardenDists[i - 1]);
        }
        const echoDists = targets.filter((t) => t.kind === "echo").map((t) => dist(t.item));
        for (let i = 1; i < echoDists.length; i += 1) {
          expect(echoDists[i]).toBeGreaterThanOrEqual(echoDists[i - 1]);
        }

        // No Fog-hidden entity or collected Echo appears.
        for (const t of targets) {
          expect(revealedSet.has(t.key)).toBe(true);
          if (t.kind === "echo") {
            expect(t.item.collected).toBe(false);
          }
        }

        // 4dae3aa: Bell sentence accuracy.
        const stateText = describeCompassState(run);
        const adjacentUnspent = bells.some((b) => !b.spent && dist(b) === 1);
        if (adjacentUnspent) {
          expect(stateText).toContain("A Signal Bell is beside you");
        } else if (bells.length > 0 && bells.every((b) => b.spent)) {
          expect(stateText).toContain("Every Signal Bell has rung.");
        } else {
          expect(stateText).toContain("Signal Bells wait elsewhere");
        }
      },
      { seed: "4dae3aa-listen-bell", runs: 50, label: "listen-order-and-bell" }
    );
  });

  it("4dae3aa & 414c772: describeCompassAction uses compass words and listenCueVoice / EchoAudio clamp directional pan & detune", () => {
    forall(
      {
        generate: (rng) => ({
          dir: rng.pick(DIR_OFFSETS),
          windway: rng.bool(0.5),
          expRow: rng.int(1, 15),
          expCol: rng.int(1, 15),
          targetRow: rng.int(1, 15),
          targetCol: rng.int(1, 15)
        }),
        shrink: (v) =>
          shrinkRecord(v, {
            expRow: (n) => shrinkInt(n, 1),
            expCol: (n) => shrinkInt(n, 1),
            targetRow: (n) => shrinkInt(n, 1),
            targetCol: (n) => shrinkInt(n, 1)
          })
      },
      ({ dir, windway, expRow, expCol, targetRow, targetCol }) => {
        const message = windway
          ? `Windway carried you ${dir.engine}.`
          : `Moved ${dir.engine}.`;
        const run = /** @type {any} */ ({
          status: "active",
          labyrinth: Array.from({ length: 17 }, () => Array(17).fill(1)),
          explorer: { row: expRow, col: expCol, vitality: 3, maxVitality: 3 },
          gate: { row: 1, col: 1, open: false },
          wardens: [],
          echoes: [],
          windways: [],
          echoBridges: [],
          tideDoors: [],
          signalBells: [],
          revealed: [`${expRow},${expCol}`],
          pulseVisible: [],
          ruleset: { atlasRegionId: "developing", revision: "windways-v2", label: "Windways" },
          event: { type: windway ? "windway" : "move", message }
        });
        const spoken = describeCompassAction(run);
        expect(spoken).toContain(
          windway ? `Windway carried you ${dir.compass}.` : `Moved ${dir.compass}.`
        );
        expect(spoken).not.toMatch(/\b(Moved|Windway carried you) (up|right|down|left)\b/);

        const voice = listenCueVoice(run, { row: targetRow, col: targetCol });
        expect(voice.pan).toBeGreaterThanOrEqual(-1);
        expect(voice.pan).toBeLessThanOrEqual(1);
        expect(voice.detune).toBeGreaterThanOrEqual(-400);
        expect(voice.detune).toBeLessThanOrEqual(400);
        if (targetCol > expCol) expect(voice.pan).toBeGreaterThan(0);
        if (targetCol < expCol) expect(voice.pan).toBeLessThan(0);
        if (targetRow < expRow) expect(voice.detune).toBeGreaterThan(0);
        if (targetRow > expRow) expect(voice.detune).toBeLessThan(0);
      },
      { seed: "414c772-compass-words", runs: 50, label: "compass-words-and-voice" }
    );
  });

  it("4dae3aa: createTrailCompass announces failed ring-bell without repeating old event and cancels stale Listen timers", () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <section id="trail-compass">
          <button id="compass-describe" type="button">Describe</button>
          <button id="compass-listen" type="button">Listen</button>
        </section>`;
      const baseRun = createGen1Run("CMP-BELL", {
        ...getLabyrinthConfig("maze-master", 16),
        ruleset: getQuestRunRuleset(16)
      });
      const run = {
        ...baseRun,
        revealed: [...new Set([...baseRun.revealed, `${baseRun.gate.row},${baseRun.gate.col}`])]
      };
      const announcements = /** @type {string[]} */ ([]);
      const cues = /** @type {Array<{ cue: string, voice?: unknown }>} */ ([]);
      const compass = createTrailCompass({
        getRun: () => run,
        announce: (msg) => announcements.push(msg),
        playCue: (cue, voice) => cues.push({ cue, voice })
      });

      // Queue Listen cues and immediately cancel via onTransition(sameRun, sameRun, { type: "ring-bell" }).
      document.getElementById("compass-listen")?.click();
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      compass.onTransition(
        { ...run, event: { type: "echo", message: "Echo recovered." } },
        run,
        { type: "ring-bell" }
      );
      vi.advanceTimersByTime(2000);
      expect(announcements.at(-1)).toBe("No Signal Bell is beside you.");
      expect(cues).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("118ccab: announceInto drops all superseded deferred messages across visible RAF and hidden-tab timers", () => {
    forall(
      {
        generate: (rng) => ({
          hidden: rng.bool(0.5),
          messages: Array.from({ length: rng.int(2, 6) }, (_, i) => `msg-${i}-${rng.string(2, 5)}`),
          interleaveFrame: rng.bool(0.5)
        }),
        shrink: (v) =>
          shrinkRecord(v, {
            messages: (m) => shrinkArray(m, undefined, 2)
          })
      },
      ({ hidden, messages, interleaveFrame }) => {
        vi.useFakeTimers();
        try {
          vi.spyOn(document, "hidden", "get").mockReturnValue(hidden);
          /** @type {FrameRequestCallback[]} */
          const frames = [];
          vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
            frames.push(cb);
            return frames.length;
          });

          document.body.innerHTML = `<p id="live-prop" aria-live="polite"></p>`;
          const region = /** @type {HTMLElement} */ (document.getElementById("live-prop"));

          for (let i = 0; i < messages.length; i += 1) {
            announceInto(region, messages[i]);
            if (interleaveFrame && i < messages.length - 1) {
              if (hidden) {
                vi.advanceTimersByTime(0);
              } else {
                frames.shift()?.(0);
              }
            }
          }

          if (hidden) {
            while (vi.getTimerCount() > 0) {
              vi.advanceTimersToNextTimer();
              // No older message may ever appear once the last call started.
              for (let i = 0; i < messages.length - 1; i += 1) {
                expect(region.textContent).not.toBe(messages[i]);
              }
            }
          } else {
            while (frames.length > 0) {
              frames.shift()?.(0);
              // No older message may ever appear once the last call started.
              for (let i = 0; i < messages.length - 1; i += 1) {
                expect(region.textContent).not.toBe(messages[i]);
              }
            }
          }
          expect(region.textContent).toBe(messages.at(-1));
        } finally {
          vi.restoreAllMocks();
          vi.useRealTimers();
        }
      },
      { seed: "118ccab-live-announcer", runs: 30, label: "live-announcer-supersede" }
    );
  });

  it("f93ea23: Tactics Lab ignores repeated Pulse clicks while pulseExpiresAt !== null", () => {
    forall(
      (rng) => ({
        drill: rng.pick(["patrol", "hunt", "intercept"]),
        extraClicks: rng.int(1, 5)
      }),
      ({ drill, extraClicks }) => {
        document.body.innerHTML = `
          <h2 id="practice-tactics-title" tabindex="-1">Warden Tactics Lab</h2>
          <section id="practice-tactics">
            <p id="practice-tactics-intro"></p>
            <div id="practice-tactics-catalog"></div>
            <section id="practice-tactics-twists" hidden><div id="practice-tactics-twist-list"></div></section>
            <section id="practice-tactics-session" hidden>
              <p id="practice-tactics-progress"></p>
              <h3 id="practice-tactics-drill-title" tabindex="-1"></h3>
              <p id="practice-tactics-objective"></p>
              <p id="practice-tactics-rule"></p>
              <p id="practice-tactics-status"></p>
              <div id="practice-tactics-report"></div>
              <div>
                <button data-tactics-move="up" type="button">Up</button>
                <button data-tactics-move="left" type="button">Left</button>
                <button data-tactics-move="down" type="button">Down</button>
                <button data-tactics-move="right" type="button">Right</button>
                <button id="practice-tactics-pulse" type="button">Use Pulse</button>
              </div>
              <section id="practice-tactics-challenge" hidden>
                <p id="practice-tactics-question"></p>
                <div id="practice-tactics-choices"></div>
                <button id="practice-tactics-hint" type="button">Hint</button>
                <p id="practice-tactics-hint-copy"></p>
                <button id="practice-tactics-skip" type="button">Skip</button>
              </section>
              <button id="practice-tactics-restart" type="button">Restart</button>
              <button id="practice-tactics-back" type="button">Back</button>
            </section>
            <button id="practice-tactics-exit" type="button">Exit</button>
          </section>`;
        const view = createTacticsLabView({ onExit: () => {} });
        view.show();
        document.querySelector(`[data-tactics-drill='${drill}']`)?.dispatchEvent(
          new MouseEvent("click", { bubbles: true })
        );
        const pulseBtn = /** @type {HTMLButtonElement} */ (
          document.getElementById("practice-tactics-pulse")
        );
        pulseBtn.click();
        expect(pulseBtn.disabled).toBe(true);
        const progressAfterFirst = document.getElementById("practice-tactics-progress")?.textContent;
        for (let i = 0; i < extraClicks; i += 1) {
          pulseBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        }
        expect(document.getElementById("practice-tactics-progress")?.textContent).toBe(
          progressAfterFirst
        );
      },
      { seed: "f93ea23-tactics-pulse", runs: 16, label: "tactics-lab-pulse-guard" }
    );
  });

  it("06e580d & d7fdf66: tileFloor(dpr) guarantees >= 48 device px and >= 24 CSS px, and followOffset moves minimally", () => {
    forall(
      (rng) => ({
        dpr: rng.int(50, 400) / 100,
        start: rng.int(0, 600),
        length: rng.int(16, 64),
        current: rng.int(0, 500),
        view: rng.int(100, 600)
      }),
      ({ dpr, start, length, current, view }) => {
        const floor = tileFloor(dpr);
        expect(floor).toBeGreaterThanOrEqual(24);
        expect(floor * dpr).toBeGreaterThanOrEqual(48);
        expect(floor).toBe(Math.max(24, Math.ceil(48 / dpr)));

        const nextOffset = followOffset(start, length, current, view);
        if (length <= view) {
          expect(nextOffset).toBeGreaterThanOrEqual(0);
          expect(nextOffset).toBeLessThanOrEqual(start);
          expect(nextOffset + view).toBeGreaterThanOrEqual(start + length);
          const lower = Math.max(0, start + length - view);
          const nearest = Math.min(Math.max(current, lower), start);
          expect(Math.abs(nextOffset - current)).toBeLessThanOrEqual(
            Math.abs(nearest - current)
          );
        }
      },
      { seed: "06e580d-tile-floor", runs: 80, label: "tile-floor-and-follow" }
    );
  });

  it("67f9e3b & 8fd5e15: renderer destroy(), detached skip, explicit theme scheme guard, and passage=water vs wall=land", () => {
    seedBoardTokens();
    const waterColor = resolveBoardToken("--color-passage");
    const landColor = resolveBoardToken("--color-land");

    forall(
      (rng) => {
        const theme = rng.pick([null, "light", "dark", "unknown"]);
        const forced = rng.bool(0.5);
        const run = buildSeededRun(rng, rng.int(1, 5));
        return { theme, forced, run };
      },
      ({ theme, forced, run }) => {
        if (theme === null) {
          delete document.documentElement.dataset.theme;
        } else {
          document.documentElement.dataset.theme = theme;
        }
        /** @type {Record<string, () => void>} */
        const listeners = {};
        vi.spyOn(window, "matchMedia").mockImplementation((query) =>
          /** @type {MediaQueryList} */ (
            /** @type {unknown} */ ({
              matches: query.includes("forced-colors") ? forced : false,
              media: query,
              onchange: null,
              addListener: () => {},
              removeListener: () => {},
              addEventListener: (/** @type {string} */ _ev, /** @type {() => void} */ fn) => {
                listeners[query] = fn;
              },
              removeEventListener: (/** @type {string} */ _ev, /** @type {() => void} */ fn) => {
                if (listeners[query] === fn) delete listeners[query];
              },
              dispatchEvent: () => false
            })
          )
        );

        const { canvas, drawLog, setConnected, setRects, createLayer } = stubCanvas();
        const renderer = createCanvasRenderer(
          canvas,
          () => new Promise(() => {}),
          () => false,
          /** @type {any} */ (createLayer)
        );
        createdRenderers.push(renderer);

        renderer.render(run);
        // ADR 0052 (8fd5e15): passages (water) fill before walls (land) in one path.
        const waterOps = drawLog.filter((d) => d.op === "fill" && d.fillStyle === waterColor);
        const landOps = drawLog.filter((d) => d.op === "fill" && d.fillStyle === landColor);
        expect(waterOps.length).toBeGreaterThanOrEqual(1);
        expect(landOps.length).toBeGreaterThanOrEqual(1);
        expect(drawLog.indexOf(waterOps[0])).toBeLessThan(drawLog.indexOf(landOps[0]));

        // Detached or zero-rect canvas skips scheme repaint.
        drawLog.length = 0;
        setConnected(false);
        listeners["(prefers-contrast: more)"]?.();
        expect(drawLog.length).toBe(0);
        setConnected(true);
        setRects([]);
        listeners["(prefers-contrast: more)"]?.();
        expect(drawLog.length).toBe(0);
        setRects([{}]);

        // Scheme change skips when explicit light/dark and forced-colors is off.
        drawLog.length = 0;
        listeners["(prefers-color-scheme: dark)"]?.();
        const shouldSkip = (theme === "light" || theme === "dark") && !forced;
        expect(drawLog.length > 0).toBe(!shouldSkip);

        // destroy() prevents any future render or listener repaint.
        renderer.destroy();
        drawLog.length = 0;
        renderer.render(run);
        expect(drawLog.length).toBe(0);
        expect(Object.keys(listeners)).toHaveLength(0);
      },
      { seed: "67f9e3b-renderer", runs: 20, label: "renderer-lifecycle-and-water" }
    );
  });

  it("3607239: EchoAudio mute cancels pending async enable so audio stays muted", async () => {
    const rng = createRng("3607239-audio-race");
    for (let i = 0; i < 12; i += 1) {
      let resolveResume = /** @type {() => void} */ (() => {});
      const suspendSpy = vi.fn(async () => {});
      class FakeAudioContext {
        state = "suspended";
        currentTime = 0;
        destination = {};
        resume() {
          return new Promise((resolve) => {
            this.state = "running";
            resolveResume = () => resolve(undefined);
          });
        }
        suspend = suspendSpy;
        createOscillator() {
          return {
            type: "sine",
            frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
            detune: { setValueAtTime: () => {} },
            connect: () => {},
            start: () => {},
            stop: () => {},
            disconnect: () => {},
            onended: null
          };
        }
        createGain() {
          return {
            gain: { value: 0.012, setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
            connect: () => {},
            disconnect: () => {}
          };
        }
      }
      vi.stubGlobal("AudioContext", FakeAudioContext);

      const audio = new EchoAudio();
      const firstEnable = audio.enable(rng.bool(0.5));
      const mutePromise = audio.disable();
      resolveResume();
      const [enRes, disRes] = await Promise.all([firstEnable, mutePromise]);
      expect(enRes).toBe(false);
      expect(disRes).toBe(false);
      expect(audio.enabled).toBe(false);
      vi.unstubAllGlobals();
    }
  });
});
