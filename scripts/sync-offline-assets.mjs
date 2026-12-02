import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizeOfflineAssetPackage } from "../shared/offline-asset-package.js";
import { RUN_START_ROWS, isChunkHeldByRow } from "./check-bundle-budget.mjs";

/**
 * Keeps `OFFLINE_ASSET_PACKAGE` in step with the Vite build. Continue Offline
 * pins only the URLs the package lists, so a lazy chunk the package misses
 * fails to load with no network. This script reads the build manifest, lists
 * every file a Run needs, and writes that package to
 * `dist/.vite/offline-asset-package.json` for the operator to copy. When
 * `OFFLINE_ASSET_PACKAGE` is set, it also fails on every file the variable misses.
 *
 * @typedef {{ file: string, imports?: string[], dynamicImports?: string[], css?: string[], assets?: string[] }} ManifestChunk
 */

const ENGINE_HANDLE_PREFIX = "assets/engine-handle-";
const FONT_PATTERN = /[.]woff2?$/;
/** The page URLs a reload opens offline. The worker matches a navigation without its query string. */
const NAVIGATION_URLS = ["/", "/play"];
/**
 * Lazy modules an offline Run loads outside the Run start row: the offline
 * continuity offer, the Campfire resume, the Run finish and records shells,
 * and the shell chunks that a Quest, Daily, or demo Run imports before
 * `data-game-ready`.
 */
const OFFLINE_ENTRY_KEYS = [
  "src/game/offline-continuity-bridge.js",
  "src/game/offline-continuity-runtime.js",
  "src/game/offline-continuity-view.js",
  "src/game/active-run-recovery.js",
  "src/game/region-theme.js",
  "src/game/fossil-runtime.js",
  "src/game/shell/daily-shell.js",
  "src/game/shell/level-picker-shell.js",
  "src/game/shell/records-shell.js",
  "src/game/shell/run-records-view.js",
  "src/game/shell/run-records-view.js?retry=1",
  "src/game/shell/run-finish-shell.js",
  // A Run end writes its records and a Pulse or Challenge draws its board marks from these chunks.
  "src/game/shell/terminal-outcome.js",
  "src/game/shell/terminal-outcome.js?retry=1",
  "src/game/canvas-late-marks.js",
  "src/game/canvas-late-marks.js?retry=1",
  // A Warden contact and its answer load these with no network.
  "src/game/shell/challenge-question-loop.js",
  "src/game/shell/challenge-question-loop.js?retry=1",
  "src/game/shell/challenge-echo-lens.js",
  "src/game/shell/challenge-echo-lens.js?retry=1",
  "src/player/deck-picker.js",
  // Quest sync imports the controller under one query per reason, and each query builds its own chunk.
  "src/player/quest-continuity-controller.js",
  "src/player/quest-continuity-controller.js?retry=new-quest",
  "src/player/quest-continuity-controller.js?retry=online",
  "src/player/quest-continuity-controller.js?retry=terminal"
];

/**
 * @param {Record<string, ManifestChunk>} manifest
 * @param {string[]} keys
 * @param {Set<string>} files
 */
function addStaticClosure(manifest, keys, files) {
  const seen = new Set();
  const visit = (/** @type {string} */ key) => {
    const chunk = manifest[key];
    if (!chunk) {
      throw new Error(`Build manifest has no entry "${key}".`);
    }
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    files.add(chunk.file);
    for (const file of [...(chunk.css ?? []), ...(chunk.assets ?? [])]) {
      files.add(file);
    }
    (chunk.imports ?? []).forEach(visit);
  };
  keys.forEach(visit);
}

/**
 * Every same-origin URL an offline Run loads: the page URLs, the page entry
 * and the game entry with their static imports, the lazy engine chunk, the
 * offline continuity modules, and every other chunk the Run start budget row
 * names, each with its static imports, the stylesheets, and the Popup fonts. The Run start row keeps the package
 * under the 128-asset limit that a full import closure would pass.
 *
 * @param {Record<string, ManifestChunk>} manifest
 * @param {string[]} assetFiles file names inside `dist/assets`
 * @param {typeof RUN_START_ROWS} runStartRows
 */
export function requiredOfflineUrls(manifest, assetFiles, runStartRows = RUN_START_ROWS) {
  if (runStartRows.length === 0) {
    throw new Error("The bundle budget has no Run start row.");
  }
  const handleKey = Object.keys(manifest).find((key) =>
    manifest[key].file.startsWith(ENGINE_HANDLE_PREFIX)
  );
  if (!handleKey) {
    throw new Error("Build manifest has no engine handle chunk.");
  }
  const engineKeys = manifest[handleKey].dynamicImports ?? [];
  if (engineKeys.length === 0) {
    throw new Error("The engine handle chunk imports no engine chunk.");
  }
  const runStartKeys = Object.keys(manifest).filter((key) =>
    isChunkHeldByRow(manifest[key].file.slice("assets/".length), runStartRows)
  );
  const files = new Set();
  addStaticClosure(
    manifest,
    [
      "index.html",
      "src/main.js",
      handleKey,
      ...engineKeys,
      ...OFFLINE_ENTRY_KEYS,
      ...runStartKeys
    ],
    files
  );
  for (const name of assetFiles) {
    if (FONT_PATTERN.test(name)) {
      files.add(`assets/${name}`);
    }
  }
  return [...NAVIGATION_URLS, ...[...files].sort().map((file) => `/${file}`)];
}

/**
 * @param {Record<string, ManifestChunk>} manifest
 * @param {string[]} assetFiles
 */
export function buildOfflineAssetPackage(manifest, assetFiles) {
  const urls = requiredOfflineUrls(manifest, assetFiles);
  const version = createHash("sha256").update(urls.join("\n")).digest("hex").slice(0, 16);
  return normalizeOfflineAssetPackage({
    version,
    assets: urls.map((url) => ({ url, scope: "public" }))
  });
}

/**
 * Lists the required URLs a configured package leaves out.
 *
 * @param {string} configured the `OFFLINE_ASSET_PACKAGE` JSON text
 * @param {string[]} required
 */
export function missingOfflineUrls(configured, required) {
  const listed = new Set(
    normalizeOfflineAssetPackage(JSON.parse(configured)).assets.map((asset) => asset.url)
  );
  return required.filter((url) => !listed.has(url));
}

async function main() {
  const dist = fileURLToPath(new URL("../dist/", import.meta.url));
  const manifest = JSON.parse(await readFile(join(dist, ".vite/manifest.json"), "utf8"));
  const assetFiles = await readdir(join(dist, "assets"));
  const assetPackage = buildOfflineAssetPackage(manifest, assetFiles);
  await writeFile(
    join(dist, ".vite/offline-asset-package.json"),
    `${JSON.stringify(assetPackage)}\n`
  );
  const configured = process.env.OFFLINE_ASSET_PACKAGE;
  if (configured) {
    const missing = missingOfflineUrls(
      configured,
      assetPackage.assets.map((asset) => asset.url)
    );
    if (missing.length > 0) {
      process.stderr.write(
        `OFFLINE_ASSET_PACKAGE misses ${missing.length} build file(s):\n${missing.join("\n")}\n`
      );
      process.exitCode = 1;
      return;
    }
  }
  process.stdout.write(
    `PASS offline asset package: ${assetPackage.assets.length} assets, version ${assetPackage.version}${configured ? "" : " (OFFLINE_ASSET_PACKAGE not set, nothing to compare)"}\n`
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
