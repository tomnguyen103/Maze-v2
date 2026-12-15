/**
 * @typedef {import("./game-session.js").Position} Position
 * @typedef {import("./game-session.js").Shortcut} Shortcut
 * @typedef {import("./game-session.js").Windway} Windway
 * @typedef {import("./game-session.js").EchoBridge} EchoBridge
 * @typedef {import("./game-session.js").TideDoor} TideDoor
 * @typedef {import("./game-session.js").GameRun} GameRun
 */


export const DIRECTIONS = Object.freeze([
  Object.freeze({ name: "up", row: -1, col: 0 }),
  Object.freeze({ name: "right", row: 0, col: 1 }),
  Object.freeze({ name: "down", row: 1, col: 0 }),
  Object.freeze({ name: "left", row: 0, col: -1 })
]);

/**
 * Rule 8 (ADR 0075): the Pulse radius grows with the Labyrinth row count.
 *
 * @param {number} size
 */
export function pulseRadius(size) {
  return Math.floor(size / 2) - 1;
}

/**
 * @param {Position} position
 */
export function positionKey(position) {
  return `${position.row},${position.col}`;
}

/**
 * @param {Position} left
 * @param {Position} right
 */
export function samePosition(left, right) {
  return left.row === right.row && left.col === right.col;
}

/**
 * @param {number[][]} labyrinth
 * @param {Position} position
 */
export function isPassage(labyrinth, position) {
  return labyrinth[position.row]?.[position.col] === 1;
}

/**
 * @param {number[][]} labyrinth
 */
export function getOpenTiles(labyrinth) {
  const positions = [];
  for (let row = 0; row < labyrinth.length; row += 1) {
    for (let col = 0; col < labyrinth[row].length; col += 1) {
      if (labyrinth[row][col] === 1) {
        positions.push({ row, col });
      }
    }
  }
  return positions;
}

/**
 * Whether an action moved the Run forward. Both replay readers ask this, and
 * they used to answer it separately: the device-local viewer compared `moves`
 * for every movement action, while the server verifier compared `moves` for a
 * Move and a Pulse and fell back to object identity for everything else — so
 * the two disagreed about `ring-bell`. Object identity is not a statement
 * about the Run either way; a handler is free to return a fresh object that
 * changed nothing but the event message.
 *
 * @param {GameRun} previous
 * @param {GameRun} next
 * @param {{ type: string }} action
 * @returns {boolean}
 */
export function actionAdvancedRun(previous, next, action) {
  if (
    action.type === "move" ||
    action.type === "pulse" ||
    action.type === "ring-bell"
  ) {
    // These three spend a turn. A gen2 Pulse that adds no tile is refused with no Move (ADR 0075).
    // A gen2 bump into the sealed Gate adds no Move but starts the Challenge (ADR 0070).
    // Only that Challenge start counts: any other action without a Move is not logged.
    return next.moves === previous.moves + 1 || (next.status === "challenge" && previous.status !== "challenge");
  }
  // Challenge actions have no single field that always moves, so the engine's
  // own signal is that it built a new Run rather than returning the old one.
  return next !== previous;
}

/** The stored seed pattern of `db/migrations/0024` (VARCHAR 24). */
const STORED_SEED = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;

/**
 * Check a requested seed against the stored seed pattern (rule 12, N-18).
 *
 * The output is the input unchanged, or `""` when the input is empty, longer
 * than 24 characters, or outside the pattern. The function never cuts, never
 * folds case, and never replaces a character, so a seed that is accepted names
 * one Labyrinth on the client and on the server. Choosing a seed is the
 * caller's job.
 *
 * @param {unknown} seed
 * @returns {string} the seed, or `""` if the seed is refused
 */
export function normalizeSeed(seed) {
  return typeof seed === "string" && seed.length <= 24 && STORED_SEED.test(seed)
    ? seed
    : "";
}

/**
 * @param {(EchoBridge | TideDoor | Shortcut)[]} shortcuts
 * @param {Position} position
 * @param {Position} wall
 * @param {number} [mask]
 * @param {boolean} [open]
 */
export function openShortcutAcrossWall(shortcuts, position, wall, mask, open) {
  for (const shortcut of shortcuts) {
    const sc = /** @type {any} */ (shortcut);
    if (!(mask === undefined ? sc.open : sc.echoIndex >= 0 ? (mask >> sc.echoIndex) & 1 : open)) {
      continue;
    }
    if (sc.from.row + sc.to.row !== wall.row * 2 || sc.from.col + sc.to.col !== wall.col * 2) {
      continue;
    }
    if (samePosition(shortcut.from, position)) {
      return { shortcut, destination: shortcut.to };
    }
    if (samePosition(shortcut.to, position)) {
      return { shortcut, destination: shortcut.from };
    }
  }
  return undefined;
}

/**
 * True when the Run has a Windway that can carry the Explorer to a tile from
 * which an objective is out of reach. A generation 2 Run holds only the
 * current acceptor (ADR 0053), and its validator rejects a trapping Windway
 * (R-03), so this check answers false on a generated Run.
 *
 * @param {Pick<GameRun, "labyrinth" | "explorer" | "gate" | "echoes" | "windways">} run
 */
export function explorerCanBeTrapped(run) {
  return run.windways.length > 0 && !everyReachableTileReachesObjectives(
    run.labyrinth,
    run.explorer,
    [run.gate, ...run.echoes.filter((e) => !e.collected)],
    run.windways,
    []
  );
}

/**
 * The shared Objective Reachability check for Twist placement (ADR 0053). It accepts a
 * placement only when every tile that the Explorer can reach, with every
 * shortcut open, still reaches every objective through edges that are always
 * present. Shortcuts only add edges, so the check holds for each Echo mask and
 * Tide phase.
 * shortcut: the check ignores Echo mask and Tide phase, so it is conservative;
 * use the exact state oracle if it rejects too many placements.
 *
 * @param {number[][]} labyrinth
 * @param {Position} start
 * @param {Position[]} objectives
 * @param {Windway[]} windways
 * @param {Shortcut[]} shortcuts
 */
export function everyReachableTileReachesObjectives(
  labyrinth,
  start,
  objectives,
  windways,
  shortcuts
) {
  /**
   * @param {Position} position
   * @param {{ name: string, row: number, col: number }} direction
   * @param {boolean} withShortcuts
   * @returns {Position | undefined}
   */
  const step = (position, direction, withShortcuts) => {
    const target = {
      row: position.row + direction.row,
      col: position.col + direction.col
    };
    const crossing = withShortcuts
      ? openShortcutAcrossWall(shortcuts, position, target, ~0, true)?.destination
      : undefined;
    if (crossing) {
      return crossing;
    }
    if (!isPassage(labyrinth, target)) {
      return undefined;
    }
    const destination = windways.find((w) => w.direction === direction.name && samePosition(w.source, target))?.destination;
    if (!destination) {
      return target;
    }
    return isPassage(labyrinth, destination) ? destination : undefined;
  };

  /** @type {Map<string, Position[]>} */
  const predecessors = new Map();
  for (const tile of getOpenTiles(labyrinth)) {
    for (const direction of DIRECTIONS) {
      const next = step(tile, direction, false);
      if (!next) {
        continue;
      }
      const key = positionKey(next);
      const list = predecessors.get(key) ?? [];
      list.push(tile);
      predecessors.set(key, list);
    }
  }
  const reachesObjective = objectives.map((objective) => {
    const visited = new Set([positionKey(objective)]);
    const queue = [objective];
    for (let index = 0; index < queue.length; index += 1) {
      for (const previous of predecessors.get(positionKey(queue[index])) ?? []) {
        const key = positionKey(previous);
        if (!visited.has(key)) {
          visited.add(key);
          queue.push(previous);
        }
      }
    }
    return visited;
  });

  const visited = new Set([positionKey(start)]);
  const queue = [start];
  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const currentKey = positionKey(current);
    if (!reachesObjective.every((reachable) => reachable.has(currentKey))) {
      return false;
    }
    for (const direction of DIRECTIONS) {
      const next = step(current, direction, true);
      if (!next) {
        continue;
      }
      const key = positionKey(next);
      if (!visited.has(key)) {
        visited.add(key);
        queue.push(next);
      }
    }
  }
  return true;
}

/**
 * Rule 7 (ADR 0070): the Tide phase is a pure function of the Move count.
 *
 * @param {number} moves
 * @param {number} period
 * @param {number} offset
 */
export function tidePhaseOpen(moves, period, offset) {
  return Math.floor((moves + offset) / period) % 2 === 0;
}

let parSeen = new Int32Array(0);
let parQ = new Int32Array(0);
let parGen = 0;

/**
 * Par (rule 11): the fewest Moves that collect each Echo from `mask` and reach the Gate.
 *
 * @param {GameRun} run
 * @param {number} mask
 */
export function findPar(run, mask) {
  const { labyrinth, echoes, gate, windways, echoBridges, tideDoors, tidePeriod, tideOffset } = run;
  const cols = labyrinth[0]?.length || 0;
  const area = labyrinth.length * cols;
  if (labyrinth[gate.row]?.[gate.col] === undefined) return Infinity;
  const ec = echoes.length;
  const em = (1 << ec) - 1;
  const gi = gate.row * cols + gate.col;
  const ea = new Int32Array(area);
  for (let i = 0; i < ec; i += 1) {
    const e = echoes[i];
    const ei = e.row * cols + e.col;
    if (labyrinth[e.row]?.[e.col] === undefined || ea[ei]) {
      if (!(mask & (1 << i))) return Infinity;
    } else ea[ei] = 1 << i;
  }
  const tp = /** @type {number} */ (tidePeriod);
  const to = /** @type {number} */ (tideOffset);
  const np = tideDoors.length && tp > 0 && tp < 1e9 ? 2 * tp : 1;
  const tot = (area << ec) * np;
  if (tot > parSeen.length) {
    const next = new Int32Array(tot);
    parQ = new Int32Array(tot);
    parSeen = next;
  }
  const gen = ++parGen;
  /** @type {(EchoBridge | TideDoor)[]} */
  const scs = [...echoBridges, ...tideDoors];
  parSeen[(parQ[0] = ((cols + 1) << ec) | (mask & em)) * np] = gen;
  let head = 0;
  let tail = 1;
  let moves = 0;
  let levelEnd = 1;
  while (head < tail) {
    const open = np > 1 && tidePhaseOpen(moves, tp, to);
    const nextPhase = (moves + 1) % np;
    while (head < levelEnd) {
      const im = parQ[head++];
      const idx = im >>> ec;
      const m = im & em;
      if (idx === gi && m === em) return moves;
      const r = (idx / cols) | 0;
      const c = idx - r * cols;
      for (const d of DIRECTIONS) {
        const nr = r + d.row;
        const nc = c + d.col;
        /** @type {number} */
        let ni;
        if (labyrinth[nr]?.[nc] !== 1) {
          const sc = scs.length ? openShortcutAcrossWall(scs, { row: r, col: c }, { row: nr, col: nc }, m, open) : undefined;
          if (!sc) continue;
          ni = sc.destination.row * cols + sc.destination.col;
        } else {
          const w = windways.find((x) => x.direction === d.name && x.source.row === nr && x.source.col === nc);
          if (w) {
            if (!isPassage(labyrinth, w.destination)) continue;
            ni = w.destination.row * cols + w.destination.col;
          } else ni = nr * cols + nc;
        }
        const nim = (ni << ec) | m | ea[ni];
        const ns = nim * np + nextPhase;
        if (parSeen[ns] !== gen) {
          parSeen[ns] = gen;
          parQ[tail++] = nim;
        }
      }
    }
    moves += 1;
    levelEnd = tail;
  }
  return Infinity;
}

/**
 * Breadth-first distances. A reserved tile is never entered; the start tile is exempt (N-27).
 *
 * @param {number[][]} labyrinth
 * @param {Position} start
 * @param {(EchoBridge | TideDoor)[]} [shortcuts]
 * @param {Set<string>} [reserved]
 * @param {number} [limit] Include tiles at most this many steps from the start.
 */
export function distancesFrom(labyrinth, start, shortcuts = [], reserved = new Set(), limit = Infinity) {
  const distances = new Map([[positionKey(start), 0]]);
  const queue = [start];
  const d = [0];
  for (let index = 0; index < queue.length; index += 1) {
    const distance = d[index] + 1;
    if (distance > limit) break;
    for (const neighbor of passageNeighbors(labyrinth, queue[index], shortcuts)) {
      const key = positionKey(neighbor);
      if (distances.has(key) || reserved.has(key)) continue;
      distances.set(key, distance);
      d.push(distance);
      queue.push(neighbor);
    }
  }
  return distances;
}

/**
 * @param {number[][]} labyrinth
 * @param {Position} position
 * @param {(EchoBridge | TideDoor)[]} [shortcuts]
 */
export function passageNeighbors(labyrinth, position, shortcuts = []) {
  const out = [];
  for (const d of DIRECTIONS) {
    const p = { row: position.row + d.row, col: position.col + d.col };
    if (isPassage(labyrinth, p)) out.push(p);
  }
  for (const sc of shortcuts) {
    if (!sc.open) continue;
    if (samePosition(sc.from, position)) out.push({ ...sc.to });
    else if (samePosition(sc.to, position)) out.push({ ...sc.from });
  }
  return out;
}

/**
 * Rule 10 (ADR 0076): only a Run with a Twist holds Questions. Classic Rules and Daily hold none.
 * Rule 13 (ADR 0077): a tutorial or drill row sets the Question flag and holds Questions too.
 *
 * @param {{ rules: { twist: string, questions?: true } }} run
 */
export const holdsQuestions = (run) => run.rules.twist !== "none" || run.rules.questions === true;

/**
 * Rule 11 (ADR 0076): the escape score. A Run that does not escape scores 0.
 *
 * @param {number} vitality
 * @param {number} moves
 * @param {number} par
 */
export const escapeScore = (vitality, moves, par) => Math.max(500, 1000 + 100 * vitality - 10 * Math.max(0, moves - par));

/**
 * R-30: the Run holds exactly the counts of its config row.
 *
 * @param {GameRun} run
 */
export function countsMatch(run) {
  const { echoes, rules, config } = run;
  const { twist, twistCounts: c } = rules;
  return (
    echoes.length === config.echoCount &&
    run.wardens.length === config.wardenCount &&
    !run.gateWarden === !(config.gateWarden && holdsQuestions(run)) &&
    run.windways.length === (twist === "windways" ? c.windways : 0) &&
    run.echoBridges.length === (twist === "echo-bridges" ? config.echoCount : 0) &&
    run.tideDoors.length === (twist === "tide-doors" ? c.tideDoors : 0) &&
    run.signalBells.length === (twist === "warden-bells" ? c.signalBells : 0)
  );
}
