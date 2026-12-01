import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { baseRef, check, onMain } from "../scripts/check-gen2-golden-allowlist.mjs";
import {
  ALLOWLIST_FILE,
  FIXTURE_DIR,
  GEN2_GOLDEN_SPECS,
  GOLDEN_QUESTION,
  MANIFEST_FILE,
  fixtureName,
  goldenConfig,
  recordGen2Golden
} from "../scripts/generate-gen2-golden.mjs";
import { hashRunState } from "../scripts/generate-golden-run-logs.mjs";
import { verifyRunReplay } from "../server/run-replay.js";

/** @param {string} file */
const readFixture = (file) => JSON.parse(readFileSync(FIXTURE_DIR + file, "utf8"));
const manifest = readFixture(MANIFEST_FILE);

describe("E0e gen2 golden logs", () => {
  it("names a Wardenless and a Warden log per successor revision, and the manifest holds each hash", () => {
    expect(manifest.frozen).toBe(true);
    expect(manifest.logs.map((/** @type {{ id: string }} */ log) => log.id)).toEqual(GEN2_GOLDEN_SPECS.map(({ id }) => id));
  });

  it.each(GEN2_GOLDEN_SPECS)("$id: the stored log replays to the stored final state hash", (spec) => {
    const golden = readFixture(fixtureName(spec));
    expect(manifest.logs).toContainEqual({ id: golden.id, hash: golden.hash });
    /** @type {any} */
    let last;
    const result = verifyRunReplay(golden.log, {
      seed: golden.seed,
      config: goldenConfig(spec),
      questionFor: () => GOLDEN_QUESTION,
      onStep: (run) => {
        last = run;
      }
    });
    expect(result.status).toBe("won");
    expect(hashRunState(last).hash).toBe(golden.hash);
    if (!spec.wardens) return;
    const answers = golden.log.actions.filter((/** @type {{ type: string }} */ action) => action.type === "answer-question");
    // Classic holds no Question, so its Warden log shows a contact as lost Vitality and holds no answer.
    expect(answers.length > 0).toBe(spec.revision !== "classic-v2");
    expect(last.explorer.vitality < goldenConfig(spec).vitality || answers.length > 0).toBe(true);
  });

  it("records the same log again from the engine", () => {
    for (const spec of GEN2_GOLDEN_SPECS) expect(recordGen2Golden(spec)).toEqual(readFixture(fixtureName(spec)));
  });

  // The allowlist content changes with each approved golden update, so the test checks its shape only.
  it("holds an allowlist whose ids each name a manifest log", () => {
    const { logs } = readFixture(ALLOWLIST_FILE);
    const logIds = manifest.logs.map((/** @type {{ id: string }} */ log) => log.id);
    expect(Array.isArray(logs)).toBe(true);
    for (const { id, hash } of logs) {
      expect(logIds).toContain(id);
      expect(hash).toMatch(/^[0-9a-f]{64}$/);
    }
  });
});

describe("E0e gen2 golden allowlist gate", () => {
  const main = { frozen: false, logs: [{ id: "a", hash: "1" }, { id: "b", hash: "2" }] };
  const same = { logs: [] };

  it("passes when no hash changed, and when the branch adds an id", () => {
    const added = { frozen: false, logs: [...main.logs, { id: "c", hash: "3" }] };
    expect(check({ mainManifest: main, manifest: added, allowlist: same })).toEqual([]);
  });

  it("passes a new id when main is frozen, because a new id is not a changed id", () => {
    const frozen = { ...main, frozen: true };
    const added = { frozen: true, logs: [...main.logs, { id: "c", hash: "3" }] };
    expect(check({ mainManifest: frozen, manifest: added, allowlist: same })).toEqual([]);
  });

  it("fails a manifest that unfreezes when main is frozen", () => {
    const frozen = { ...main, frozen: true };
    expect(check({ mainManifest: frozen, manifest: main, allowlist: same })).toEqual([
      "frozen: the golden logs on main are frozen, so the manifest cannot unfreeze."
    ]);
  });

  it("passes when the manifest is absent on main", () => {
    expect(check({ mainManifest: null, manifest: main, allowlist: same })).toEqual([]);
  });

  it("fails a changed id that the allowlist does not name", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: main, manifest: changed, allowlist: same })).toEqual([
      "a: the hash changed and the allowlist does not name it."
    ]);
  });

  it("passes a changed id that this branch adds to the allowlist", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: main, manifest: changed, allowlist: { logs: [{ id: "a", hash: "9" }] } })).toEqual([]);
  });

  it("fails a removed id", () => {
    const removed = { frozen: false, logs: [main.logs[1]] };
    expect(check({ mainManifest: main, manifest: removed, allowlist: same })).toHaveLength(1);
  });

  it("lets an entry that main already holds permit nothing", () => {
    const changed = { frozen: false, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(
      check({ mainManifest: main, manifest: changed, allowlist: { logs: [main.logs[0]] } })
    ).toHaveLength(1);
  });

  it("fails every changed id when main is frozen", () => {
    const frozen = { ...main, frozen: true };
    const changed = { frozen: true, logs: [{ id: "a", hash: "9" }, main.logs[1]] };
    expect(check({ mainManifest: frozen, manifest: changed, allowlist: { logs: [{ id: "a", hash: "9" }] } })).toEqual([
      "a: the golden logs on main are frozen."
    ]);
  });
});

describe("E0e gen2 golden gate base reader", () => {
  /** @param {Record<string, string | Error>} replies keyed by the joined arguments */
  const fakeGit = (replies) => (/** @type {string[]} */ args) => {
    const reply = replies[args.join(" ")];
    if (reply === undefined || reply instanceof Error) throw reply ?? new Error(`unexpected ${args.join(" ")}`);
    return reply;
  };
  const PATH = "tests/fixtures/x.json";
  const verify = (/** @type {string} */ ref) => `rev-parse --verify --quiet ${ref}^{commit}`;

  it("prefers origin/main, then main", () => {
    expect(baseRef(fakeGit({ [verify("origin/main")]: "" }))).toBe("origin/main");
    expect(baseRef(fakeGit({ [verify("main")]: "" }))).toBe("main");
  });

  it("fails when no base ref exists", () => {
    expect(() => baseRef(fakeGit({}))).toThrow(/neither origin\/main nor main/);
  });

  it("returns null only when the path is not in the base tree", () => {
    expect(onMain(PATH, fakeGit({ [verify("origin/main")]: "", [`ls-tree --name-only origin/main -- ${PATH}`]: "" }))).toBeNull();
  });

  it("reads the JSON of a path in the base tree", () => {
    const run = fakeGit({
      [verify("origin/main")]: "",
      [`ls-tree --name-only origin/main -- ${PATH}`]: `${PATH}
`,
      [`show origin/main:${PATH}`]: '{"ids":["a"]}'
    });
    expect(onMain(PATH, run)).toEqual({ ids: ["a"] });
  });

  it("throws on a git failure instead of reading null", () => {
    const run = fakeGit({ [verify("origin/main")]: "", [`ls-tree --name-only origin/main -- ${PATH}`]: new Error("fatal: boom") });
    expect(() => onMain(PATH, run)).toThrow("fatal: boom");
  });

  it("throws on malformed JSON on the base ref", () => {
    const run = fakeGit({
      [verify("origin/main")]: "",
      [`ls-tree --name-only origin/main -- ${PATH}`]: `${PATH}
`,
      [`show origin/main:${PATH}`]: "{not json"
    });
    expect(() => onMain(PATH, run)).toThrow(/cannot be read/);
  });

  it("throws when no base ref exists", () => {
    expect(() => onMain(PATH, fakeGit({}))).toThrow(/neither origin\/main nor main/);
  });
});
