/**
 * Every box a person can type in asks writing assistants to stay out, unless they allowed them.
 * Read from the syntax tree, so a new textarea, contenteditable or text input that forgets the
 * opt-out fails here, with its line.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { holdsSecret } from '@/lib/writing-assistants';

const SRC: string = join(process.cwd(), 'src');
const ALWAYS: string = 'WRITING_ASSISTANT_OPT_OUT';
const HOOK: RegExp = /^useWritingAssistantOptOut\(/;
/** Inputs that hold no writing. A type worked out at run time is not one of these. */
const NOT_TYPED_IN: ReadonlySet<string> = new Set([
  'button', 'checkbox', 'color', 'date', 'datetime-local', 'file', 'hidden', 'image', 'month', 'number', 'radio', 'range', 'reset', 'submit', 'time', 'week',
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => {
    const path: string = join(dir, name);
    if (statSync(path).isDirectory()) return ['__tests__', 'test', 'test-utils', 'wasm'].includes(name) ? [] : sources(path);
    return /\.tsx?$/.test(name) && !/\.(test|d)\.tsx?$/.test(name) ? [path] : [];
  });
}

/** The attribute's literal text; null when it is absent, undefined when it is only known at run time. */
function literal(el: ts.JsxOpeningLikeElement, name: string): string | null | undefined {
  const at: ts.JsxAttributeLike | undefined = el.attributes.properties.find((p) => ts.isJsxAttribute(p) && p.name.getText() === name);
  if (at === undefined || !ts.isJsxAttribute(at)) return null;
  return at.initializer !== undefined && ts.isStringLiteral(at.initializer) ? at.initializer.text : undefined;
}

type Need = 'none' | 'setting' | 'always';

/** What a shared box is called when it holds a secret that neither its type nor its autofill gives away. */
const SECRET_NAME: RegExp = /phrase|passw|secret|\bpin\b|pairing-(paste|code)/i;

/** The shared boxes follow the setting by themselves; one that holds a secret must say so. */
function sharedBoxNeed(el: ts.JsxOpeningLikeElement): Need {
  const names: string = el.attributes.properties.map((p): string => (ts.isJsxAttribute(p) && ['id', 'name', 'data-testid'].includes(p.name.getText()) ? p.getText() : '')).join(' ');
  return SECRET_NAME.test(names) && !holdsSecret(literal(el, 'type') ?? undefined, literal(el, 'autoComplete') ?? undefined) ? 'always' : 'none';
}

function needOf(el: ts.JsxOpeningLikeElement): Need {
  const tag: string = el.tagName.getText();
  if (tag === 'input') {
    const type: string | null | undefined = literal(el, 'type');
    if (type === 'password') return 'always';
    return typeof type === 'string' && NOT_TYPED_IN.has(type) ? 'none' : 'setting';
  }
  if (tag === 'textarea') return 'setting';
  if (tag === 'Input' || tag === 'Textarea') return sharedBoxNeed(el);
  const editable: string | null | undefined = literal(el, 'contentEditable');
  return editable === null || editable === 'false' ? 'none' : 'setting';
}

export function boxesWithoutOptOut(name: string, code: string): string[] {
  const file: ts.SourceFile = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const fromHook: Set<string> = new Set<string>();
  const found: string[] = [];
  const report = (node: ts.Node, what: string): void => { found.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${what}`); };
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined && HOOK.test(node.initializer.getText())) fromHook.add(node.name.getText());
    ts.forEachChild(node, collect);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const need: Need = needOf(node);
      const spreads: string[] = node.attributes.properties.flatMap((p): string[] => (ts.isJsxSpreadAttribute(p) ? [p.expression.getText()] : []));
      const met: boolean = spreads.includes(ALWAYS) || (need === 'setting' && spreads.some((s: string): boolean => fromHook.has(s)));
      if (need !== 'none' && !met) report(node, `<${node.tagName.getText()}>`);
    }
    // A box made without JSX cannot be read for its attributes, so there are none.
    if (ts.isCallExpression(node) && /createElement$/.test(node.expression.getText()) && node.arguments[0]?.getText().slice(1, -1) === 'textarea') report(node, 'createElement');
    if (ts.isBinaryExpression(node) && /\.contentEditable$/.test(node.left.getText()) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) report(node, 'contentEditable');
    ts.forEachChild(node, visit);
  };
  collect(file);
  visit(file);
  return found;
}

describe('the boxes a person types in', () => {
  it.each([
    ['a textarea', '<textarea rows={3} />'],
    ['an input of no type', '<input value={v} />'],
    ['an input whose type is worked out', '<input type={t} />'],
    ['a contenteditable', '<div contentEditable />'],
    ['a spread of something else', '<textarea {...props} />'],
    ['a password that follows the setting', '<input type="password" {...optOut} />'],
    ['a shared box for a recovery word', '<Input id={`phrase-word-${i}`} autoComplete="off" />'],
  ])('%s without the opt-out is found', (_what: string, jsx: string) => {
    expect(boxesWithoutOptOut('probe.tsx', `const optOut = useWritingAssistantOptOut(); const x = ${jsx};`)).toHaveLength(1);
  });

  it.each([
    ['the setting', '<textarea {...optOut} />'],
    ['the constant', '<input type="password" {...WRITING_ASSISTANT_OPT_OUT} />'],
    ['a shared box', '<Input id="title" />'],
    ['a shared password box', '<Input id="password" type="password" />'],
    ['a tick box', '<input type="checkbox" />'],
    ['a part that is not editable', '<div contentEditable="false" />'],
  ])('%s is enough', (_what: string, jsx: string) => {
    expect(boxesWithoutOptOut('probe.tsx', `const optOut = useWritingAssistantOptOut(); const x = ${jsx};`)).toEqual([]);
  });

  it('all carry it', () => {
    const files: string[] = sources(SRC);
    expect(files.length).toBeGreaterThan(500);
    expect(files.flatMap((path: string): string[] => boxesWithoutOptOut(relative(SRC, path), readFileSync(path, 'utf8')))).toEqual([]);
  }, 60_000);
});
