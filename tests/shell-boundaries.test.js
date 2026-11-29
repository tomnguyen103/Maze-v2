import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import * as espree from "espree";
import { describe, expect, it } from "vitest";

const SHELL_DIR = resolve(process.cwd(), "src/game/shell");
const MAIN_PATH = resolve(process.cwd(), "src/main.js");
const MAX_MAIN_LINES = 300;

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

/** @param {Record<string, unknown>} sourceNode @returns {string | null} */
function readSpecifierText(sourceNode) {
  if (
    sourceNode.type === "Literal" &&
    typeof sourceNode.value === "string"
  ) {
    return sourceNode.value;
  }
  if (
    sourceNode.type === "TemplateLiteral" &&
    Array.isArray(sourceNode.quasis)
  ) {
    const expressions = Array.isArray(sourceNode.expressions)
      ? sourceNode.expressions
      : [];
    return sourceNode.quasis
      .map((quasi, index) => {
        const text = String(
          /** @type {{ value?: { cooked?: string } }} */ (quasi).value
            ?.cooked ?? ""
        );
        if (index >= expressions.length) {
          return text;
        }
        const expr = /** @type {{ type?: string, value?: unknown } | undefined} */ (
          expressions[index]
        );
        const part =
          expr?.type === "Literal" && typeof expr.value === "string"
            ? expr.value
            : "${expr}";
        return `${text}${part}`;
      })
      .join("");
  }
  return null;
}

/** @param {string} filePath @param {string} specifier @returns {boolean} */
function targetsMain(filePath, specifier) {
  const cleaned = specifier.split(/[?#]/)[0];
  if (cleaned.startsWith(".")) {
    return resolve(dirname(filePath), cleaned) === MAIN_PATH;
  }
  return cleaned === "/src/main.js" || cleaned === "src/main.js";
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

  walkAst(ast, (node) => {
    let specifier = null;
    if (
      (node.type === "ImportDeclaration" ||
        node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      node.source &&
      typeof node.source === "object"
    ) {
      specifier = readSpecifierText(
        /** @type {Record<string, unknown>} */ (node.source)
      );
    } else if (
      node.type === "ImportExpression" &&
      node.source &&
      typeof node.source === "object"
    ) {
      specifier = readSpecifierText(
        /** @type {Record<string, unknown>} */ (node.source)
      );
    }

    if (specifier && targetsMain(filePath, specifier)) {
      violations.push(specifier);
    }
  });

  return violations;
}

/** @param {Record<string, unknown>} node @returns {boolean} */
function isPerformanceNowCall(node) {
  if (
    node.type !== "CallExpression" ||
    !Array.isArray(node.arguments) ||
    node.arguments.length !== 0 ||
    typeof node.callee !== "object" ||
    node.callee === null
  ) {
    return false;
  }
  const callee = /** @type {{ type?: string, computed?: boolean, object?: { type?: string, name?: string }, property?: { type?: string, name?: string } }} */ (
    node.callee
  );
  return (
    callee.type === "MemberExpression" &&
    callee.computed === false &&
    callee.object?.type === "Identifier" &&
    callee.object?.name === "performance" &&
    callee.property?.type === "Identifier" &&
    callee.property?.name === "now"
  );
}

/** @param {Record<string, unknown>} node @returns {boolean} */
function isClockCallback(node) {
  return (
    node.type === "ArrowFunctionExpression" &&
    node.async === false &&
    Array.isArray(node.params) &&
    node.params.length === 0 &&
    typeof node.body === "object" &&
    node.body !== null &&
    isPerformanceNowCall(/** @type {Record<string, unknown>} */ (node.body))
  );
}

/** @param {Record<string, unknown>} node @returns {boolean} */
function isBootCallExpression(node) {
  if (
    node.type !== "CallExpression" ||
    typeof node.callee !== "object" ||
    node.callee === null ||
    /** @type {Record<string, unknown>} */ (node.callee).type !== "Identifier" ||
    /** @type {Record<string, unknown>} */ (node.callee).name !== "boot" ||
    !Array.isArray(node.arguments)
  ) {
    return false;
  }
  return (
    node.arguments.length === 0 ||
    (node.arguments.length === 1 &&
      typeof node.arguments[0] === "object" &&
      node.arguments[0] !== null &&
      isClockCallback(/** @type {Record<string, unknown>} */ (node.arguments[0])))
  );
}

/** @param {unknown} rawStatement @returns {boolean} */
function isAllowedMainStatement(rawStatement) {
  if (!rawStatement || typeof rawStatement !== "object") {
    return false;
  }
  const statement = /** @type {Record<string, unknown>} */ (rawStatement);
  if (statement.type === "ImportDeclaration") {
    return true;
  }
  if (
    statement.type === "ExpressionStatement" &&
    typeof statement.expression === "object" &&
    statement.expression !== null &&
    isBootCallExpression(
      /** @type {Record<string, unknown>} */ (statement.expression)
    )
  ) {
    return true;
  }
  if (
    statement.type === "ExportNamedDeclaration" &&
    typeof statement.declaration === "object" &&
    statement.declaration !== null
  ) {
    const declaration = /** @type {Record<string, unknown>} */ (
      statement.declaration
    );
    if (
      declaration.type === "VariableDeclaration" &&
      declaration.kind === "const" &&
      Array.isArray(declaration.declarations) &&
      declaration.declarations.length === 1
    ) {
      const declarator = /** @type {Record<string, unknown>} */ (
        declaration.declarations[0]
      );
      return (
        typeof declarator.init === "object" &&
        declarator.init !== null &&
        isBootCallExpression(/** @type {Record<string, unknown>} */ (declarator.init))
      );
    }
  }
  return false;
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

  it("keeps src/main.js at most 300 lines with imports and a single boot call only", () => {
    const mainSource = readFileSync(MAIN_PATH, "utf8");
    const lines = mainSource.split(/\r?\n/);
    expect(lines.length).toBeLessThanOrEqual(MAX_MAIN_LINES);

    const ast = espree.parse(mainSource, {
      ecmaVersion: "latest",
      sourceType: "module"
    });
    const unexpected = ast.body.filter(
      (statement) => !isAllowedMainStatement(statement)
    );
    expect(unexpected.map((statement) => statement.type)).toEqual([]);
    const bootCalls = ast.body.filter(
      (statement) => statement.type !== "ImportDeclaration"
    );
    expect(bootCalls).toHaveLength(1);
  });
});
