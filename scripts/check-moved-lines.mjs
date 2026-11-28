import { spawnSync } from "node:child_process";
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
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("diff --git ")) {
      inSource = / b\/src\//.test(line);
      continue;
    }
    if (!inSource || line.startsWith("---") || line.startsWith("+++")) continue;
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

function main() {
  const base = process.argv[2] ?? "main";
  const run = spawnSync("git", ["diff", "--unified=0", base, "--", "src/"], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024
  });
  if (run.status !== 0) {
    process.stderr.write(`git diff ${base} failed: ${run.stderr}\n`);
    process.exitCode = 1;
    return;
  }
  const result = compareMovedLines(run.stdout);
  for (const text of result.removedOnly) process.stderr.write(`- ${text}\n`);
  for (const text of result.addedOnly) process.stderr.write(`+ ${text}\n`);
  if (!result.ok) {
    process.stderr.write(
      `Moved-line check failed: ${result.removedOnly.length} removed and ${result.addedOnly.length} added lines differ from ${base}.\n`
    );
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`Moved-line check passed against ${base}.\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
