import { describe, expect, it } from "vitest";
import { compareMovedLines } from "../scripts/check-moved-lines.mjs";

const header = (/** @type {string} */ file) =>
  `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -1 +1 @@\n`;

describe("moved-line check", () => {
  it("US-03.2 passes a pure move between files, ignoring indent and blank lines", () => {
    const diff =
      `${header("src/a.js")}-  const one = 1;\n-\n-const two = 2;\n` +
      `${header("src/b.js")}+const one = 1;\n+const two = 2;\n+\n`;
    expect(compareMovedLines(diff)).toEqual({ ok: true, removedOnly: [], addedOnly: [] });
  });

  it("US-03.2 fails a diff that drops one line and names it", () => {
    const diff =
      `${header("src/a.js")}-const one = 1;\n-const two = 2;\n` +
      `${header("src/b.js")}+const one = 1;\n`;
    expect(compareMovedLines(diff)).toEqual({
      ok: false,
      removedOnly: ["const two = 2;"],
      addedOnly: []
    });
  });

  it("US-03.2 counts a repeated line as many times as it appears", () => {
    const diff = `${header("src/a.js")}-x();\n-x();\n+x();\n`;
    expect(compareMovedLines(diff).removedOnly).toEqual(["x();"]);
  });

  it("US-03.2 ignores files outside src/", () => {
    expect(compareMovedLines(`${header("tests/a.js")}-gone();\n`).ok).toBe(true);
  });
});
