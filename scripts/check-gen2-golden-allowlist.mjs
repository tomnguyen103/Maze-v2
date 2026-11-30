import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The generation 2 golden gate (E0e). A changed golden hash fails unless the
 * allowlist of this branch names its id. An id that `main` already allows
 * permits nothing, so an old entry cannot hide a new change. When the manifest
 * on `main` holds `frozen: true`, every changed id fails.
 *
 * @typedef {{ frozen?: boolean, logs: { id: string, hash: string }[] }} Manifest
 * @typedef {{ ids: string[] }} Allowlist
 */

const MANIFEST = "tests/fixtures/gen2-golden-manifest.json";
const ALLOWLIST = "tests/fixtures/gen2-golden-allowlist.json";

/**
 * @param {{ mainManifest: Manifest | null, mainAllowlist: Allowlist | null, manifest: Manifest, allowlist: Allowlist }} input
 * @returns {string[]} one line per failure
 */
export function check({ mainManifest, mainAllowlist, manifest, allowlist }) {
  const before = new Map((mainManifest?.logs ?? []).map(({ id, hash }) => [id, hash]));
  const after = new Map(manifest.logs.map(({ id, hash }) => [id, hash]));
  const changed = [...before].filter(([id, hash]) => after.get(id) !== hash).map(([id]) => id);
  const oldIds = new Set(mainAllowlist?.ids ?? []);
  const allowed = new Set(allowlist.ids.filter((id) => !oldIds.has(id)));
  return changed.flatMap((id) => {
    if (mainManifest?.frozen === true) return [`${id}: the golden logs on main are frozen.`];
    return allowed.has(id) ? [] : [`${id}: the hash changed and the allowlist does not name it.`];
  });
}

/** @param {string} path */
function onMain(path) {
  try {
    return JSON.parse(execFileSync("git", ["show", `main:${path}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }));
  } catch {
    // The file is absent on main, so the branch adds it.
    return null;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!existsSync(MANIFEST)) {
    console.error(`gen2 golden gate FAILED: ${MANIFEST} is missing.`);
    process.exit(1);
  }
  const failures = check({
    mainManifest: onMain(MANIFEST),
    mainAllowlist: onMain(ALLOWLIST),
    manifest: JSON.parse(readFileSync(MANIFEST, "utf8")),
    allowlist: JSON.parse(readFileSync(ALLOWLIST, "utf8"))
  });
  if (failures.length > 0) {
    console.error(`gen2 golden gate FAILED:\n${failures.join("\n")}`);
    process.exit(1);
  }
  console.log("gen2 golden gate: ok");
}
