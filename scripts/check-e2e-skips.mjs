import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const CONDITIONAL_CLERK_SKIP_RE =
  /^Clerk (?:is not configured|could not initialize|UI could not load|account creation UI could not load)/;
export const MAX_CONDITIONAL_CLERK_SKIPS = 2;

/**
 * Checks whether a skipped Playwright test carries a conditional Clerk skip annotation.
 *
 * @param {Record<string, unknown>} testItem
 * @param {Record<string, unknown>} result
 * @returns {boolean}
 */
function isConditionalClerkSkip(testItem, result) {
  const annotations = [
    ...(Array.isArray(result.annotations) ? result.annotations : []),
    ...(Array.isArray(testItem.annotations) ? testItem.annotations : [])
  ];
  return annotations.some((entry) => {
    if (!entry || typeof entry !== "object") return false;
    const annotation = /** @type {Record<string, unknown>} */ (entry);
    const type = annotation.type;
    const description = annotation.description;
    return (
      (type === undefined || type === "skip") &&
      typeof description === "string" &&
      CONDITIONAL_CLERK_SKIP_RE.test(description)
    );
  });
}

/**
 * Counts skipped tests in a Playwright JSON report, separating conditional
 * Clerk browser-configuration skips from deterministic pinned skips.
 *
 * @param {unknown} report
 * @returns {{ total: number, pinnedSkips: number, conditionalClerkSkips: number }}
 */
export function countPlaywrightSkips(report) {
  if (!report || typeof report !== "object") {
    throw new Error("Playwright JSON report is missing or invalid.");
  }
  const record = /** @type {Record<string, unknown>} */ (report);
  if (!Array.isArray(record.suites)) {
    const stats = record.stats;
    if (
      stats &&
      typeof stats === "object" &&
      typeof (/** @type {Record<string, unknown>} */ (stats).skipped) ===
        "number"
    ) {
      const total = /** @type {number} */ (
        /** @type {Record<string, unknown>} */ (stats).skipped
      );
      return { total, pinnedSkips: total, conditionalClerkSkips: 0 };
    }
    throw new Error("Playwright JSON report is missing suite skip details.");
  }

  let total = 0;
  let conditionalClerkSkips = 0;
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
            const testRecord = /** @type {Record<string, unknown>} */ (testItem);
            const results = testRecord.results;
            const last = Array.isArray(results) ? results.at(-1) : null;
            if (
              last &&
              typeof last === "object" &&
              /** @type {Record<string, unknown>} */ (last).status === "skipped"
            ) {
              total += 1;
              if (
                isConditionalClerkSkip(
                  testRecord,
                  /** @type {Record<string, unknown>} */ (last)
                )
              ) {
                conditionalClerkSkips += 1;
              }
            }
          }
        }
      }
      if (Array.isArray(entry.suites)) {
        walk(entry.suites);
      }
    }
  };
  walk(record.suites);
  return {
    total,
    pinnedSkips: total - conditionalClerkSkips,
    conditionalClerkSkips
  };
}

/**
 * Verifies the Playwright JSON report skip breakdown matches the pinned count
 * and allows at most two conditional Clerk browser skips.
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
  const counts = countPlaywrightSkips(JSON.parse(reportRaw));
  const pin = /** @type {{ skipped?: unknown }} */ (JSON.parse(pinRaw));
  if (typeof pin.skipped !== "number" || !Number.isInteger(pin.skipped)) {
    throw new Error(`Invalid skip pin in ${pinPath}.`);
  }
  if (counts.conditionalClerkSkips > MAX_CONDITIONAL_CLERK_SKIPS) {
    throw new Error(
      `E2E conditional Clerk skip count exceeded ${MAX_CONDITIONAL_CLERK_SKIPS}: got ${counts.conditionalClerkSkips}.`
    );
  }
  if (counts.pinnedSkips !== pin.skipped) {
    throw new Error(
      `E2E skip count changed: expected ${pin.skipped} pinned, got ${counts.pinnedSkips} pinned (${counts.conditionalClerkSkips} Clerk conditional). Update scripts/e2e-skip-count.json only if intentional.`
    );
  }
  return {
    actual: counts.total,
    pinnedSkips: counts.pinnedSkips,
    conditionalClerkSkips: counts.conditionalClerkSkips,
    expected: pin.skipped
  };
}

const isEntrypoint =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  const result = await checkE2eSkips();
  console.log(
    `E2E skip count matched pin: ${result.pinnedSkips} pinned, ${result.conditionalClerkSkips} Clerk conditional.`
  );
}
