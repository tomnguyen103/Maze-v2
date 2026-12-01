import { everyReachableTileReachesObjectives, findPar } from "./helpers.js";

/** @typedef {import("./game-session.js").GameRun} GameRun */

// Rule 12 bands (ADR 0071). Par is a share of the Labyrinth area (size squared). The loop band is one value, floor(area / 40).
const PAR_MIN = 0.15;
const PAR_MAX = 0.39;
const ROUTE_SHARE = 0.1;

/**
 * The generation 2 Labyrinth validator (N-19). It reads a built Run and
 * returns the id of each rule that the Run breaks. An empty list means the
 * seed is valid. A failed seed retries with a derived seed (generator.js).
 *
 * R-01 and R-02: the Explorer reaches each Echo and the Gate on the base
 * Labyrinth. R-03 and R-21: every tile that the Explorer reaches with the
 * Windways and shortcuts of the Run still reaches each objective; a Bridge or
 * Tide Door Run reports R-21. R-30: the Run holds exactly the counts of its
 * config row. Until E6 makes the Gate Warden extra, a row with a Gate Warden
 * and 0 Wardens holds no Gate Warden, and the count rule expects that.
 * N-01: par lies inside the par band. N-16: the loop count lies inside the
 * loop band. N-17: the Echo tour is longer than the direct route by the route
 * share. The bands come from ADR 0071. A fallback Run is never validated.
 *
 * @param {GameRun} run
 * @returns {string[]}
 */
export function validateRun(run) {
  const { labyrinth, explorer, gate, echoes, rules, config } = run;
  const failures = [];
  const reaches = (/** @type {import("./game-session.js").Position} */ target) =>
    everyReachableTileReachesObjectives(labyrinth, explorer, [target], [], []);
  if (!echoes.every(reaches)) {
    failures.push("R-01");
  }
  if (!reaches(gate)) {
    failures.push("R-02");
  }
  const shortcuts = [...run.echoBridges, ...run.tideDoors];
  if (!everyReachableTileReachesObjectives(labyrinth, explorer, [gate, ...echoes], run.windways, shortcuts)) {
    failures.push(rules.twist === "echo-bridges" || rules.twist === "tide-doors" ? "R-21" : "R-03");
  }
  const wardens = run.wardens.length + (run.gateWarden ? 1 : 0);
  const { windways, tideDoors, signalBells } = rules.twistCounts;
  const expected = {
    echoes: config.echoCount,
    wardens: config.wardenCount,
    windways: rules.twist === "windways" ? windways : 0,
    echoBridges: rules.twist === "echo-bridges" ? config.echoCount : 0,
    tideDoors: rules.twist === "tide-doors" ? tideDoors : 0,
    signalBells: rules.twist === "warden-bells" ? signalBells : 0
  };
  const actual = {
    echoes: echoes.length,
    wardens,
    windways: run.windways.length,
    echoBridges: run.echoBridges.length,
    tideDoors: run.tideDoors.length,
    signalBells: run.signalBells.length
  };
  if (Object.keys(expected).some((name) => expected[/** @type {keyof typeof expected} */ (name)] !== actual[/** @type {keyof typeof actual} */ (name)])) {
    failures.push("R-30");
  }
  // Rule 12 bands of ADR 0071, as shares of the area. A fallback Run never reaches this check.
  const area = config.size ** 2;
  const par = findPar(run, 0);
  if (par < PAR_MIN * area || par > PAR_MAX * area) failures.push("N-01");
  // A perfect maze holds (size - 1)^2 / 2 - 1 open tiles; each extra open tile is one loop.
  if (labyrinth.flat().reduce((sum, tile) => sum + tile) !== (area / 40 | 0) + (config.size - 1) ** 2 / 2 - 1) failures.push("N-16");
  // A Run with no Echo has no route share, so N-17 does not apply to it.
  if (echoes.length && par <= findPar(run, (1 << echoes.length) - 1) * (1 + ROUTE_SHARE)) failures.push("N-17");
  return failures;
}
