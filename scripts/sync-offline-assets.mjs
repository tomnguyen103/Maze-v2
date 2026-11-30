import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizeOfflineAssetPackage } from "../shared/offline-asset-package.js";

/**
 * Keeps `OFFLINE_ASSET_PACKAGE` in step with the Vite build. Continue Offline
 * pins only the URLs the package lists, so a lazy chunk the package misses
 * fails to load with no network. This script reads the build manifest, lists
 * every file a Run needs, and checks a configured package against that list.
 *
 * @typedef {{ file: string, imports?: string[], dynamicImports?: string[], css?: string[], assets?: string[] }} ManifestChunk
 */

const ENGINE_HANDLE_PREFIX = "assets/engine-handle-";
const FONT_PATTERN = /[.]woff2?$/;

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
 * Every same-origin URL an offline Run loads: the page entry and the game
 * entry with their static imports, the lazy engine chunk with its static
 * imports, the stylesheets, and the Popup fonts.
 *
 * @param {Record<string, ManifestChunk>} manifest
 * @param {string[]} assetFiles file names inside `dist/assets`
 */
export function requiredOfflineUrls(manifest, assetFiles) {
  const handleKey = Object.keys(manifest).find((key) =>
    manifest[key].file.startsWith(ENGINE_HANDLE_PREFIX)
  );
  if (!handleKey) {
    throw new Error("Build manifest has no engine handle chunk.");
  }
  // The `?retry=` copy is a second download after a failure, never needed offline.
  const engineKeys = (manifest[handleKey].dynamicImports ?? []).filter(
    (key) => !key.includes("?retry=")
  );
  if (engineKeys.length === 0) {
    throw new Error("The engine handle chunk imports no engine chunk.");
  }
  const files = new Set();
  addStaticClosure(manifest, ["index.html", "src/main.js", handleKey, ...engineKeys], files);
  for (const name of assetFiles) {
    if (FONT_PATTERN.test(name)) {
      files.add(`assets/${name}`);
    }
  }
  return [...files].sort().map((file) => `/${file}`);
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
