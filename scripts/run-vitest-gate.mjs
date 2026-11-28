import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertCanonicalGateArgs,
  assertTestIdentity,
  assertVitestGate,
  containsWorkerLoss,
  expectedSkips,
  identityLines,
  integrationLanesArmed,
  summarizeReport
} from "./vitest-gate.mjs";

export const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const countPath = join(root, "scripts", "vitest-test-count.json");
export const identityPath = join(root, "scripts", "vitest-test-identity.txt");
const vitestPath = join(root, "node_modules", "vitest", "vitest.mjs");
const OUTPUT_TAIL_LIMIT = 1024 * 1024;
const WORKER_LOSS_SCAN_TAIL = 128;
/**
 * Windows STATUS_STACK_BUFFER_OVERRUN (0xC0000409), the native Vitest crash.
 * Workaround: the evidence points to Node 24.15.0's `fetch` on Windows, so the
 * gate retries this code. The removal rule (2 conditions) is in
 * docs/solutions/testing/gate-summary-parsed-from-merged-streams.md.
 */
export const NATIVE_CRASH_EXIT_CODE = 3221226505;
const MAX_ATTEMPTS = 3;

/** The local Node range the unit gate supports: `>=22.23 <27`. */
export const NODE_RANGE = { min: [22, 23, 0], maxMajorExclusive: 27 };
const NODE_RANGE_TEXT = `>=${NODE_RANGE.min[0]}.${NODE_RANGE.min[1]} <${NODE_RANGE.maxMajorExclusive}`;

/**
 * Stop with a message that names the range when the Node version is outside it.
 *
 * @param {string} version A `major.minor.patch` string, as in `process.versions.node`.
 */
export function assertNodeRange(version) {
  const parts = version.split(".").map(Number);
  const [major, minor, patch] = [parts[0] ?? NaN, parts[1] ?? 0, parts[2] ?? 0];
  const [minMajor, minMinor, minPatch] = NODE_RANGE.min;
  const atLeastMin =
    major > minMajor ||
    (major === minMajor &&
      (minor > minMinor || (minor === minMinor && patch >= minPatch)));
  if (!atLeastMin || major >= NODE_RANGE.maxMajorExclusive) {
    throw new Error(
      `Node ${version} is outside the supported range ${NODE_RANGE_TEXT}.`
    );
  }
}

/**
 * @typedef {Object} ChildProcessLike
 * @property {{ on: (event: string, listener: (chunk: Buffer) => void) => void }} stdout
 * @property {{ on: (event: string, listener: (chunk: Buffer) => void) => void }} stderr
 * @property {(event: string, listener: (...args: any[]) => void) => void} once
 */

/** @typedef {(executable: string, args: string[], options: object) => ChildProcessLike} SpawnProcess */

/**
 * Run the canonical full Vitest suite and retain enough adjacent output to
 * detect worker-loss markers split across child-process data events.
 *
 * @param {{
 *   spawnProcess?: SpawnProcess,
 *   executable?: string,
 *   vitestExecutable?: string,
 *   rootDirectory?: string,
 *   writeStdout?: (chunk: Buffer) => void,
 *   writeStderr?: (chunk: Buffer) => void
 * }} options
 * @returns {Promise<{
 *   code: number | null,
 *   signal: string | null,
 *   output: string,
 *   stderr: string,
 *   workerLossDetected: boolean,
 *   report: import("./vitest-gate.mjs").VitestReport | null
 * }>} `report` is Vitest's JSON report, or null when the child wrote none.
 * `output` is stdout alone, kept for the worker-loss scan.
 */
export async function runVitest({
  spawnProcess = spawn,
  executable = process.execPath,
  vitestExecutable = vitestPath,
  rootDirectory = root,
  writeStdout = (chunk) => process.stdout.write(chunk),
  writeStderr = (chunk) => process.stderr.write(chunk)
} = {}) {
  const reportDirectory = await mkdtemp(join(tmpdir(), "vitest-gate-"));
  const reportPath = join(reportDirectory, "report.json");
  try {
    const run = await runChild();
    return { ...run, report: await readReport(reportPath) };
  } finally {
    try {
      await rm(reportDirectory, { recursive: true, force: true });
    } catch (error) {
      // A failed cleanup must not replace the run result or the run's error.
      console.error(
        `Vitest gate could not remove ${reportDirectory}: ${/** @type {Error} */ (error).message}`
      );
    }
  }

  /** @returns {Promise<{ code: number | null, signal: string | null, output: string, stderr: string, workerLossDetected: boolean }>} */
  function runChild() {
    return new Promise((resolveRun, rejectRun) => {
      /** @type {NodeJS.ProcessEnv} */
      const childEnv = { ...process.env, FORCE_COLOR: "0" };
      delete childEnv.NO_COLOR;
      // An inherited --inspect or --require would change the run the gate measures.
      delete childEnv.NODE_OPTIONS;
      const child = spawnProcess(
        executable,
        [
          vitestExecutable,
          "run",
          "--reporter=dot",
          "--reporter=json",
          `--outputFile.json=${reportPath}`,
          "--no-color"
        ],
        {
          cwd: rootDirectory,
          env: childEnv,
          stdio: ["inherit", "pipe", "pipe"]
        }
      );

      // Two buffers, not one. Stdout feeds only the worker-loss scan; the
      // counts come from the JSON report. Merging the streams would splice a
      // stderr fragment into a worker-loss marker.
      let stdout = "";
      let stderr = "";
      let workerLossDetected = false;
      /** One scan tail per stream: splicing them would fabricate matches. */
      const scanTails = { stdout: "", stderr: "" };
      /**
       * @param {"stdout" | "stderr"} stream
       * @param {string} text
       */
      const scanForWorkerLoss = (stream, text) => {
        const scanText = `${scanTails[stream]}${text}`;
        workerLossDetected ||= containsWorkerLoss(scanText);
        scanTails[stream] = scanText.slice(-WORKER_LOSS_SCAN_TAIL);
      };

      child.stdout.on("data", (chunk) => {
        writeStdout(chunk);
        const text = chunk.toString();
        scanForWorkerLoss("stdout", text);
        stdout = `${stdout}${text}`.slice(-OUTPUT_TAIL_LIMIT);
      });
      child.stderr.on("data", (chunk) => {
        writeStderr(chunk);
        const text = chunk.toString();
        scanForWorkerLoss("stderr", text);
        stderr = `${stderr}${text}`.slice(-OUTPUT_TAIL_LIMIT);
      });
      child.once("error", rejectRun);
      // `exit` can fire before stdout/stderr have flushed. Wait for `close` so
      // the worker-loss scan sees the complete output.
      child.once("close", (code, signal) =>
        resolveRun({ code, signal, output: stdout, stderr, workerLossDetected })
      );
    });
  }
}

/**
 * A child that crashed before it wrote the report leaves no file, or a cut-off
 * one: both are a null report, so the native-crash retry still runs. Any other
 * read failure is real.
 *
 * @param {string} reportPath
 * @returns {Promise<import("./vitest-gate.mjs").VitestReport | null>}
 */
async function readReport(reportPath) {
  try {
    return JSON.parse(await readFile(reportPath, "utf8"));
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    if (/** @type {NodeJS.ErrnoException} */ (error).code === "ENOENT") {
      return null;
    }
    throw error;
  }
}

/**
 * Apply the canonical summary, worker-loss, and child-exit checks to one run.
 * This exported seam keeps the package-level gate testable without spawning a
 * real Vitest process.
 *
 * The gate retries a run that exits with the native crash code before it prints
 * a summary, up to `MAX_ATTEMPTS` runs in total. Any other failure is final.
 *
 * @param {{ nodeVersion?: string, run?: () => Promise<{ code: number | null, signal: string | null, output: string, stderr?: string, workerLossDetected?: boolean, report?: import("./vitest-gate.mjs").VitestReport | null }>, expected?: { testFiles: number, tests: number, skipped?: number } | null, identity?: string[] | null, env?: Record<string, string | undefined>, rootDirectory?: string, logRetry?: (message: string) => void }} options
 */
export async function runVitestGate({
  nodeVersion = process.versions.node,
  run = runVitest,
  expected = null,
  identity = null,
  env = {},
  rootDirectory = root,
  logRetry = (message) => console.error(message)
} = {}) {
  assertNodeRange(nodeVersion);
  const expectedManifest =
    expected ?? JSON.parse(await readFile(countPath, "utf8"));

  for (let attempt = 1; ; attempt += 1) {
    const result = await run();
    const exitDescription = result.signal
      ? `signal ${result.signal}`
      : `code ${result.code}`;
    const exited = result.code !== 0 || result.signal;

    /** @type {import("./vitest-gate.mjs").VitestSummary} */
    let summary;
    try {
      summary = summarizeReport(result.report);
    } catch (error) {
      // A child that died before printing its summary used to be reported as
      // "did not emit a complete test summary", which names the symptom and
      // hides the cause.
      if (!exited) throw error;
      // Node reports a signal kill as code null, so this also rejects signals.
      if (
        result.code !== NATIVE_CRASH_EXIT_CODE ||
        result.workerLossDetected
      ) {
        throw new Error(
          `Vitest exited with ${exitDescription} before emitting a summary.`,
          { cause: error }
        );
      }
      if (attempt >= MAX_ATTEMPTS) {
        throw new Error(
          `Vitest exited with ${exitDescription} before emitting a summary on all ${MAX_ATTEMPTS} attempts.`,
          { cause: error }
        );
      }
      logRetry(
        `Vitest crashed natively (${exitDescription}, 0x${NATIVE_CRASH_EXIT_CODE.toString(16).toUpperCase()}) before emitting a summary; retrying, attempt ${attempt + 1} of ${MAX_ATTEMPTS}.`
      );
      continue;
    }
    const gate = assertVitestGate({
      summary,
      output: result.output,
      stderr: result.stderr,
      expected: expectedManifest,
      workerLossDetected: result.workerLossDetected
    });

    if (exited) {
      throw new Error(`Vitest exited with ${exitDescription}.`);
    }

    if (identity) {
      assertTestIdentity({
        actual: identityLines(
          /** @type {import("./vitest-gate.mjs").VitestReport} */ (
            result.report
          ),
          rootDirectory
        ),
        expected: identity,
        env
      });
    }

    return { ...gate, retries: attempt - 1 };
  }
}

/**
 * The manifest pins `skipped` for the default configuration, where the
 * database and object-store lanes are dark. An operator who arms a lane
 * executes the tests of that lane's files, which the identity list marks
 * skipped. The armed pin stays strict: it counts the listed skips of every
 * lane that is not armed, so one more skipped test still fails.
 *
 * @returns {Promise<{ expected: { testFiles: number, tests: number, skipped: number }, identity: string[], env: NodeJS.ProcessEnv }>}
 */
async function expectedForEnv() {
  const manifest = JSON.parse(await readFile(countPath, "utf8"));
  const identity = (await readFile(identityPath, "utf8"))
    .split(/\r?\n/)
    .filter(Boolean);
  const env = process.env;
  if (!integrationLanesArmed(env)) return { expected: manifest, identity, env };
  const skipped = expectedSkips(identity, env);
  console.log(
    `Integration lanes are armed, so exactly ${skipped} skipped tests are expected.`
  );
  return { expected: { ...manifest, skipped }, identity, env };
}

/**
 * @param {{ passed: number, skipped: number, testFiles: number, tests: number, retries: number }} gate
 */
export function gatePassLine(gate) {
  const retried = ` after ${gate.retries} native-crash ${gate.retries === 1 ? "retry" : "retries"}`;
  return `Vitest gate passed${retried}: ${gate.passed} passed, ${gate.skipped} skipped across ${gate.testFiles} files (${gate.tests} total).`;
}

async function main() {
  assertCanonicalGateArgs(process.argv.slice(2));
  const gate = await runVitestGate(await expectedForEnv());
  console.log(gatePassLine(gate));
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(`Vitest gate failed: ${error.message}`);
    process.exitCode = 1;
  });
}
