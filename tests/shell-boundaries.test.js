import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as espree from "espree";
import { describe, expect, it } from "vitest";

const SHELL_DIR = resolve(process.cwd(), "src/game/shell");
const MAIN_PATH = resolve(process.cwd(), "src/main.js");

/** @param {string} directory @returns {string[]} */
function collectJsFiles(directory) {
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectJsFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

/** @param {unknown} node @param {(node: Record<string, unknown>) => void} visit */
function walkAst(node, visit) {
  if (!node || typeof node !== "object") {
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) {
      walkAst(item, visit);
    }
    return;
  }
  const record = /** @type {Record<string, unknown>} */ (node);
  visit(record);
  for (const [key, value] of Object.entries(record)) {
    if (key === "type" || key === "loc" || key === "range") {
      continue;
    }
    walkAst(value, visit);
  }
}

/** @param {string} filePath @returns {string[]} */
function findMainImports(filePath) {
  const source = readFileSync(filePath, "utf8");
  const ast = espree.parse(source, {
    ecmaVersion: "latest",
    sourceType: "module"
  });
  /** @type {string[]} */
  const violations = [];
  const fileDir = dirname(filePath);

  walkAst(ast, (node) => {
    let specifier = null;
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source &&
      typeof /** @type {Record<string, unknown>} */ (node.source).value === "string"
    ) {
      specifier = /** @type {string} */ (
        /** @type {Record<string, unknown>} */ (node.source).value
      );
    } else if (
      node.type === "ImportExpression" &&
      node.source &&
      /** @type {Record<string, unknown>} */ (node.source).type === "Literal" &&
      typeof /** @type {Record<string, unknown>} */ (node.source).value === "string"
    ) {
      specifier = /** @type {string} */ (
        /** @type {Record<string, unknown>} */ (node.source).value
      );
    }

    if (specifier && specifier.startsWith(".") && resolve(fileDir, specifier) === MAIN_PATH) {
      violations.push(specifier);
    }
  });

  return violations;
}

describe("shell module boundaries", () => {
  it("forbids src/game/shell/*.js from importing or re-exporting src/main.js", () => {
    const shellFiles = collectJsFiles(SHELL_DIR);
    expect(shellFiles.length).toBeGreaterThan(0);

    const violations = shellFiles.flatMap((filePath) =>
      findMainImports(filePath).map((specifier) => `${filePath}: ${specifier}`)
    );
    expect(violations).toEqual([]);
  });
});
