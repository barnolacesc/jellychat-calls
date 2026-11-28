#!/usr/bin/env node
// Deterministic TypeScript AST and formatting gate using the already-installed
// typescript compiler package in web-src/node_modules (zero new package dependencies).

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, "..", "..");
const webSrcRoot = path.join(repoRoot, "web-src");
const requireFromWebSrc = createRequire(path.join(webSrcRoot, "package.json"));

let ts;
try {
  ts = requireFromWebSrc("typescript");
} catch (error) {
  console.error("[frontend-lint] Cannot resolve 'typescript' from web-src/node_modules. Run 'npm --prefix web-src ci' first.");
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

const sourceDirs = [path.join(webSrcRoot, "src")];
const extraFiles = [path.join(webSrcRoot, "vite.config.ts")];
const tsExtensions = new Set([".ts", ".tsx"]);
const formatExtensions = new Set([".ts", ".tsx", ".css", ".json"]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(fullPath, out);
    } else if (entry.isFile()) {
      out.push(fullPath);
    }
  }
  return out;
}

const allFiles = [
  ...sourceDirs.flatMap((dir) => walk(dir)),
  ...extraFiles.filter((file) => fs.existsSync(file))
].sort();

const errors = [];

function addError(filePath, line, rule, message) {
  const rel = path.relative(repoRoot, filePath);
  errors.push(`${rel}:${line} [${rule}] ${message}`);
}

function checkFormatting(filePath, text) {
  if (text.includes("\r\n") || text.includes("\r")) {
    addError(filePath, 1, "format/eol", "Use LF line endings only (found CR).");
  }
  if (text.length > 0 && !text.endsWith("\n")) {
    const lineCount = text.split("\n").length;
    addError(filePath, lineCount, "format/eof-newline", "File must end with a trailing newline (.editorconfig).");
  }

  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNo = i + 1;
    if (/^(?:<<<<<<<|=======|>>>>>>>)(?:\s|$)/.test(line)) {
      addError(filePath, lineNo, "format/conflict-marker", "Git merge conflict marker detected.");
    }
    if (/[ \t]+$/.test(line)) {
      addError(filePath, lineNo, "format/trailing-whitespace", "Trailing whitespace is not allowed (.editorconfig).");
    }
    if (/^\t/.test(line)) {
      addError(filePath, lineNo, "format/indent-spaces", "Tab indentation is not allowed; use spaces (.editorconfig).");
    }
  }
}

function checkAst(filePath, text) {
  const kind = filePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.ES2020, true, kind);

  const lineOf = (node) => sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

  function visit(node) {
    if (ts.isDebuggerStatement(node)) {
      addError(filePath, lineOf(node), "ast/no-debugger", "Remove debugger statement.");
    } else if (ts.isWithStatement(node)) {
      addError(filePath, lineOf(node), "ast/no-with", "Disallow 'with' statement.");
    } else if (ts.isCallExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "eval") {
        addError(filePath, lineOf(node), "ast/no-eval", "Disallow eval().");
      } else if (
        ts.isPropertyAccessExpression(node.expression) &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "document" &&
        node.expression.name.text === "write"
      ) {
        addError(filePath, lineOf(node), "ast/no-document-write", "Disallow document.write().");
      }
    } else if (ts.isNewExpression(node)) {
      if (ts.isIdentifier(node.expression) && node.expression.text === "Function") {
        addError(filePath, lineOf(node), "ast/no-new-function", "Disallow dynamic new Function().");
      }
    } else if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sourceFile);
      if (attrName === "dangerouslySetInnerHTML") {
        addError(filePath, lineOf(node), "ast/no-dangerous-html", "Disallow dangerouslySetInnerHTML; keep chat/UI rendering escaped.");
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      (node.left.name.text === "innerHTML" || node.left.name.text === "outerHTML")
    ) {
      addError(filePath, lineOf(node), "ast/no-raw-html-assign", `Disallow direct ${node.left.name.text} assignment.`);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
}

for (const filePath of allFiles) {
  const ext = path.extname(filePath);
  if (!formatExtensions.has(ext)) continue;
  const text = fs.readFileSync(filePath, "utf8");
  checkFormatting(filePath, text);
  if (tsExtensions.has(ext)) {
    checkAst(filePath, text);
  }
}

if (errors.length > 0) {
  console.error(`[frontend-lint] Failed with ${errors.length} violation(s):`);
  for (const err of errors) {
    console.error(`  ${err}`);
  }
  process.exit(1);
}

console.log(`[frontend-lint] Passed AST & format checks across ${allFiles.length} file(s).`);
