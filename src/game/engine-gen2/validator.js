import { everyReachableTileReachesObjectives } from "./helpers.js";

/** @typedef {import("./game-session.js").GameRun} GameRun */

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
  return failures;
}
