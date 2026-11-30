import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { check } from "../scripts/check-gen2-golden-allowlist.mjs";
import {
  ALLOWLIST_FILE,
  FIXTURE_DIR,
  GEN2_GOLDEN_SPECS,
  MANIFEST_FILE,
  goldenConfig,
  recordGen2Golden
} from "../scripts/generate-gen2-golden.mjs";
import { hashRunState } from "../scripts/generate-golden-run-logs.mjs";
import { verifyRunReplay } from "../server/run-replay.js";

/** @param {string} file */
const readFixture = (file) => JSON.parse(readFileSync(FIXTURE_DIR + file, "utf8"));
const manifest = readFixture(MANIFEST_FILE);

describe("E0e gen2 golden logs", () => {
  it("names one log per successor revision, and the manifest holds each hash", () => {
    expect(manifest.frozen).toBe(false);
    expect(manifest.logs.map((/** @type {{ id: string }} */ log) => log.id)).toEqual(GEN2_GOLDEN_SPECS.map(({ id }) => id));
  });

  it.each(GEN2_GOLDEN_SPECS)("$id: the stored log replays to the stored final state hash", (spec) => {
    const golden = readFixture(`gen2-golden-${spec.revision}.json`);
    expect(manifest.logs).toContainEqual({ id: golden.id, hash: golden.hash });
    /** @type {any} */
    let last;
    const result = verifyRunReplay(golden.log, {
      seed: golden.seed,
      config: goldenConfig(spec),
      onStep: (run) => {
        last = run;
      }
    });
    expect(result.status).toBe("won");
    expect(hashRunState(last).hash).toBe(golden.hash);
  });

  it("records the same log again from the engine", () => {
    const [spec] = GEN2_GOLDEN_SPECS;
    expect(recordGen2Golden(spec)).toEqual(readFixture(`gen2-golden-${spec.revision}.json`));
  });

  it("starts with an empty allowlist", () => {
    expect(readFixture(ALLOWLIST_FILE)).toEqual({ ids: [] });
  });
});

describe("E0e gen2 golden allowlist gate", () => {
  const main = { frozen: false, logs: [{ id: "a", hash: "1" }, { id: "b", hash: "2" }] };
  const same = { ids: [] };

  it("passes when no hash changed, and when the branch adds an id", () => {
    const added = { frozen: false, logs: [...main.logs, { id: "c", hash: "3" }] };
    expect(check({ mainManifest: main, mainAllowlist: same, manifest: added, allowlist: same })).toEqual([]);
  });

  it("passes when the manifest is absent on main", () => {
    expect(check({ mainManifest: null, mainAllowlist: null, manifest: main, allowlist: same })).toEqual([]);
  });

  it("fails a changed id that the allowlist does not name", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: main, mainAllowlist: same, manifest: changed, allowlist: same })).toEqual([
      "a: the hash changed and the allowlist does not name it."
    ]);
  });

  it("passes a changed id that this branch adds to the allowlist", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: main, mainAllowlist: same, manifest: changed, allowlist: { ids: ["a"] } })).toEqual([]);
  });

  it("fails a removed id", () => {
    const removed = { frozen: false, logs: [main.logs[1]] };
    expect(check({ mainManifest: main, mainAllowlist: same, manifest: removed, allowlist: same })).toHaveLength(1);
  });

  it("lets an entry that main already holds permit nothing", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(
      check({ mainManifest: main, mainAllowlist: { ids: ["a"] }, manifest: changed, allowlist: { ids: ["a"] } })
    ).toHaveLength(1);
  });

  it("fails every changed id when main is frozen", () => {
    const frozen = { ...main, frozen: true };
    const changed = { frozen: true, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: frozen, mainAllowlist: same, manifest: changed, allowlist: { ids: ["a"] } })).toEqual([
      "a: the golden logs on main are frozen."
    ]);
  });
});
