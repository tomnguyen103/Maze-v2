import { relative } from "node:path";
import { stripVTControlCharacters } from "node:util";

const WORKER_LOSS_PATTERN = /worker exited unexpectedly/i;

/**
 * @param {string} output
 */
export function containsWorkerLoss(output) {
  return WORKER_LOSS_PATTERN.test(stripVTControlCharacters(output));
}

/**
 * Keep `npm test` as an unfilterable full-suite gate. Focused development runs
 * use `npm run test:focused -- <file or filter>` instead.
 *
 * @param {string[]} args
 */
export function assertCanonicalGateArgs(args) {
  if (args.length > 0) {
    throw new Error(
      "The canonical Vitest gate does not accept filters or overrides. Use `npm run test:focused -- <file or filter>` for a focused run."
    );
  }
}

/**
 * @typedef {Object} VitestSummary
 * @property {number} testFiles
 * @property {number} tests
 * @property {number} passed
 * @property {number} failed
 * @property {number} skipped
 */

/**
 * Parse the stable summary emitted by Vitest's dot reporter.
 *
 * @param {string} output
 * @returns {VitestSummary}
 */
export function parseVitestSummary(output) {
  const files = parseSummaryLine(output, "Test Files");
  const tests = parseSummaryLine(output, "Tests");
  if (!files || !tests) {
    throw new Error("Vitest did not emit a complete test summary.");
  }
  return {
    testFiles: files.total,
    tests: tests.total,
    passed: tests.passed,
    failed: tests.failed,
    skipped: tests.skipped
  };
}

/**
 * @typedef {Object} VitestReport The fields of Vitest's JSON reporter that the gate reads.
 * @property {number} numTotalTests
 * @property {number} numPassedTests
 * @property {number} numFailedTests
 * @property {number} numPendingTests
 * @property {number} [numTodoTests]
 * @property {Array<{ name: string, assertionResults: Array<{ fullName: string, status: string }> }>} testResults
 */

/**
 * Read the counts from Vitest's JSON report, the structured oracle of the gate.
 *
 * @param {VitestReport | null | undefined} report
 * @returns {VitestSummary}
 */
export function summarizeReport(report) {
  if (
    !report ||
    !Array.isArray(report.testResults) ||
    typeof report.numTotalTests !== "number"
  ) {
    throw new Error("Vitest did not emit a complete test report.");
  }
  return {
    testFiles: report.testResults.length,
    tests: report.numTotalTests,
    passed: report.numPassedTests,
    failed: report.numFailedTests,
    skipped: report.numPendingTests + (report.numTodoTests ?? 0)
  };
}

const SKIPPED_STATUSES = new Set(["skipped", "pending", "todo", "disabled"]);
/** A database or object-store lane file: its tests run only on an armed lane. */
const LANE_FILE_SUFFIX = ".integration.test.js";

/**
 * One line per test, `<file> > <full name>`, sorted by code unit. A test that
 * did not run carries the ` [skip]` mark.
 *
 * @param {VitestReport} report
 * @param {string} rootDirectory
 * @returns {string[]}
 */
export function identityLines(report, rootDirectory) {
  /** @type {string[]} */
  const lines = [];
  for (const file of report.testResults) {
    const path = relative(rootDirectory, file.name).replaceAll("\\", "/");
    for (const test of file.assertionResults) {
      const mark = SKIPPED_STATUSES.has(test.status)
        ? " [skip]"
        : test.status === "passed"
          ? ""
          : ` [${test.status}]`;
      lines.push(`${path} > ${test.fullName.replace(/\r?\n/g, " ")}${mark}`);
    }
  }
  return lines.sort();
}

/**
 * On an armed lane the lane files execute tests the list marks skipped, so the
 * mark of a lane-file line is dropped before the compare.
 *
 * @param {string[]} lines
 * @param {boolean} armed
 */
export function normalizeIdentity(lines, armed) {
  if (!armed) return lines;
  return lines
    .map((line) =>
      line.includes(`${LANE_FILE_SUFFIX} > `) ? line.replace(/ \[skip\]$/, "") : line
    )
    .sort();
}

/**
 * The skipped count an armed lane must report: every skip outside the lane files.
 *
 * @param {string[]} lines
 */
export function armedSkippedCount(lines) {
  return lines.filter(
    (line) => line.endsWith(" [skip]") && !line.includes(`${LANE_FILE_SUFFIX} > `)
  ).length;
}

const IDENTITY_DIFF_LIMIT = 40;

/**
 * Fail when the run's tests differ from the committed identity list. A rename
 * keeps every count equal, which the count pin cannot see.
 *
 * @param {{ actual: string[], expected: string[], armed?: boolean }} input
 */
export function assertTestIdentity({ actual, expected, armed = false }) {
  /** @type {Map<string, number>} */
  const balance = new Map();
  for (const line of normalizeIdentity(expected, armed)) {
    balance.set(line, (balance.get(line) ?? 0) + 1);
  }
  for (const line of normalizeIdentity(actual, armed)) {
    balance.set(line, (balance.get(line) ?? 0) - 1);
  }
  /** @type {string[]} */
  const removed = [];
  /** @type {string[]} */
  const added = [];
  for (const [line, count] of balance) {
    for (let i = 0; i < Math.abs(count); i += 1) {
      (count > 0 ? removed : added).push(line);
    }
  }
  if (removed.length === 0 && added.length === 0) return;
  /** @param {string} sign @param {string[]} lines */
  const show = (sign, lines) => [
    ...lines.sort().slice(0, IDENTITY_DIFF_LIMIT).map((line) => `${sign} ${line}`),
    ...(lines.length > IDENTITY_DIFF_LIMIT
      ? [`${sign} ... ${lines.length - IDENTITY_DIFF_LIMIT} more`]
      : [])
  ];
  throw new Error(
    `The test identity list differs from the run (${removed.length} removed, ${added.length} added). Run \`npm run test:identity\` to regenerate it after a deliberate change.\n${[
      ...show("-", removed),
      ...show("+", added)
    ].join("\n")}`
  );
}

/**
 * @param {string} output
 * @param {string} label
 */
function parseSummaryLine(output, label) {
  // Vitest writes `<label>  N passed | M skipped (T)`. The total is read from
  // the last `(T)` on the line rather than from end-of-line: anything the
  // child appends after the counts — a stderr fragment landing mid-line, a
  // trailing reporter glyph — used to hide the line from this parser and fail
  // the gate on a green run.
  const lines = stripVTControlCharacters(output)
    .split(/\r?\n/)
    .filter(
      (candidate) =>
        candidate.trim().startsWith(label) && /\(\d+\)/.test(candidate)
    );
  const line = lines.at(-1);
  if (!line) return null;
  const total = line.match(/\((\d+)\)(?![\s\S]*\(\d+\))/)?.[1];
  if (!total) return null;
  return {
    total: Number(total),
    passed: Number(line.match(/(\d+) passed/)?.[1] ?? 0),
    failed: Number(line.match(/(\d+) failed/)?.[1] ?? 0),
    skipped: Number(line.match(/(\d+) skipped/)?.[1] ?? 0)
  };
}

/**
 * @param {{ summary: VitestSummary, output: string, stderr?: string, expected: { testFiles: number, tests: number, skipped?: number }, workerLossDetected?: boolean }} input
 */
export function assertVitestGate({
  summary,
  output,
  stderr = "",
  expected,
  workerLossDetected = false
}) {
  if (
    workerLossDetected ||
    containsWorkerLoss(output) ||
    containsWorkerLoss(stderr)
  ) {
    throw new Error(
      "Vitest Worker exited unexpectedly; the test gate cannot trust this run."
    );
  }

  if (summary.failed !== 0) {
    throw new Error(`Vitest reported ${summary.failed} failed tests.`);
  }

  if (summary.testFiles !== expected.testFiles) {
    throw new Error(
      `Vitest expected ${expected.testFiles} test files, received ${summary.testFiles}.`
    );
  }

  if (summary.tests !== expected.tests) {
    throw new Error(
      `Vitest expected ${expected.tests} tests, received ${summary.tests}.`
    );
  }

  // The pin is a number in every configuration. An armed integration lane
  // passes its own strict number, so one more skip fails there too. A missing
  // pin is the hole this check closes: a green run once printed "gate passed"
  // while 18 tests never executed.
  if (typeof expected.skipped !== "number") {
    throw new Error(
      "The test-count manifest must pin `skipped`. Without it a run can move tests from executed to skipped and still report a passing gate."
    );
  }

  if (summary.skipped !== expected.skipped) {
    throw new Error(
      `Vitest expected ${expected.skipped} skipped tests, received ${summary.skipped}.`
    );
  }

  const accountedTests = summary.passed + summary.failed + summary.skipped;
  if (accountedTests !== summary.tests) {
    throw new Error(
      `Vitest reported ${summary.tests} total tests but accounted for ${accountedTests} (passed ${summary.passed}, failed ${summary.failed}, skipped ${summary.skipped}).`
    );
  }

  return {
    testFiles: summary.testFiles,
    tests: summary.tests,
    passed: summary.passed,
    skipped: summary.skipped
  };
}
