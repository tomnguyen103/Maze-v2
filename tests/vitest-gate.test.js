import { EventEmitter } from "node:events";
import { writeFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import {
  assertCanonicalGateArgs,
  assertTestIdentity,
  assertVitestGate,
  expectedSkips,
  identityLines,
  integrationLanesArmed,
  LANE_RULES,
  parseVitestSummary,
  summarizeReport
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

/** A report with the EXPECTED counts: 18 skipped tests over 147 files. */
function countReport() {
  return namedReport(
    Array.from({ length: 1324 }, (_, index) => [
      `tests/file-${index % 147}.test.js`,
      `test ${index}`,
      index < 18 ? "skipped" : "passed"
    ])
  );
}

/**
 * A report with named tests: `[file, fullName, status]` rows.
 *
 * @param {Array<[string, string, string]>} rows
 */
function namedReport(rows) {
  /** @type {Map<string, Array<{ fullName: string, status: string }>>} */
  const files = new Map();
  for (const [file, fullName, status] of rows) {
    files.set(file, [...(files.get(file) ?? []), { fullName, status }]);
  }
  const count = (/** @type {string} */ status) =>
    rows.filter((row) => row[2] === status).length;
  return {
    numTotalTests: rows.length,
    numPassedTests: count("passed"),
    numFailedTests: count("failed"),
    numPendingTests: count("skipped"),
    testResults: [...files].map(([file, assertionResults]) => ({
      name: `/repo/${file}`,
      assertionResults
    }))
  };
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
          output: "",
          report: countReport(),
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
  const pass = {
    code: 0,
    signal: null,
    output: "",
    report: countReport()
  };

  /** @param {Array<{ code: number | null, signal: string | null, output: string, stderr?: string, workerLossDetected?: boolean, report?: ReturnType<typeof countReport> | null }>} results */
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
      { ...crash, report: countReport() }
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
      "Vitest gate passed after 0 native-crash retries: 9 passed, 1 skipped across 2 files (10 total)."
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

  it("US-03.3: refuses a null pin and fails an armed lane with one more skip", () => {
    expect(() =>
      assertVitestGate({
        summary: summary(),
        output: "",
        expected: /** @type {any} */ ({ ...EXPECTED, skipped: null })
      })
    ).toThrow("must pin `skipped`");
    // The armed lane pins its own strict number: 5 skips outside the lane files.
    const armed = { ...EXPECTED, skipped: 5 };
    expect(
      assertVitestGate({
        summary: summary({ passed: 1319, skipped: 5 }),
        output: "",
        expected: armed
      })
    ).toMatchObject({ skipped: 5 });
    expect(() =>
      assertVitestGate({
        summary: summary({ passed: 1318, skipped: 6 }),
        output: "",
        expected: armed
      })
    ).toThrow("expected 5 skipped tests, received 6");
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

  it("keeps stdout and stderr in separate buffers", async () => {
    const result = await runVitest({
      spawnProcess: () => fakeChild(["dots"], ["Tests  1 passed (1)"]),
      writeStdout: () => {},
      writeStderr: () => {}
    });
    expect(result.output).toBe("dots");
    expect(result.stderr).toBe("Tests  1 passed (1)");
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
          return { code: 0, signal: null, output: "", report: countReport() };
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

const DATABASE_ARMED = {
  RUN_DATABASE_INTEGRATION: "1",
  DATABASE_URL: "postgres://runtime"
};

describe("test identity", () => {
  const rows = /** @type {Array<[string, string, string]>} */ ([
    ["tests/a.test.js", "alpha first", "passed"],
    ["tests/a.test.js", "alpha second", "skipped"],
    ["tests/daily-store.integration.test.js", "lane test", "skipped"]
  ]);
  const listed = identityLines(namedReport(rows), "/repo");

  it("US-03.1: lists one sorted line per test with a skip mark", () => {
    expect(listed).toEqual([
      "tests/a.test.js > alpha first",
      "tests/a.test.js > alpha second [skip]",
      "tests/daily-store.integration.test.js > lane test [skip]"
    ]);
  });

  it("US-03.1: reads the counts from the JSON report", () => {
    expect(summarizeReport(namedReport(rows))).toEqual({
      testFiles: 2,
      tests: 3,
      passed: 1,
      failed: 0,
      skipped: 2
    });
    expect(() => summarizeReport(null)).toThrow(
      "did not emit a complete test report"
    );
  });

  it("US-03.2: fails a renamed test whose counts are equal", async () => {
    const renamed = rows.map((row) =>
      row[1] === "alpha first"
        ? ["tests/a.test.js", "alpha renamed", "passed"]
        : row
    );
    const report = namedReport(
      /** @type {Array<[string, string, string]>} */ (renamed)
    );
    expect(summarizeReport(report)).toEqual(
      summarizeReport(namedReport(rows))
    );
    const attempt = () =>
      runVitestGate({
        expected: { testFiles: 2, tests: 3, skipped: 2 },
        identity: listed,
        rootDirectory: "/repo",
        run: async () => ({ code: 0, signal: null, output: "", report })
      });
    await expect(attempt()).rejects.toThrow(/1 removed, 1 added/);
    await expect(attempt()).rejects.toThrow("- tests/a.test.js > alpha first");
    await expect(attempt()).rejects.toThrow(
      "+ tests/a.test.js > alpha renamed"
    );
  });

  it("US-03.1: passes when the list matches the run", async () => {
    const gate = await runVitestGate({
      expected: { testFiles: 2, tests: 3, skipped: 2 },
      identity: listed,
      rootDirectory: "/repo",
      run: async () => ({
        code: 0,
        signal: null,
        output: "",
        report: namedReport(rows)
      })
    });
    expect(gate).toMatchObject({ tests: 3, retries: 0 });
  });

  it("US-03.3: an armed lane ignores the skip mark of lane files only", () => {
    const ran = identityLines(
      namedReport([
        ["tests/a.test.js", "alpha first", "passed"],
        ["tests/a.test.js", "alpha second", "skipped"],
        ["tests/daily-store.integration.test.js", "lane test", "passed"]
      ]),
      "/repo"
    );
    expect(() =>
      assertTestIdentity({ actual: ran, expected: listed, env: DATABASE_ARMED })
    ).not.toThrow();
    expect(() =>
      assertTestIdentity({ actual: ran, expected: listed })
    ).toThrow("lane test");
    expect(expectedSkips(listed, DATABASE_ARMED)).toBe(1);
  });

  it("US-03.3: arms each lane on its own flag and URLs", () => {
    const audit = "tests/audit-store.integration.test.js > Audit store a [skip]";
    const sink =
      "tests/audit-checkpoint-s3.integration.test.js > Audit checkpoint a [skip]";
    const admin =
      "tests/financial-facts-race.integration.test.js > Financial a [skip]";
    const plain = "tests/a.test.js > alpha second [skip]";
    const lines = [audit, sink, admin, plain];
    // Dark: nothing runs.
    expect(expectedSkips(lines, {})).toBe(4);
    // Only the audit-sink lane: the database lane files stay skipped.
    expect(
      expectedSkips(lines, { RUN_AUDIT_SINK_INTEGRATION: "1" })
    ).toBe(3);
    // The flag without a URL arms nothing.
    expect(
      expectedSkips(lines, { RUN_DATABASE_INTEGRATION: "1" })
    ).toBe(4);
    // A runtime URL arms the runtime lane only; the admin lane needs its URL.
    expect(expectedSkips(lines, DATABASE_ARMED)).toBe(3);
    // Both lanes armed with every URL.
    expect(
      expectedSkips(lines, {
        ...DATABASE_ARMED,
        DATABASE_ADMIN_URL: "postgres://admin",
        RUN_AUDIT_SINK_INTEGRATION: "1"
      })
    ).toBe(1);
  });

  it("US-03.3: a Funnel Counts describe needs the admin URL only where its guard does", () => {
    const base = "tests/funnel-counts.integration.test.js > ";
    const lines = [
      `${base}Funnel Counts on PostgreSQL a [skip]`,
      `${base}Funnel report on PostgreSQL b [skip]`
    ];
    expect(expectedSkips(lines, DATABASE_ARMED)).toBe(1);
    expect(
      expectedSkips(lines, { ...DATABASE_ARMED, DATABASE_ADMIN_URL: "x" })
    ).toBe(0);
  });

  it("US-03.3: a Player Store describe needs the admin URL only for V1b tenant fixtures", () => {
    const base = "tests/player-store.integration.test.js > ";
    const lines = [
      `${base}player store on PostgreSQL > stores scores [skip]`,
      `${base}V1b Classroom Run Grant read on PostgreSQL > reads grant [skip]`
    ];
    expect(expectedSkips(lines, DATABASE_ARMED)).toBe(1);
    expect(
      expectedSkips(lines, { ...DATABASE_ARMED, DATABASE_ADMIN_URL: "x" })
    ).toBe(0);
  });

  it("US-03.3: a partly armed run normalizes only the armed lane marks", () => {
    const actual = [
      "tests/audit-checkpoint-s3.integration.test.js > Audit checkpoint a",
      "tests/audit-store.integration.test.js > Audit store a [skip]"
    ];
    const expected = actual.map((line) =>
      line.endsWith("[skip]") ? line : `${line} [skip]`
    );
    const env = { RUN_AUDIT_SINK_INTEGRATION: "1" };
    expect(() => assertTestIdentity({ actual, expected, env })).not.toThrow();
    expect(() => assertTestIdentity({ actual, expected })).toThrow();
  });

  it("US-03.3: reports a lane as armed when any lane flag is set", () => {
    expect(integrationLanesArmed({})).toBe(false);
    expect(integrationLanesArmed({ RUN_AUDIT_SINK_INTEGRATION: "1" })).toBe(true);
    expect(integrationLanesArmed({ RUN_DATABASE_INTEGRATION: "1" })).toBe(true);
  });

  it("US-03.3: holds an arming rule for every lane file", async () => {
    const files = (await readdir(new URL("../tests", import.meta.url)))
      .filter((name) => name.endsWith(".integration.test.js"))
      .map((name) => `tests/${name}`)
      .sort();
    expect(Object.keys(LANE_RULES).sort()).toEqual(files);
  });

  it("US-03.4: runVitest reads the JSON report the child wrote", async () => {
    const result = await runVitest({
      spawnProcess: (_executable, args) => {
        const flag = String(
          args.find((arg) => arg.startsWith("--outputFile.json="))
        );
        const reportFile = flag.slice("--outputFile.json=".length);
        const child = fakeChild(["."]);
        writeFileSync(reportFile, JSON.stringify(countReport()));
        return child;
      },
      writeStdout: () => {},
      writeStderr: () => {}
    });
    expect(result.report?.numTotalTests).toBe(1324);
  });

  it("US-03.4: a cut-off report is a null report", async () => {
    const result = await runVitest({
      spawnProcess: (_executable, args) => {
        const flag = String(
          args.find((arg) => arg.startsWith("--outputFile.json="))
        );
        writeFileSync(flag.slice("--outputFile.json=".length), '{"numTotal');
        return fakeChild(["."]);
      },
      writeStdout: () => {},
      writeStderr: () => {}
    });
    expect(result.report).toBeNull();
  });

  it("spawns Vitest with no NODE_OPTIONS in its env", async () => {
    /** @type {Record<string, string | undefined> | undefined} */
    let spawnedEnv;
    const previous = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = "--inspect";
    await runVitest({
      spawnProcess: (_executable, _args, options) => {
        spawnedEnv = /** @type {{ env: Record<string, string | undefined> }} */ (
          options
        ).env;
        return fakeChild(["."]);
      },
      writeStdout: () => {},
      writeStderr: () => {}
    }).finally(() => {
      if (previous === undefined) delete process.env.NODE_OPTIONS;
      else process.env.NODE_OPTIONS = previous;
    });
    expect(spawnedEnv).toBeDefined();
    expect(spawnedEnv).not.toHaveProperty("NODE_OPTIONS");
  });

  it("US-03.4: a child that wrote no report leaves a null report", async () => {
    const result = await runVitest({
      spawnProcess: () => fakeChild(["."]),
      writeStdout: () => {},
      writeStderr: () => {}
    });
    expect(result.report).toBeNull();
  });

  it("US-03.3: pins lint zero-warning check and scripts typecheck inclusion", async () => {
    const pkg = JSON.parse(
      await readFile(new URL("../package.json", import.meta.url), "utf8")
    );
    const tsconfig = JSON.parse(
      await readFile(new URL("../tsconfig.json", import.meta.url), "utf8")
    );
    expect(pkg.scripts?.lint).toBe("eslint . --max-warnings 0");
    expect(tsconfig.include).toContain("scripts/**/*.mjs");
  });
});
