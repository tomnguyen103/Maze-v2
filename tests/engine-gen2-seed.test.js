import { describe, expect, it } from "vitest";
import { createRun } from "../src/game/engine-gen2/entry.js";
import { normalizeSeed } from "../src/game/engine-gen2/helpers.js";
import { linkSeed } from "../src/game/engine-gen1/helpers.js";
import { offlineReplayConfigFor, ReplayInputError, verifyRunReplay } from "../server/run-replay.js";

// The stored seed pattern of db/migrations/0024 line 32 (VARCHAR 24).
const STORED_SEED = /^[A-Z0-9]+(-[A-Z0-9]+)*$/;
const MAX_SEED_LENGTH = 24;

/** @param {number} state A fixed PRNG, so the property test gives the same texts on every machine. */
function mulberry32(state) {
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ALPHABET = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789---  _.é日本😀\n\t"];

/** @param {() => number} random */
function randomText(random) {
  const length = Math.floor(random() * 40);
  let text = "";
  for (let index = 0; index < length; index += 1) text += ALPHABET[Math.floor(random() * ALPHABET.length)];
  return text;
}

describe("E0e seed rule (N-18, #297)", () => {
  it("N-18 10,000 random texts: each output matches the stored seed pattern or is a refusal, and is repeatable", () => {
    const random = mulberry32(0x0e0e0297);
    let kept = 0;
    for (let count = 0; count < 10000; count += 1) {
      const text = randomText(random);
      const output = normalizeSeed(text);
      expect(normalizeSeed(text)).toBe(output);
      if (output === "") continue;
      kept += 1;
      expect(output).toMatch(STORED_SEED);
      expect(output.length).toBeLessThanOrEqual(MAX_SEED_LENGTH);
      // A kept seed is the input itself: nothing is cut, replaced, or case-folded.
      expect(output).toBe(text);
    }
    expect(kept).toBeGreaterThan(0);
  });

  it.each([
    ["an empty seed", ""],
    ["a seed of dashes", "---"],
    ["a non-ASCII seed", "日本語"],
    ["a lowercase seed", "ash-vault-07"],
    ["a seed with a space", "ASH VAULT"],
    ["a seed with an edge dash", "-ASH"],
    ["an over-length seed", "A".repeat(MAX_SEED_LENGTH + 1)]
  ])("N-18 refuses %s", (_name, seed) => {
    expect(normalizeSeed(seed)).toBe("");
    expect(() => createRun(seed, {})).toThrow("needs a seed");
  });

  it("N-18 keeps a 24-character seed and a seed from the shell producer", () => {
    expect(normalizeSeed("A".repeat(MAX_SEED_LENGTH))).toBe("A".repeat(MAX_SEED_LENGTH));
    expect(normalizeSeed("ASH-VAULT-07")).toBe("ASH-VAULT-07");
  });

  it("N-18 server replay maps a refused seed to ReplayInputError", () => {
    const config = offlineReplayConfigFor("bright-start", 1, "classic-v2");
    const log = { version: 1, actions: [{ type: "move", direction: "up", elapsedMs: 100 }] };
    for (const seed of ["ash-vault-07", "", "A".repeat(MAX_SEED_LENGTH + 1)]) {
      expect(() => verifyRunReplay(log, { seed, config }), seed).toThrow(new ReplayInputError("This Run's seed is missing or unusable."));
    }
  });
});

describe("E0e share link seed (#297)", () => {
  it("cleans a link seed into the form that each engine generation accepts", () => {
    expect(linkSeed(" ash vault 07 ")).toBe("ASH-VAULT-07");
    expect(linkSeed("abc")).toBe("ABC");
  });

  it.each([
    ["no seed", null],
    ["a seed that cleans to nothing", "---"],
    ["a seed with a double dash", "a--b"],
    ["a seed whose 24-character cut ends in a dash", `${"A".repeat(23)}-B`]
  ])("gives null for %s", (_name, raw) => {
    expect(linkSeed(raw)).toBeNull();
  });

  it("gives null or a seed that the generation 2 engine keeps, for 10,000 random texts", () => {
    const random = mulberry32(0x11e5eed);
    for (let count = 0; count < 10000; count += 1) {
      const seed = linkSeed(randomText(random));
      if (seed !== null) expect(normalizeSeed(seed)).toBe(seed);
    }
  });
});
