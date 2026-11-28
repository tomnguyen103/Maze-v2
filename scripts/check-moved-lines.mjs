import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

/**
 * Compares the trimmed, non-blank removed and added lines of a unified diff
 * for `src/`. A pure move leaves both multisets equal. Order is not tracked.
 *
 * @param {string} diff
 * @returns {{ ok: boolean, removedOnly: string[], addedOnly: string[] }}
 */
export function compareMovedLines(diff) {
  /** @type {Map<string, number>} */
  const balance = new Map();
  let inSource = false;
  // `---` and `+++` are file headers only between `diff --git` and the first
  // `@@`. In a hunk they are a removed `--i;` or an added `++n;`.
  let inHeader = false;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      // git quotes a header path that holds a non-ASCII byte.
      inSource = / "?b\/src\//.test(line);
      inHeader = true;
      continue;
    }
    if (line.startsWith("@@")) {
      inHeader = false;
      continue;
    }
    if (!inSource) continue;
    if (line.startsWith("Binary files ")) {
      // A binary change has no lines to compare, so it can never prove a move.
      balance.set(line, (balance.get(line) ?? 0) - 1);
      continue;
    }
    if (inHeader) continue;
    const sign = line[0];
    if (sign !== "+" && sign !== "-") continue;
    const text = line.slice(1).trim();
    if (text === "") continue;
    balance.set(text, (balance.get(text) ?? 0) + (sign === "+" ? 1 : -1));
  }
  /** @type {string[]} */
  const removedOnly = [];
  /** @type {string[]} */
  const addedOnly = [];
  for (const [text, count] of balance) {
    for (let at = 0; at < Math.abs(count); at += 1) {
      (count < 0 ? removedOnly : addedOnly).push(text);
    }
  }
  return { ok: removedOnly.length + addedOnly.length === 0, removedOnly, addedOnly };
}

/**
 * Refuse a base that git could read as an option.
 *
 * @param {string} base
 */
export function assertSafeBase(base) {
  if (base.startsWith("-")) {
    throw new Error(
      `The base "${base}" starts with "-"; pass a branch, tag, or commit.`
    );
  }
}

/**
 * The reason a `git status --porcelain` listing blocks the check, or null.
 * The check reads HEAD, so a tracked change or a new file under `src/` would
 * make the result describe code that is not committed.
 *
 * @param {string} porcelain
 * @returns {string | null}
 */
export function dirtyTreeReason(porcelain) {
  const dirty = porcelain
    .split(/\r?\n/)
    .filter(Boolean)
    // git quotes a path that holds a space or a non-ASCII byte.
    .filter((line) => !line.startsWith("??") || /^"?src\//.test(line.slice(3)));
  return dirty.length === 0
    ? null
    : `The working tree is dirty. Commit or stash first:\n${dirty.join("\n")}`;
}

/**
 * @param {string[]} args
 * @returns {string} stdout
 */
function git(args) {
  const run = spawnSync("git", args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
  if (run.status !== 0) {
    const reason = run.error ? run.error.message : run.stderr?.trim();
    throw new Error(`git ${args[0]} failed: ${reason}`);
  }
  return run.stdout;
}

function main() {
  const base = process.argv[2] ?? "main";
  assertSafeBase(base);
  const reason = dirtyTreeReason(git(["status", "--porcelain", "--untracked-files=all"]));
  if (reason) throw new Error(reason);
  const tip = git([
    "rev-parse",
    "--verify",
    "--end-of-options",
    `${base}^{commit}`
  ]).trim();
  const fork = git(["merge-base", tip, "HEAD"]).trim();
  const diff = git([
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--unified=0",
    "--end-of-options",
    fork,
    "HEAD",
    "--",
    "src/"
  ]);
  const result = compareMovedLines(diff);
  for (const text of result.removedOnly) process.stderr.write(`- ${text}\n`);
  for (const text of result.addedOnly) process.stderr.write(`+ ${text}\n`);
  if (!result.ok) {
    throw new Error(
      `Moved-line check failed: ${result.removedOnly.length} removed and ${result.addedOnly.length} added lines differ from ${base}.`
    );
  }
  process.stdout.write(`Moved-line check passed against ${base}.\n`);
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  try {
    main();
  } catch (error) {
    console.error(/** @type {Error} */ (error).message);
    process.exitCode = 1;
  }
}
