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
    // These three spend a turn. Nothing else about the Run is required to
    // change — a Pulse into already-revealed Fog is still a legal action.
    // A gen2 bump into the sealed Gate adds no Move but starts the Challenge (ADR 0070).
    // Only that Challenge start counts: any other action without a Move is not logged.
    return next.moves === previous.moves + 1 || (next.status === "challenge" && previous.status !== "challenge");
  }
  // Challenge actions have no single field that always moves, so the engine's
  // own signal is that it built a new Run rather than returning the old one.
  return next !== previous;
}

/**
 * Reduce a requested seed to the canonical form the Labyrinth generator reads.
 *
 * Returns `""` when nothing usable survives. It used to substitute a clock
 * reading instead, which meant a Run whose seed came from a malformed link
 * silently generated a different Labyrinth from the one the link named, and it
 * put a hidden clock read inside the deterministic core. Choosing a seed is a
 * caller's job now.
 *
 * @param {string} seed
 * @returns {string} the canonical seed, or `""` if the input carried none
 */
export function normalizeSeed(seed) {
  return String(seed ?? "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
}

/**
 * The seed of a shared link, in the stored seed form that each engine generation accepts.
 * A cleaned value that is still outside the form, such as `A--B`, gives null.
 *
 * @param {string | null} raw
 * @returns {string | null}
 */
export function linkSeed(raw) {
  return /^[A-Z0-9]+(?:-[A-Z0-9]+)*$/.exec(normalizeSeed(raw ?? ""))?.[0] ?? null;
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
 * which an objective is out of reach. Only a windways-v1 Run can be so
 * (ADR 0053), and Active Run Recovery and Restart use it to leave such a Run.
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
    windways.map(({ source, destination }) => [
      positionKey(source),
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
   * @param {{ row: number, col: number }} direction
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
    const destination = destinationsBySource.get(positionKey(target));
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
