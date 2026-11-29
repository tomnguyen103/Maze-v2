import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";

const hook = readFileSync(".githooks/pre-push", "utf8");
const packageJson = JSON.parse(readFileSync("package.json", "utf8"));

/** The steps `npm run check` chains, in order. */
function checkSteps() {
  return packageJson.scripts.check
    .split("&&")
    .map((/** @type {string} */ part) => part.trim().replace(/^npm run /, ""));
}

/** The steps the hook loops over, in order. */
function hookSteps() {
  const declared = hook.match(/^STEPS="([^"]+)"$/m);
  return declared ? declared[1].trim().split(/\s+/) : [];
}

const DEFAULT_SHA = "1111111111111111111111111111111111111111";
const ZERO_SHA = "0000000000000000000000000000000000000000";

/**
 * Runs the hook against stub `npm` and `git` scripts so assertions test the
 * hook's reporting and ref/tree checks in isolation from the repo state.
 *
 * @param {string | null} failingStep
 * @param {number | { failureStatus?: number, dirtyTracked?: boolean, dirtyStaged?: boolean, headSha?: string, stdin?: string }} [options]
 */
function runHookWithStubbedNpm(failingStep, options = {}) {
  const {
    failureStatus = 1,
    dirtyTracked = false,
    dirtyStaged = false,
    headSha = DEFAULT_SHA,
    stdin = `refs/heads/main ${DEFAULT_SHA} refs/heads/main ${ZERO_SHA}\n`
  } = typeof options === "number" ? { failureStatus: options } : options;
  if (shell === undefined) {
    throw new Error(
      "The pre-push hook tests need a POSIX shell (`sh` or `bash`) on PATH. Install Git for Windows or add its bash to PATH."
    );
  }
  const directory = mkdtempSync(join(tmpdir(), "echo-maze-pre-push-"));
  writeFileSync(
    join(directory, "npm"),
    [
      "#!/bin/sh",
      // Invoked as `npm run <step>`; $2 is the step.
      `if [ "$2" = "${failingStep ?? "__never__"}" ]; then`,
      '  echo "stub npm failing $2" >&2',
      `  exit ${failureStatus}`,
      "fi",
      "exit 0",
      ""
    ].join("\n"),
    { mode: 0o755 }
  );
  const gitStubPath = join(directory, "git");
  writeFileSync(
    gitStubPath,
    [
      "#!/bin/sh",
      'if [ "$1" = "diff" ]; then',
      '  if [ "${2:-}" = "--cached" ]; then',
      `    exit ${dirtyStaged ? 1 : 0}`,
      "  fi",
      `  exit ${dirtyTracked ? 1 : 0}`,
      "fi",
      'if [ "$1" = "rev-parse" ] && [ "${2:-}" = "HEAD" ]; then',
      `  printf '%s\\n' "${headSha}"`,
      "  exit 0",
      "fi",
      "exit 0",
      ""
    ].join("\n"),
    { mode: 0o755 }
  );
  try {
    return spawnSync(shell, [".githooks/pre-push"], {
      encoding: "utf8",
      input: stdin,
      // Node resolves the shell from this PATH first, so it needs the platform
      // delimiter. Git's shell converts a Windows PATH to its own form at start.
      env: {
        ...process.env,
        ECHO_MAZE_PRE_PUSH_GIT: gitStubPath.replace(/\\/g, "/"),
        WSLENV: `${process.env.WSLENV ? `${process.env.WSLENV}:` : ""}ECHO_MAZE_PRE_PUSH_GIT/p`,
        PATH: `${directory}${delimiter}${process.env.PATH ?? ""}`
      }
    });
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

/**
 * The gate is documented as PowerShell, where `sh` is usually absent while
 * Git for Windows provides `sh.exe` (and `System32\bash.exe` may be WSL).
 * Prefer `sh`, then Git for Windows's `sh.exe`, then `bash`.
 */
const shellCandidates = [
  "sh",
  ...(process.platform === "win32"
    ? [
        join(process.env.ProgramFiles ?? "C:\\Program Files", "Git", "bin", "sh.exe"),
        join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Git", "bin", "sh.exe")
      ]
    : []),
  "bash"
];
const shell = shellCandidates.find(
  (candidate) =>
    spawnSync(candidate, ["-c", "exit 0"], { encoding: "utf8" }).status === 0
);

describe("pre-push hook", () => {
  it("runs the `npm run check` steps followed by `test:e2e`, in order", () => {
    // The hook exists to name the failing step, which means owning the list.
    // If `check` gains a step, the hook must gain it too, or a push would sail
    // past a gate the repo believes it runs.
    expect(hookSteps()).toEqual([...checkSteps(), "test:e2e"]);
  });

  it("names the step that failed", () => {
    const result = runHookWithStubbedNpm("typecheck");
    expect(result.status).not.toBe(0);
    const output = `${result.stdout}${result.stderr}`;
    // Matched against the report line, not the banner the hook prints before
    // every step — the banner alone would pass without the report existing.
    expect(output).toMatch(/pre-push FAILED at: typecheck/);
    expect(output).toContain("npm run typecheck");
  });

  it("stops at the first failure", () => {
    const result = runHookWithStubbedNpm("lint");
    const output = `${result.stdout}${result.stderr}`;
    expect(result.status).not.toBe(0);
    // A push blocked by lint should not also report any later step as run.
    for (const later of ["typecheck", "test", "build", "check:bundle", "test:e2e"]) {
      expect(output).not.toContain(later);
    }
  });

  it("exits with the status the step exited with", () => {
    // Collapsing every failure to 1 would hide what the step actually reported.
    expect(runHookWithStubbedNpm("test", 2).status).toBe(2);
    expect(runHookWithStubbedNpm("build", 7).status).toBe(7);
  });

  it("refuses to push when tracked files or index have uncommitted changes", () => {
    const unstaged = runHookWithStubbedNpm(null, { dirtyTracked: true });
    expect(unstaged.status).toBe(1);
    expect(`${unstaged.stdout}${unstaged.stderr}`).toContain("uncommitted changes");
    expect(unstaged.stdout).not.toContain("pre-push: lint");

    const staged = runHookWithStubbedNpm(null, { dirtyStaged: true });
    expect(staged.status).toBe(1);
    expect(`${staged.stdout}${staged.stderr}`).toContain("uncommitted changes");
  });

  it("refuses to push when a pushed SHA differs from HEAD, and ignores deletes", () => {
    const mismatch = runHookWithStubbedNpm(null, {
      headSha: DEFAULT_SHA,
      stdin: `refs/heads/main 2222222222222222222222222222222222222222 refs/heads/main ${ZERO_SHA}\n`
    });
    expect(mismatch.status).toBe(1);
    expect(`${mismatch.stdout}${mismatch.stderr}`).toContain("differs from HEAD");
    expect(mismatch.stdout).not.toContain("pre-push: lint");

    const deletePush = runHookWithStubbedNpm(null, {
      headSha: DEFAULT_SHA,
      stdin: `refs/heads/old ${ZERO_SHA} refs/heads/old ${DEFAULT_SHA}\n`
    });
    expect(deletePush.status).toBe(0);
  });

  it("still exits zero when every step passes and tracked tree matches HEAD", () => {
    const result = runHookWithStubbedNpm(null);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("pre-push: test:e2e");
  });
});
