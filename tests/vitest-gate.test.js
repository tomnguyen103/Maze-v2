import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assertCanonicalGateArgs,
  assertVitestGate,
  parseVitestSummary
} from "../scripts/vitest-gate.mjs";
import {
  assertNodeRange,
  gatePassLine,
  NATIVE_CRASH_EXIT_CODE,
  runVitest,
  runVitestGate
} from "../scripts/run-vitest-gate.mjs";

const EXPECTED = {
  testFiles: 147,
  tests: 1324,
  skipped: 18
};

function summary(overrides = {}) {
  return {
    testFiles: 147,
    tests: 1324,
    passed: 1306,
    failed: 0,
    skipped: 18,
    ...overrides
  };
}

function reporterOutput() {
  return "Test Files  139 passed | 8 skipped (147)\nTests  1306 passed | 18 skipped (1324)";
}

/** @param {string[]} stdoutChunks @param {string[]} [stderrChunks] */
function fakeChild(stdoutChunks = [], stderrChunks = []) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new EventEmitter(),
    stderr: new EventEmitter()
  });
  queueMicrotask(() => {
    for (const chunk of stdoutChunks) {
      child.stdout.emit("data", Buffer.from(chunk));
    }
    for (const chunk of stderrChunks) {
      child.stderr.emit("data", Buffer.from(chunk));
    }
    child.emit("close", 0, null);
  });
  return child;
}

describe("Vitest gate validation", () => {
  it("parses the file and test totals from Vitest's summary", () => {
    expect(
      parseVitestSummary(
        "Test Files  139 passed | 8 skipped (147)\nTests  1306 passed | 18 skipped (1324)"
      )
    ).toEqual(summary());
  });

  it("parses a summary even when the terminal injects color codes", () => {
    expect(
      parseVitestSummary(
        "\u001b[32m Test Files\u001b[0m  139 passed | 8 skipped (147)\n" +
          "\u001b[32m      Tests\u001b[0m  1306 passed | 18 skipped (1324)"
      )
    ).toEqual(summary({ tests: 1324, passed: 1306 }));
  });

  it("rejects filters and overrides on the canonical full-suite run", () => {
    expect(() => assertCanonicalGateArgs([])).not.toThrow();
    expect(() =>
      assertCanonicalGateArgs(["tests/vitest-gate.test.js"])
    ).toThrow("does not accept filters or overrides");
    expect(() =>
      assertCanonicalGateArgs(["--testNamePattern=not-a-real-test"])
    ).toThrow("does not accept filters or overrides");
  });

  it("fails when a worker exits even if Vitest reports success", () => {
    expect(() =>
      assertVitestGate({
        summary: summary(),
        output: "Worker exited unexpectedly",
        expected: EXPECTED
      })
    ).toThrow("Worker exited unexpectedly");
  });

  it("fails when the runner captures worker loss before output retention", () => {
    expect(() =>
      assertVitestGate({
        summary: summary(),
        output: "",
        expected: EXPECTED,
        workerLossDetected: true
      })
    ).toThrow("Worker exited unexpectedly");
  });

  it("fails when the run reports fewer tests than the expected manifest", () => {
    expect(() =>
      assertVitestGate({
        summary: summary({ tests: 1262, passed: 1262, skipped: 0 }),
        output: "",
        expected: EXPECTED
      })
    ).toThrow("expected 1324 tests, received 1262");
  });

  it("fails when Vitest reports any failed tests", () => {
    expect(() =>
      assertVitestGate({
        summary: summary({ failed: 1, passed: 1304 }),
        output: "",
        expected: EXPECTED
      })
    ).toThrow("Vitest reported 1 failed tests.");
  });

  it("fails when passed, failed, and skipped do not account for the total", () => {
    expect(() =>
      assertVitestGate({
        summary: summary({ passed: 1300 }),
        output: "",
        expected: EXPECTED
      })
    ).toThrow("accounted for 1318");
  });

  it("accepts a complete run with the expected file and test totals", () => {
    expect(
      assertVitestGate({ summary: summary(), output: "", expected: EXPECTED })
    ).toEqual({
      testFiles: 147,
      tests: 1324,
      passed: 1306,
      skipped: 18
    });
  });

  it("detects a worker-loss marker split across child-process chunks", async () => {
    const result = await runVitest({
      spawnProcess: () => fakeChild(["Worker exited ", "unexpectedly"]),
      writeStdout: () => {},
      writeStderr: () => {}
    });

    expect(result.workerLossDetected).toBe(true);
  });

  it("wires the package runner result through the canonical gate", async () => {
    await expect(
      runVitestGate({
        expected: EXPECTED,
        run: async () => ({
          code: 0,
          signal: null,
          output: reporterOutput(),
          workerLossDetected: true
        })
      })
    ).rejects.toThrow("Worker exited unexpectedly");
  });

  it("keeps npm test pointed at the canonical wrapper", async () => {
    const packageJson = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8")
    );

    expect(packageJson.scripts.test).toBe("node scripts/run-vitest-gate.mjs");
  });
});

describe("native-crash retry", () => {
  const crash = {
    code: NATIVE_CRASH_EXIT_CODE,
    signal: null,
    output: "",
    stderr: ""
  };
  const pass = { code: 0, signal: null, output: reporterOutput() };

  /** @param {Array<{ code: number | null, signal: string | null, output: string, stderr?: string, workerLossDetected?: boolean }>} results */
  function sequencedRun(results) {
    let calls = 0;
    return {
      run: async () => results[Math.min(calls++, results.length - 1)],
      calls: () => calls
    };
  }

  it("US-01.1: retries a native crash and passes when the next run passes", async () => {
    const { run, calls } = sequencedRun([crash, pass]);
    /** @type {string[]} */
    const lines = [];

    const gate = await runVitestGate({
      expected: EXPECTED,
      run,
      logRetry: (message) => lines.push(message)
    });

    expect(gate).toMatchObject({ tests: 1324, retries: 1 });
    expect(calls()).toBe(2);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(String(NATIVE_CRASH_EXIT_CODE));
    expect(lines[0]).toContain("attempt 2 of 3");
  });

  it("US-01.2: fails with the code and attempt count when every run crashes", async () => {
    const { run, calls } = sequencedRun([crash]);

    await expect(
      runVitestGate({ expected: EXPECTED, run, logRetry: () => {} })
    ).rejects.toThrow(/3221226505.*3 attempts/);
    expect(calls()).toBe(3);
  });

  it("US-01.3: does not retry a native crash code that carries a summary", async () => {
    const { run, calls } = sequencedRun([
      { ...crash, output: reporterOutput() }
    ]);

    await expect(
      runVitestGate({ expected: EXPECTED, run, logRetry: () => {} })
    ).rejects.toThrow("Vitest exited with code 3221226505.");
    expect(calls()).toBe(1);
  });

  it("US-01.4: does not retry another exit code with no summary", async () => {
    const { run, calls } = sequencedRun([{ ...crash, code: 1 }]);

    await expect(
      runVitestGate({ expected: EXPECTED, run, logRetry: () => {} })
    ).rejects.toThrow("Vitest exited with code 1 before emitting a summary.");
    expect(calls()).toBe(1);
  });

  it("US-01.5: does not retry a native crash that also lost a worker", async () => {
    const { run, calls } = sequencedRun([
      { ...crash, workerLossDetected: true },
      pass
    ]);

    await expect(
      runVitestGate({ expected: EXPECTED, run, logRetry: () => {} })
    ).rejects.toThrow(
      "Vitest exited with code 3221226505 before emitting a summary."
    );
    expect(calls()).toBe(1);
  });

  it("does not retry a signal kill with no summary (the retry predicate needs no signal)", async () => {
    const { run, calls } = sequencedRun([
      { ...crash, code: null, signal: "SIGKILL" },
      pass
    ]);

    await expect(
      runVitestGate({ expected: EXPECTED, run, logRetry: () => {} })
    ).rejects.toThrow("signal SIGKILL");
    expect(calls()).toBe(1);
  });

  it("US-01.6: passes after two native crashes and reports 2 retries", async () => {
    const { run, calls } = sequencedRun([crash, crash, pass]);

    const gate = await runVitestGate({ expected: EXPECTED, run, logRetry: () => {} });

    expect(gate).toMatchObject({ tests: 1324, retries: 2 });
    expect(calls()).toBe(3);
  });

  it("US-01.7: names the retry count on the pass line", () => {
    const gate = { passed: 9, skipped: 1, testFiles: 2, tests: 10 };

    expect(gatePassLine({ ...gate, retries: 0 })).toBe(
      "Vitest gate passed: 9 passed, 1 skipped across 2 files (10 total)."
    );
    expect(gatePassLine({ ...gate, retries: 1 })).toContain(
      "passed after 1 native-crash retry:"
    );
    expect(gatePassLine({ ...gate, retries: 2 })).toContain(
      "passed after 2 native-crash retries:"
    );
  });
});

describe("skipped-count pin", () => {
  it("refuses a manifest with no `skipped` pin", () => {
    expect(() =>
      assertVitestGate({
        summary: summary(),
        output: "",
        expected: { testFiles: 147, tests: 1324 }
      })
    ).toThrow("must pin `skipped`");
  });

  it("fails when a run moves tests from executed to skipped", () => {
    expect(() =>
      assertVitestGate({
        summary: summary({ passed: 1300, skipped: 24 }),
        output: "",
        expected: EXPECTED
      })
    ).toThrow("expected 18 skipped tests, received 24");
  });

  it("lets an armed integration lane opt the pin out explicitly", () => {
    expect(
      assertVitestGate({
        summary: summary({ passed: 1324, skipped: 0 }),
        output: "",
        expected: { ...EXPECTED, skipped: null }
      })
    ).toMatchObject({ skipped: 0 });
  });

  it("keeps the manifest's `skipped` a number, not a placeholder", async () => {
    const manifest = JSON.parse(
      await readFile(
        new URL("../scripts/vitest-test-count.json", import.meta.url),
        "utf8"
      )
    );
    expect(typeof manifest.skipped).toBe("number");
  });
});

describe("summary parsing", () => {
  it("reads the counts when stderr interleaves into the summary line", () => {
    // Reproduces the false gate failure: a test writing to stderr landed
    // inside the summary line, so the end-of-line anchor never matched.
    const interleaved =
      "Test Files  139 passed | 8 skipped (147)stderr | leaked\n" +
      "Tests  1306 passed | 18 skipped (1324) trailing glyph";
    expect(parseVitestSummary(interleaved)).toMatchObject({
      testFiles: 147,
      tests: 1324,
      passed: 1306,
      skipped: 18
    });
  });

  it("parses the summary from stdout when stderr carries its own numbers", async () => {
    const result = await runVitest({
      spawnProcess: () => fakeChild([reporterOutput()], ["Tests  1 passed (1)"]),
      writeStdout: () => {},
      writeStderr: () => {}
    });
    expect(parseVitestSummary(result.output)).toMatchObject({ tests: 1324 });
  });
});

describe("Node range", () => {
  it.each(["22.23.0", "26.13.1", "26.99.0"])(
    "US-01.1/US-01.2: accepts Node %s",
    (version) => {
      expect(() => assertNodeRange(version)).not.toThrow();
    }
  );

  it.each(["22.22.9", "27.0.0", "20.11.0"])(
    "US-01.2/US-01.3: stops on Node %s and names the range",
    (version) => {
      expect(() => assertNodeRange(version)).toThrow(
        `Node ${version} is outside the supported range >=22.23 <27.`
      );
    }
  );

  it("US-01.3: stops before Vitest starts", async () => {
    let started = false;
    await expect(
      runVitestGate({
        expected: EXPECTED,
        nodeVersion: "20.11.0",
        run: async () => {
          started = true;
          return { code: 0, signal: null, output: reporterOutput() };
        }
      })
    ).rejects.toThrow(">=22.23 <27");
    expect(started).toBe(false);
  });

  it("pins the webstorage runner flag in the Vitest config", async () => {
    const config = await readFile(
      new URL("../vite.config.mjs", import.meta.url),
      "utf8"
    );
    expect(config).toContain('execArgv: ["--no-experimental-webstorage"]');
  });
});
