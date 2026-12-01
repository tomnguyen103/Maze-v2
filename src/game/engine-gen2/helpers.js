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
 * @param {(EchoBridge | TideDoor)[]} shortcuts
 * @param {Position} position
 * @param {Position} wall
 */
export function openShortcutAcrossWall(shortcuts, position, wall) {
  for (const shortcut of shortcuts) {
    if (!shortcut.open) {
      continue;
    }
    const midpoint = {
      row: (shortcut.from.row + shortcut.to.row) / 2,
      col: (shortcut.from.col + shortcut.to.col) / 2
    };
    if (!samePosition(midpoint, wall)) {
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
  if (run.windways.length === 0) return false;
  const objectives = [
    run.gate,
    ...run.echoes.filter((echo) => !echo.collected)
  ];
  return !everyReachableTileReachesObjectives(
    run.labyrinth,
    run.explorer,
    objectives,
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
  const destinationsBySource = new Map(
    windways.map(({ source, destination, direction }) => [
      `${positionKey(source)}:${direction}`,
      destination
    ])
  );
  /** @type {Map<string, Position>} */
  const crossings = new Map();
  for (const { from, to } of shortcuts) {
    const wall = positionKey({
      row: (from.row + to.row) / 2,
      col: (from.col + to.col) / 2
    });
    crossings.set(`${positionKey(from)}>${wall}`, to);
    crossings.set(`${positionKey(to)}>${wall}`, from);
  }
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
      ? crossings.get(`${positionKey(position)}>${positionKey(target)}`)
      : undefined;
    if (crossing) {
      return crossing;
    }
    if (!isPassage(labyrinth, target)) {
      return undefined;
    }
    const destination = destinationsBySource.get(`${positionKey(target)}:${direction.name}`);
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

/**
 * Par (rule 11): the fewest Moves that collect each Echo from `mask` and reach the Gate.
 *
 * @param {GameRun} run
 * @param {number} mask
 */
export function findPar(run, mask) {
  const { labyrinth, echoes, gate, windways, echoBridges, tideDoors } = run;
  const tidePeriod = /** @type {number} */ (run.tidePeriod);
  const tideOffset = /** @type {number} */ (run.tideOffset);
  const seen = new Set();
  const queue = [{ row: 1, col: 1, mask, moves: 0 }];
  // Without Tide Doors the phase term is NaN for every state, so it never splits a key.
  for (const s of queue) {
    if (s.mask + 1 >> echoes.length && samePosition(s, gate)) return s.moves;
    const key = `${s.row},${s.col},${s.mask},${s.moves % (2 * tidePeriod)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const open = tidePhaseOpen(s.moves, tidePeriod, tideOffset);
    const shortcuts = /** @type {any} */ ([
      ...echoBridges.map((bridge) => ({ ...bridge, open: s.mask >> bridge.echoIndex & 1 })),
      ...tideDoors.map((door) => ({ ...door, open }))
    ]);
    for (const { row, col, name } of DIRECTIONS) {
      const target = { row: s.row + row, col: s.col + col };
      const shortcut = openShortcutAcrossWall(shortcuts, s, target);
      if (!shortcut && !isPassage(labyrinth, target)) continue;
      const next = shortcut?.destination ??
        windways.find((w) => w.direction === name && samePosition(w.source, target))?.destination ?? target;
      const echo = echoes.findIndex((e) => samePosition(e, next));
      queue.push({ ...next, mask: s.mask | (echo < 0 ? 0 : 1 << echo), moves: s.moves + 1 });
    }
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
 */
export function distancesFrom(labyrinth, start, shortcuts = [], reserved = new Set()) {
  const distances = new Map([[positionKey(start), 0]]);
  const queue = [start];

  for (let index = 0; index < queue.length; index += 1) {
    const current = queue[index];
    const distance = distances.get(positionKey(current)) ?? 0;
    for (const neighbor of passageNeighbors(labyrinth, current, shortcuts)) {
      const key = positionKey(neighbor);
      if (distances.has(key) || reserved.has(key)) {
        continue;
      }
      distances.set(key, distance + 1);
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
  const direct = DIRECTIONS.map((direction) => ({
    row: position.row + direction.row,
    col: position.col + direction.col
  })).filter((candidate) => isPassage(labyrinth, candidate));
  const shortcutNeighbors = shortcuts
    .filter((shortcut) => shortcut.open)
    .flatMap((shortcut) => {
      if (samePosition(shortcut.from, position)) {
        return [{ ...shortcut.to }];
      }
      if (samePosition(shortcut.to, position)) {
        return [{ ...shortcut.from }];
      }
      return [];
    });
  return [...direct, ...shortcutNeighbors];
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
  const { windways, tideDoors, signalBells } = rules.twistCounts;
  const expected = {
    echoes: config.echoCount,
    wardens: config.wardenCount,
    gateWardens: config.gateWarden && holdsQuestions(run) ? 1 : 0,
    windways: rules.twist === "windways" ? windways : 0,
    echoBridges: rules.twist === "echo-bridges" ? config.echoCount : 0,
    tideDoors: rules.twist === "tide-doors" ? tideDoors : 0,
    signalBells: rules.twist === "warden-bells" ? signalBells : 0
  };
  const actual = {
    echoes: echoes.length,
    wardens: run.wardens.length,
    gateWardens: run.gateWarden ? 1 : 0,
    windways: run.windways.length,
    echoBridges: run.echoBridges.length,
    tideDoors: run.tideDoors.length,
    signalBells: run.signalBells.length
  };
    return Object.keys(expected).every((name) => expected[/** @type {keyof typeof expected} */ (name)] === actual[/** @type {keyof typeof actual} */ (name)]);
}
