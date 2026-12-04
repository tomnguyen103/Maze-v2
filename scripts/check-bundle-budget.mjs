import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { URL, fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";

/**
 * @typedef {object} BudgetRow
 * @property {string} label
 * @property {string} [prefix]
 * @property {string[]} [prefixes]
 * @property {string} suffix
 * @property {number} maxKb
 * @property {boolean} [optional]
 * @property {boolean} [others]
 * @property {boolean} [overlap] The row counts chunks that other rows also own, so it never holds a chunk back from `Other JavaScript`.
 * @property {string[]} [largerOf] Engine chunk prefixes, one per engine generation. A Run loads one engine, so the row counts only the larger one.
 */

/** @type {BudgetRow[]} */
export const budgets = [
  { label: "landing JavaScript", prefix: "index-", suffix: ".js", maxKb: 8 },
  // Every chunk an Explorer downloads to start a Run, summed. Measuring
  // `main-` alone let the two heaviest pieces — the engine and the renderer —
  // grow outside the ceiling this budget exists to hold, so the gate reported
  // 26% less than the real weight and passed at 99% headroom.
  // `reduced-motion-` is the small shared Reduced Motion check that the game loads at start.
  {
    label: "game JavaScript",
    prefixes: ["main-", "canvas-renderer-", "reduced-motion-"],
    largerOf: ["game-session-", "engine-gen2-"],
    suffix: ".js",
    maxKb: 42
  },
  // The Run renderer alone, so the next engine slice cannot grow it unseen.
  // Limit: the E0b baseline of 6.22 KB plus a small margin.
  { label: "renderer", prefix: "canvas-renderer-", suffix: ".js", maxKb: 6.25 },
  // The generation 2 engine body, sized by the rebuild plan §4 (7 KB row).
  { label: "generation 2 engine", prefix: "engine-gen2-", suffix: ".js", maxKb: 7 },
  // The generation 2 generator (entry, validator, fallback, config rows) loads with the
  // engine and stays out of `largerOf`. Limit: the E0e first measure plus 10 percent.
  { label: "generation 2 generator", prefix: "gen2-generator-", suffix: ".js", maxKb: 1.24 },
  // Every shared chunk a Quest, Daily, or demo Run requests before data-game-ready,
  // read from the request record in tests/e2e/production-smoke.spec.js. Clerk and
  // the post-ready chunks stay out, except that the `lantern-journal-` and
  // `access-settings-` prefixes also match their own lazy sub-chunks; the E0b
  // baseline includes them. Limit: the E0b baseline plus 5 percent.
  {
    label: "Run start shared JavaScript",
    prefixes: [
      "index-", "main-", "theme-", "learning-objectives-", "classroom-selection-",
      "quest-rules-", "rolldown-runtime-", "engine-handle-", "engine-helpers-", "quest-identity-",
      "storage-", "run-replay-contract-", "offline-local-scrub-",
      "local-recovery-scrub-", "question-bank-", "canvas-renderer-",
      "reduced-motion-", "warden-mode-", "lantern-journal-", "access-settings-",
      "journal-continuity-", "board-art-", "explorer-figure-",
      "class-expedition-selection-"
    ],
    largerOf: ["game-session-", "engine-gen2-"],
    overlap: true,
    suffix: ".js",
    maxKb: 93.81
  },
  {
    label: "Campfire Resume JavaScript",
    prefix: "active-run-recovery-",
    suffix: ".js",
    maxKb: 5
  },
  // Raised from 12 KB deliberately, not to stop it complaining. The A+ audit
  // remediation added a `:focus` floor so script-moved focus is visible, a
  // text-safe contrast pair, and a three-step ordinal ramp — all of them
  // things the stylesheet has to carry. 12.02 KB against a 12 KB ceiling was
  // a real signal; this is the new honest number plus a little room.
  { label: "shared styles", prefix: "index-", suffix: ".css", maxKb: 13 },
  // Game-only rules split out of the shared sheet to hold its ceiling.
  // Budgeted so the bytes moved out stay measured rather than growing unpoliced.
  // The game dialog rules moved here too: 4.88 KB measured, plus room for the
  // Journey dialog restyle. The shared sheet fell from 12.88 KB to 9.20 KB.
  { label: "game styles", prefix: "main-", suffix: ".css", maxKb: 6 },
  {
    label: "Trail Compass JavaScript",
    prefix: "trail-compass-",
    suffix: ".js",
    maxKb: 6
  },
  {
    label: "Class Expedition play JavaScript",
    prefix: "class-expedition-play-",
    suffix: ".js",
    maxKb: 5
  },
  {
    label: "Question Narration JavaScript",
    prefix: "question-narration-",
    suffix: ".js",
    maxKb: 6
  },
  // Extracted from the game chunk to hold the 30 KB ceiling. Budgeted so the
  // bytes moved out stay measured rather than growing unpoliced.
  {
    label: "Deck picker JavaScript",
    prefix: "deck-picker-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Daily submission JavaScript",
    prefix: "daily-submission-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Lantern Journal continuity JavaScript",
    prefix: "journal-continuity-",
    suffix: ".js",
    maxKb: 3
  },
  {
    label: "Daily Constellation JavaScript",
    prefix: "daily-constellation-view-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Offline continuity JavaScript",
    prefix: "offline-continuity-view-",
    suffix: ".js",
    maxKb: 3
  },
  {
    label: "Echo Postcard JavaScript",
    prefix: "echo-postcard-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Lifetime Membership JavaScript",
    prefix: "lifetime-view-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Run Records JavaScript",
    prefix: "run-records-view-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Verified Daily Board JavaScript",
    prefix: "verified-daily-board-",
    suffix: ".js",
    maxKb: 1
  },
  {
    label: "Quest Atlas opener JavaScript",
    prefix: "quest-atlas-opener-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Run Replay opener JavaScript",
    prefix: "run-replay-opener-",
    suffix: ".js",
    maxKb: 1
  },
  {
    label: "Lantern Journal render JavaScript",
    prefix: "lantern-journal-render-",
    suffix: ".js",
    maxKb: 1
  },
  {
    label: "Workshop opener JavaScript",
    prefix: "workshop-opener-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Access Settings opener JavaScript",
    prefix: "access-settings-opener-",
    suffix: ".js",
    maxKb: 1
  },
  {
    label: "Access Settings continuity JavaScript",
    prefix: "access-settings-continuity-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Daily Constellation board JavaScript",
    prefix: "daily-constellation-board-",
    suffix: ".js",
    maxKb: 1
  },
  {
    label: "Daily shell JavaScript",
    prefixes: ["daily-shell-", "daily-labyrinth-"],
    suffix: ".js",
    maxKb: 5
  },
  {
    label: "Quest sync shell JavaScript",
    prefix: "quest-sync-shell-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Run finish shell JavaScript",
    prefix: "run-finish-shell-",
    suffix: ".js",
    maxKb: 4
  },
  {
    label: "Level picker shell JavaScript",
    prefix: "level-picker-shell-",
    suffix: ".js",
    maxKb: 4
  },
  {
    label: "Journal workshop shell JavaScript",
    prefix: "journal-workshop-shell-",
    suffix: ".js",
    maxKb: 4
  },
  {
    label: "Lifetime shell JavaScript",
    prefix: "lifetime-shell-",
    suffix: ".js",
    maxKb: 3
  },
  {
    label: "Records shell JavaScript",
    prefix: "records-shell-",
    suffix: ".js",
    maxKb: 3
  },
  // Post-ready Warden pieces moved out of the game chunk; each loads at the first
  // Warden contact or the first answer, never before data-game-ready.
  {
    label: "Challenge question loop JavaScript",
    prefix: "challenge-question-loop-",
    suffix: ".js",
    maxKb: 2
  },
  {
    label: "Challenge Echo Lens JavaScript",
    prefix: "challenge-echo-lens-",
    suffix: ".js",
    maxKb: 1
  },
  // Popup board art (six figures) measures 2.84 KB gzip; the limit is that plus 10%, rounded up.
  { label: "board art JavaScript", prefix: "board-art-", suffix: ".js", maxKb: 4 },
  // Popup motion (four one-shot motions) measures 0.81 KB gzip; the limit is 2 KB.
  // The motion chunk does not load under reduced motion or reduced effects.
  { label: "motion JavaScript", prefix: "motion-", suffix: ".js", maxKb: 2 },
  { label: "optional Clerk", prefix: "clerk-", suffix: ".js", maxKb: 600 },
  // Loaded only on /admin. Budgeted from the start so phase 7's dashboard
  // grows against a number rather than unpoliced.
  { label: "admin JavaScript", prefix: "admin-controller-", suffix: ".js", maxKb: 20 },
  // Loaded only on /class. Measured 10.10 KB gzip on 2026-12-04; limit is measure plus 10%: 11.11 KB.
  { label: "classroom JavaScript", prefix: "classroom-controller-", suffix: ".js", maxKb: 11.11 },
  // Exists only when VITE_SENTRY_DSN was set at build time; an unset DSN
  // eliminates the chunk, so absence is a pass, not a missing asset.
  {
    label: "optional Sentry",
    prefix: "error-reporting-",
    suffix: ".js",
    maxKb: 120,
    optional: true
  },
  // New row for the quest-rules chunk (6.47 KB gzip measured on 2026-11-30), limit measure plus 10%: 7.12 KB. Plan docs/plans/2026-11-26-premium-rebuild.md line 236.
  { label: "quest rules JavaScript", prefix: "quest-rules-", suffix: ".js", maxKb: 7.12 },
  // Every JavaScript chunk that no row above holds. A new chunk lands here
  // until it gets its own row, so no chunk ships unmeasured. The limit is the
  // measured sum plus 5%, rounded up to 0.01 KB.
  // Raw measure: 73.15 KB gzip on 2026-12-04 after classroom-controller moved to its own row.
  // Limit moves from 82.25 KB to 76.81 KB: 73.15 KB measured plus 5% rounds up to 76.81 KB.
  { label: "Other JavaScript", others: true, suffix: ".js", maxKb: 76.81 }
];

/**
 * Hash key of a chunk: its bytes without the `sourceMappingURL` line, so two
 * chunks that differ only in that comment count one time.
 *
 * @param {Buffer} bytes
 */
function contentKey(bytes) {
  return bytes
    .toString("utf8")
    .replace(/^\/\/# sourceMappingURL=.*$/gm, "")
    .trimEnd();
}

/** The budget row that names the chunks a Run loads before `data-game-ready`. */
export const RUN_START_ROWS = budgets.filter((row) => row.label === "Run start shared JavaScript");

/**
 * True when a budget row other than `Other JavaScript` names the chunk. A
 * chunk that only the `others` row holds ships without its own measure. The
 * offline package sync and the offline e2e call it with `RUN_START_ROWS`.
 *
 * @param {string} name chunk file name, such as `main-abc.js`
 * @param {BudgetRow[]} [rows]
 */
export function isChunkHeldByRow(name, rows = budgets) {
  return rows.some(
    (row) =>
      !row.others &&
      name.endsWith(row.suffix) &&
      [...(row.prefixes ?? [row.prefix]), ...(row.largerOf ?? [])].some(
        (prefix) => prefix && name.startsWith(prefix)
      )
  );
}

/**
 * Measures every budget row against the chunks in one directory. A row sums
 * every chunk that matches one of its prefixes; chunks with equal content
 * count one time. The `others` row sums each chunk no other row holds.
 *
 * @param {string} directory
 * @param {BudgetRow[]} [rows]
 * @returns {Promise<Array<{ label: string, gzipKb: number, maxKb: number, status: "pass" | "over" | "skip" }>>}
 */
export async function measureBundle(directory, rows = budgets) {
  const names = await readdir(directory);
  const held = new Set();
  /** @param {string[]} chosen */
  const sumGzip = async (chosen) => {
    const seen = new Set();
    let gzipKb = 0;
    for (const file of chosen) {
      const bytes = await readFile(join(directory, file));
      const key = contentKey(bytes);
      if (seen.has(key)) continue;
      seen.add(key);
      gzipKb += gzipSync(bytes).byteLength / 1024;
    }
    return gzipKb;
  };
  /**
   * The larger engine generation of a `largerOf` row: its biggest chunk, plus every engine chunk the row holds.
   * @param {BudgetRow} budget
   */
  const largestEngineChunk = async (budget) => {
    /** @type {{ largest: string[], held: string[], size: number }} */
    const choice = { largest: [], held: [], size: -1 };
    if (!budget.largerOf) {
      return choice;
    }
    for (const prefix of budget.largerOf) {
      for (const name of names.filter(
        (file) => file.startsWith(prefix) && file.endsWith(budget.suffix)
      )) {
        choice.held.push(name);
        const size = gzipSync(await readFile(join(directory, name))).byteLength;
        if (size > choice.size) {
          choice.size = size;
          choice.largest = [name];
        }
      }
    }
    if (choice.largest.length === 0) {
      throw new Error(
        `Could not find ${budget.label} engine in dist/assets (${budget.largerOf.join(", ")}).`
      );
    }
    return choice;
  };
  /** @type {Array<{ label: string, gzipKb: number, maxKb: number, status: "pass" | "over" | "skip" }>} */
  const results = [];
  for (const budget of rows.filter((row) => !row.others)) {
    const prefixes = /** @type {string[]} */ (budget.prefixes ?? [budget.prefix]);
    const matched = prefixes.map((prefix) =>
      names.filter(
        (name) => name.startsWith(prefix) && name.endsWith(budget.suffix)
      )
    );
    if (matched.some((group) => group.length === 0)) {
      // An optional row skips only when none of its chunks exist. A partly built
      // row fails, so no chunk ships without a measure.
      if (budget.optional && matched.every((group) => group.length === 0)) {
        results.push({ label: budget.label, gzipKb: 0, maxKb: budget.maxKb, status: "skip" });
        continue;
      }
      const missing = prefixes.filter((_, at) => matched[at].length === 0);
      throw new Error(
        `Could not find ${budget.label} in dist/assets (${missing.join(", ")}).`
      );
    }
    const chosen = matched.flat();
    const engineChoice = await largestEngineChunk(budget);
    if (!budget.overlap) {
      for (const file of chosen) held.add(file);
      for (const file of engineChoice.held) held.add(file);
    }
    const gzipKb = await sumGzip([...chosen, ...engineChoice.largest]);
    results.push({
      label: budget.label,
      gzipKb,
      maxKb: budget.maxKb,
      status: gzipKb > budget.maxKb ? "over" : "pass"
    });
  }
  for (const budget of rows.filter((row) => row.others)) {
    // Rows held by a prefix of another row are not "other", whatever their suffix.
    const rest = names.filter(
      (name) => name.endsWith(budget.suffix) && !held.has(name)
    );
    const gzipKb = await sumGzip(rest);
    results.push({
      label: budget.label,
      gzipKb,
      maxKb: budget.maxKb,
      status: gzipKb > budget.maxKb ? "over" : "pass"
    });
  }
  return results;
}

async function main() {
  const assetsDirectory = new URL("../dist/assets/", import.meta.url);
  const files = await readdir(assetsDirectory);
  let failed = false;
  for (const row of await measureBundle(fileURLToPath(assetsDirectory))) {
    const result = `${row.label}: ${row.gzipKb.toFixed(2)} KB gzip / ${row.maxKb} KB`;
    if (row.status === "skip") {
      process.stdout.write(`SKIP ${row.label}: not built
`);
    } else if (row.status === "over") {
      failed = true;
      process.stderr.write(`OVER ${result}
`);
    } else {
      process.stdout.write(`PASS ${result}
`);
    }
  }
  // index.html loads the entry chunk. A dynamic-import preload map that names
  // it again adds a <link rel="modulepreload"> that is never used.
  for (const file of files.filter((name) => name.endsWith(".js"))) {
    const source = await readFile(new URL(file, assetsDirectory), "utf8");
    if (/"assets\/index-[^"]*\.js"/.test(source)) {
      failed = true;
      process.stderr.write(`PRELOAD ${file} lists the entry chunk in its preload map
`);
    }
  }
  if (failed) {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((error) => {
    console.error(`Bundle budget check failed: ${error.message}`);
    process.exitCode = 1;
  });
}
