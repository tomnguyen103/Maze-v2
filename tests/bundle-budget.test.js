import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { measureBundle } from "../scripts/check-bundle-budget.mjs";

describe("bundle budget", () => {
  it("US-04.7 pins the game JavaScript row at 42 KB gzip", () => {
    const script = readFileSync("scripts/check-bundle-budget.mjs", "utf8");
    const row = script.slice(script.indexOf('label: "game JavaScript"'));
    // Read the whole literal, so a value such as 42.5 or 42e3 fails the pin.
    expect(Number(row.match(/maxKb:\s*([^\s,}]+)/)?.[1])).toBe(42);
  });
});

describe("bundle measure", () => {
  /** @param {Record<string, string>} chunks */
  function fixture(chunks) {
    const directory = mkdtempSync(join(tmpdir(), "echo-maze-bundle-"));
    for (const [name, text] of Object.entries(chunks)) {
      writeFileSync(join(directory, name), text);
    }
    return directory;
  }
  const body = (/** @type {string} */ seed) =>
    Array.from({ length: 400 }, (_, at) => `export const ${seed}${at} = ${at * 7919 % 10007};`).join("\n");
  const rows = (/** @type {number} */ otherKb) => [
    { label: "alpha", prefix: "alpha-", suffix: ".js", maxKb: 50 },
    { label: "Other JavaScript", others: true, suffix: ".js", maxKb: otherKb }
  ];

  it("US-03.2 counts two chunks of equal bytes one time, ignoring the sourceMappingURL line", async () => {
    const text = body("a");
    const directory = fixture({
      "alpha-1.js": `${text}\n//# sourceMappingURL=alpha-1.js.map`,
      "alpha-2.js": `${text}\n//# sourceMappingURL=alpha-2.js.map`
    });
    const single = fixture({
      "alpha-1.js": `${text}
//# sourceMappingURL=alpha-1.js.map`
    });
    try {
      const [two] = await measureBundle(directory, rows(5));
      const [one] = await measureBundle(single, rows(5));
      expect(two.gzipKb).toBeGreaterThan(0);
      expect(Math.abs(two.gzipKb - one.gzipKb)).toBeLessThan(0.01);
    } finally {
      rmSync(directory, { force: true, recursive: true });
      rmSync(single, { force: true, recursive: true });
    }
  });

  it("US-03.2 sums chunks of one row that differ", async () => {
    const directory = fixture({
      "alpha-1.js": body("a"),
      "alpha-2.js": body("b")
    });
    const single = fixture({ "alpha-1.js": body("a") });
    try {
      const [two] = await measureBundle(directory, rows(5));
      const [one] = await measureBundle(single, rows(5));
      expect(two.gzipKb).toBeGreaterThan(one.gzipKb * 1.5);
    } finally {
      rmSync(directory, { force: true, recursive: true });
      rmSync(single, { force: true, recursive: true });
    }
  });

  it("US-03.3 measures a chunk no row holds as Other JavaScript and passes it inside the limit", async () => {
    const directory = fixture({ "alpha-1.js": body("a"), "stray-9.js": body("s") });
    try {
      const results = await measureBundle(directory, rows(50));
      const other = results.find((row) => row.label === "Other JavaScript");
      expect(other?.gzipKb).toBeGreaterThan(0);
      expect(other?.status).toBe("pass");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("US-03.3 fails an Other JavaScript chunk over its limit", async () => {
    const directory = fixture({ "alpha-1.js": body("a"), "stray-9.js": body("s") });
    try {
      const results = await measureBundle(directory, rows(0.01));
      expect(results.find((row) => row.label === "Other JavaScript")?.status).toBe("over");
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("US-03.3 keeps a chunk a row holds out of Other JavaScript", async () => {
    const directory = fixture({ "alpha-1.js": body("a") });
    try {
      const results = await measureBundle(directory, rows(0));
      expect(results.find((row) => row.label === "Other JavaScript")?.gzipKb).toBe(0);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });

  it("US-03.3 keeps the matched chunks of a partly built optional row out of Other JavaScript", async () => {
    const directory = fixture({ "alpha-1.js": body("a") });
    try {
      const results = await measureBundle(directory, [
        {
          label: "split",
          prefixes: ["alpha-", "beta-"],
          suffix: ".js",
          maxKb: 50,
          optional: true
        },
        { label: "Other JavaScript", others: true, suffix: ".js", maxKb: 0 }
      ]);
      expect(results.map((row) => [row.label, row.status])).toEqual([
        ["split", "skip"],
        ["Other JavaScript", "pass"]
      ]);
    } finally {
      rmSync(directory, { force: true, recursive: true });
    }
  });
});
