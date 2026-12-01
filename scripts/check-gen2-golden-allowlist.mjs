import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

/**
 * The generation 2 golden gate (E0e). A changed golden hash fails unless the
 * allowlist of this branch names its id with the new hash. An entry that `main`
 * already holds names the hash on `main`, so it permits no new change. When the
 * manifest on `main` holds `frozen: true`, every changed id fails.
 *
 * @typedef {{ frozen?: boolean, logs: { id: string, hash: string }[] }} Manifest
 * @typedef {{ logs: { id: string, hash: string }[] }} Allowlist
 */

const MANIFEST = "tests/fixtures/gen2-golden-manifest.json";
const ALLOWLIST = "tests/fixtures/gen2-golden-allowlist.json";

/**
 * @param {{ mainManifest: Manifest | null, manifest: Manifest, allowlist: Allowlist }} input
 * @returns {string[]} one line per failure
 */
export function check({ mainManifest, manifest, allowlist }) {
  const before = new Map((mainManifest?.logs ?? []).map(({ id, hash }) => [id, hash]));
  const after = new Map(manifest.logs.map(({ id, hash }) => [id, hash]));
  const changed = [...before].filter(([id, hash]) => after.get(id) !== hash).map(([id]) => id);
  const allowed = new Set(allowlist.logs.map(({ id, hash }) => `${id}@${hash}`));
  const unfrozen = mainManifest?.frozen === true && manifest.frozen !== true ? ["frozen: the golden logs on main are frozen, so the manifest cannot unfreeze."] : [];
  return [...unfrozen, ...changed.flatMap((id) => {
    if (mainManifest?.frozen === true) return [`${id}: the golden logs on main are frozen.`];
    return allowed.has(`${id}@${after.get(id)}`) ? [] : [`${id}: the hash changed and the allowlist does not name it.`];
  })];
}

/** @typedef {(args: string[]) => string} Git runs `git` with the arguments and returns stdout; it throws on a non-zero exit. */

/** @type {Git} */
const git = (args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/**
 * The ref that holds the base: `origin/main` when it exists, else `main`.
 *
 * @param {Git} [run]
 * @returns {string}
 */
export function baseRef(run = git) {
  for (const ref of ["origin/main", "main"]) {
    try {
      run(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
      return ref;
    } catch {
      // Try the next ref.
    }
  }
  throw new Error("neither origin/main nor main exists, so the base of the golden logs is unknown.");
}

/**
 * The parsed JSON of a path on the base ref. Only "the path is not in the base
 * tree" gives `null`. A git failure or malformed JSON throws.
 *
 * @param {string} path
 * @param {Git} [run]
 */
export function onMain(path, run = git) {
  const ref = baseRef(run);
  if (run(["ls-tree", "--name-only", ref, "--", path]).trim() === "") return null;
  try {
    return JSON.parse(run(["show", `${ref}:${path}`]));
  } catch (error) {
    throw new Error(`${path} on ${ref} cannot be read: ${error instanceof Error ? error.message : error}`, { cause: error });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (!existsSync(MANIFEST)) {
    console.error(`gen2 golden gate FAILED: ${MANIFEST} is missing.`);
    process.exit(1);
  }
  /** @type {string[]} */
  let failures;
  try {
    failures = check({
      mainManifest: onMain(MANIFEST),
      manifest: JSON.parse(readFileSync(MANIFEST, "utf8")),
      allowlist: JSON.parse(readFileSync(ALLOWLIST, "utf8"))
    });
  } catch (error) {
    console.error(`gen2 golden gate FAILED: ${error instanceof Error ? error.message : error}`);
    process.exit(1);
  }
  if (failures.length > 0) {
    console.error(`gen2 golden gate FAILED:\n${failures.join("\n")}`);
    process.exit(1);
  }
  console.log("gen2 golden gate: ok");
}
