import { describe, expect, it } from "vitest";
import {
  assertSafeBase,
  compareMovedLines,
  dirtyTreeReason
} from "../scripts/check-moved-lines.mjs";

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

  it("US-03.2 counts a dropped `--i;` and an added `++n;` inside a hunk", () => {
    const diff = `${header("src/a.js")}---i;\n+++n;\n`;
    expect(compareMovedLines(diff)).toEqual({
      ok: false,
      removedOnly: ["--i;"],
      addedOnly: ["++n;"]
    });
  });

  it("US-03.2 skips the file headers of a second file", () => {
    const diff = `${header("src/a.js")}-x();\n${header("src/b.js")}+x();\n`;
    expect(compareMovedLines(diff).ok).toBe(true);
  });

  it("US-03.2 rejects a base that starts with a dash", () => {
    expect(() => assertSafeBase("--output=x")).toThrow("starts with");
    expect(() => assertSafeBase("main")).not.toThrow();
  });

  it("US-03.2 refuses a dirty tree and untracked files under src/ only", () => {
    expect(dirtyTreeReason("")).toBeNull();
    expect(dirtyTreeReason("?? docs/design/mockups/x/\n")).toBeNull();
    expect(dirtyTreeReason(" M src/a.js\n")).toContain("src/a.js");
    expect(dirtyTreeReason("?? src/new.js\n")).toContain("src/new.js");
    expect(dirtyTreeReason('?? "src/new file.js"\n')).toContain("src/new file.js");
    expect(dirtyTreeReason(" M README.md\n")).toContain("README.md");
  });

  it("US-03.3 fails on a changed binary file under src/", () => {
    const diff =
      "diff --git a/src/icon.png b/src/icon.png\n" +
      "Binary files a/src/icon.png and b/src/icon.png differ\n";
    expect(compareMovedLines(diff).ok).toBe(false);
  });

  it("US-03.3 reads a quoted header of a src/ path", () => {
    const diff =
      'diff --git "a/src/\\303\\251.js" "b/src/\\303\\251.js"\n' +
      '--- "a/src/\\303\\251.js"\n+++ "b/src/\\303\\251.js"\n@@ -1 +1 @@\n-gone();\n';
    expect(compareMovedLines(diff).removedOnly).toEqual(["gone();"]);
  });
});
