/**
 * The text in a TypeScript, TSX or JavaScript file that a person could read. Pure.
 *
 * Read from the syntax tree, so a comment, an identifier, an import path, a type or a key is never
 * mistaken for text. What counts:
 *
 *   - every piece of JSX text;
 *   - every JSX attribute, but the ones that only address or style an element;
 *   - every string that reads as prose (two words or more), wherever it is written: a toast, a
 *     thrown error, a message constant, one arm of a conditional;
 *   - a single word, when it is the value of something named like a label (`title: 'Room'`).
 *
 * What does not: arguments to the debug log and the console, and values that are compared.
 * A template is read whole, with "…" where a value goes.
 */
import ts from 'typescript';
import { isProse } from './level-words.mjs';

const QUIET_ATTRIBUTES = /^(className|class|id|key|href|to|src|htmlFor|role|type|name|value|defaultValue|testId|rel|target|style|d|data-.*|.*ClassName)$/;
const LABEL_NAMES = /(label|title|text|message|description|placeholder|heading|caption|hint|noun|singular|plural|reason|detail|summary|tooltip|subject|body|fallback)$/i;
const QUIET_CALLS = /^(debugLog|debugWarn|debugError|console|log|logger|logStep|require|describe|it|test|expect)$/;

function calleeName(node) {
  let at = node.expression;
  while (ts.isPropertyAccessExpression(at)) at = at.expression;
  return ts.isIdentifier(at) ? at.text : '';
}

/** A template's text with "…" where each value goes; a plain literal's own text. */
function literalText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  if (ts.isTemplateExpression(node)) return node.head.text + node.templateSpans.map((s) => `…${s.literal.text}`).join('');
  return null;
}

/** Whether a literal is the value of something named like a label. */
function labels(node) {
  let at = node.parent;
  while (at && (ts.isConditionalExpression(at) || ts.isParenthesizedExpression(at) || ts.isBinaryExpression(at) || ts.isAsExpression(at))) at = at.parent;
  if (!at) return false;
  if ((ts.isPropertyAssignment(at) || ts.isVariableDeclaration(at) || ts.isParameter(at) || ts.isPropertyDeclaration(at)) && at.name) {
    return LABEL_NAMES.test(at.name.getText());
  }
  return false;
}

const COMPARES = new Set([
  ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken,
]);

/** `[{ text, line }]` for `source`. */
export function shownTextInTs(source, fileName) {
  const kind = /\.(tsx|jsx)$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const found = [];
  const add = (node, text) => found.push({ text: text.replace(/\s+/g, ' ').trim(), line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 });

  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || ts.isTypeNode(node) || ts.isCaseClause(node) && ts.isStringLiteral(node.expression) && node.statements.length === 0) return;
    if (ts.isCallExpression(node) && QUIET_CALLS.test(calleeName(node))) return;
    if (ts.isJsxAttribute(node)) {
      const name = node.name.getText(file);
      if (QUIET_ATTRIBUTES.test(name)) return;
      if (node.initializer && ts.isStringLiteral(node.initializer)) { add(node, node.initializer.text); return; }
    }
    if (ts.isJsxText(node)) { if (node.text.trim()) add(node, node.text); return; }
    const text = literalText(node);
    if (text !== null) {
      const parent = node.parent;
      const compared = ts.isBinaryExpression(parent) && COMPARES.has(parent.operatorToken.kind);
      const addressed = ts.isElementAccessExpression(parent) || (ts.isPropertyAssignment(parent) && parent.name === node) || ts.isCaseClause(parent);
      const inJsx = ts.isJsxExpression(parent) && !ts.isJsxAttribute(parent.parent);
      if (!compared && !addressed && (inJsx || isProse(text) || labels(node))) add(node, text);
      if (!ts.isTemplateExpression(node)) return;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

/** The lines where `helper(...)` is put into text: a JSX child, or a template with words around it. */
export function callsShownAsText(source, fileName, helper) {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = [];
  const visit = (node) => {
    if (ts.isCallExpression(node) && calleeName(node) === helper) {
      let at = node.parent;
      // `helper(x).toLowerCase()`, `a ? helper(x) : b` and `helper(x) ?? c` are still its text.
      while (ts.isPropertyAccessExpression(at) || ts.isCallExpression(at) || ts.isConditionalExpression(at) || ts.isBinaryExpression(at) || ts.isParenthesizedExpression(at)) at = at.parent;
      const jsxChild = ts.isJsxExpression(at) && !ts.isJsxAttribute(at.parent);
      const inSentence = ts.isTemplateSpan(at) && isProse(literalText(at.parent));
      if (jsxChild || inSentence) lines.push(file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return lines;
}
