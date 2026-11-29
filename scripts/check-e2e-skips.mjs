import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Counts skipped tests in a Playwright JSON report, falling back from top-level
 * stats to recursive suite traversal when stats are absent.
 *
 * @param {unknown} report
 * @returns {number}
 */
export function countPlaywrightSkips(report) {
  if (!report || typeof report !== "object") {
    throw new Error("Playwright JSON report is missing or invalid.");
  }
  const record = /** @type {Record<string, unknown>} */ (report);
  const stats = record.stats;
  if (
    stats &&
    typeof stats === "object" &&
    typeof (/** @type {Record<string, unknown>} */ (stats).skipped) === "number"
  ) {
    return /** @type {number} */ (
      /** @type {Record<string, unknown>} */ (stats).skipped
    );
  }
  let skipped = 0;
  /** @param {unknown[]} suites */
  const walk = (suites) => {
    for (const suite of suites) {
      if (!suite || typeof suite !== "object") continue;
      const entry = /** @type {Record<string, unknown>} */ (suite);
      if (Array.isArray(entry.specs)) {
        for (const spec of entry.specs) {
          if (!spec || typeof spec !== "object") continue;
          const tests = /** @type {Record<string, unknown>} */ (spec).tests;
          if (!Array.isArray(tests)) continue;
          for (const testItem of tests) {
            if (!testItem || typeof testItem !== "object") continue;
            const results = /** @type {Record<string, unknown>} */ (testItem)
              .results;
            const last = Array.isArray(results) ? results.at(-1) : null;
            if (
              last &&
              typeof last === "object" &&
              /** @type {Record<string, unknown>} */ (last).status === "skipped"
            ) {
              skipped += 1;
            }
          }
        }
      }
      if (Array.isArray(entry.suites)) {
        walk(entry.suites);
      }
    }
  };
  walk(Array.isArray(record.suites) ? record.suites : []);
  return skipped;
}

/**
 * Verifies the Playwright JSON report skip total matches the pinned count.
 *
 * @param {{ reportPath?: string, pinPath?: string }} [options]
 */
export async function checkE2eSkips({
  reportPath = process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ||
    resolve(process.cwd(), "test-results/e2e-report.json"),
  pinPath = resolve(process.cwd(), "scripts/e2e-skip-count.json")
} = {}) {
  const [reportRaw, pinRaw] = await Promise.all([
    readFile(reportPath, "utf8"),
    readFile(pinPath, "utf8")
  ]);
  const actual = countPlaywrightSkips(JSON.parse(reportRaw));
  const pin = /** @type {{ skipped?: unknown }} */ (JSON.parse(pinRaw));
  if (typeof pin.skipped !== "number" || !Number.isInteger(pin.skipped)) {
    throw new Error(`Invalid skip pin in ${pinPath}.`);
  }
  if (actual !== pin.skipped) {
    throw new Error(
      `E2E skip count changed: expected ${pin.skipped}, got ${actual}. Update scripts/e2e-skip-count.json only if intentional.`
    );
  }
  return { actual, expected: pin.skipped };
}

const isEntrypoint =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const result = await checkE2eSkips();
  console.log(
    `E2E skip count matched pin: ${result.actual} skipped.`
  );
}
