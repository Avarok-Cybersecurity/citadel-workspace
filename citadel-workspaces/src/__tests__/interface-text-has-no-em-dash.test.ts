/**
 * The interface says one thing per sentence, so it has no em dashes: they were how a second sentence
 * got joined to the first. Read from the syntax tree, so comments and code that only logs are not it.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';

const SRC: string = join(process.cwd(), 'src');
const DASH: string = '—';
/** What a person never reads: logs, and errors thrown for whoever is debugging. */
const UNSEEN_CALLS: RegExp = /^(debugLog|errorLog|console\.\w+|logger\.\w+)$/;
const UNSEEN_ERRORS: RegExp = /^(Error|TypeError|RangeError)$/;
/** Where the character itself is the point. */
const ALLOWED: ReadonlySet<string> = new Set(['components/documents/ribbon/BreaksAndSymbols.tsx']);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => {
    const path: string = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' || name === 'test-utils' || name === 'wasm' ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) && !name.includes('.generated.') ? [path] : [];
  });
}

function isSeen(node: ts.Node): boolean {
  for (let at: ts.Node = node; !ts.isSourceFile(at); at = at.parent) {
    if (ts.isCallExpression(at) && UNSEEN_CALLS.test(at.expression.getText())) return false;
    if (ts.isNewExpression(at) && UNSEEN_ERRORS.test(at.expression.getText())) return false;
  }
  return true;
}

export function dashesIn(name: string, code: string): string[] {
  const file: ts.SourceFile = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) && node.text.includes(DASH) && isSeen(node)) {
      found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${node.text.trim().replace(/\s+/g, ' ').slice(0, 120)}`);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe('the words on the screen', () => {
  it('finds a dash in text, in an attribute and in a template, and not in a log or a comment', () => {
    const code: string = `// a ${DASH} b\nconsole.log('x ${DASH} y'); const t = \`\${a} ${DASH} b\`; const j = <p title="c ${DASH} d">e ${DASH} f</p>;`;
    expect(dashesIn('probe.tsx', code)).toHaveLength(3);
  });

  it('have no em dash', () => {
    const found: string[] = sources(SRC).filter((path: string): boolean => !ALLOWED.has(relative(SRC, path)))
      .flatMap((path: string): string[] => dashesIn(relative(SRC, path), readFileSync(path, 'utf8')));
    expect(found).toEqual([]);
  }, 60_000);
});
