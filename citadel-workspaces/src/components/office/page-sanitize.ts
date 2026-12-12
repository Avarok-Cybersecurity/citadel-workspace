/**
 * A page runs none of its author's code (remark plugin, applied before MDX compiles anything).
 *
 * Any member who could edit a page could run script in every reader's browser, admins included.
 * After this pass the compiled document holds only markdown, the registered components with
 * literal attribute values (page-elements.ts), and nothing an author wrote as code:
 *
 * - `import` / `export`, and `{expression}` in text, are shown as the text they were written as.
 *   An expression that is only a comment (the required-apps header) draws nothing, as before.
 * - A lowercase element (`<script>`, `<iframe>`, `<img onError>`, `<div style>`), a registered
 *   component given an attribute it does not take or a non-literal value (`{…}`, `{...spread}`),
 *   is shown as its source text, children included.
 * - An unregistered component (`<SprintBoard />`) keeps failing as "not defined", so a broken
 *   template still offers its replacement; it is emptied first, so none of its attributes or
 *   children are compiled.
 *
 * URLs are checked where they are drawn: links by DocumentLink, pictures by picture-source.ts.
 */
import { isComponentName, isPageElement, PAGE_ELEMENT_ATTRIBUTES } from './page-elements';

interface Point { offset?: number }
interface Estree { body: Array<{ type: string; expression?: { type: string; value?: unknown; regex?: unknown; bigint?: unknown } }> }
interface Attribute {
  type: string;
  name?: string;
  value?: string | null | { type: string; value: string; data?: { estree?: Estree } };
}
interface Node {
  type: string;
  name?: string | null;
  value?: string;
  attributes?: Attribute[];
  children?: Node[];
  data?: { estree?: Estree };
  position?: { start: Point; end: Point };
}
interface SourceFile { value: unknown }

const FLOW: ReadonlySet<string> = new Set(['mdxjsEsm', 'mdxFlowExpression', 'mdxJsxFlowElement']);

/** A comment-only expression: `{/* … *\/}`. Its program has no statements. */
function isComment(node: Node): boolean {
  return node.data?.estree !== undefined && node.data.estree.body.length === 0;
}

/** `{360}`, `{"x"}`, `{true}`: one plain literal, nothing that runs. */
function isLiteralExpression(estree: Estree | undefined): boolean {
  if (estree === undefined || estree.body.length !== 1) return false;
  const expression: { type: string; value?: unknown; regex?: unknown; bigint?: unknown } | undefined = estree.body[0].type === 'ExpressionStatement' ? estree.body[0].expression : undefined;
  if (expression?.type !== 'Literal' || expression.regex !== undefined || expression.bigint !== undefined) return false;
  return ['number', 'string', 'boolean'].includes(typeof expression.value);
}

function attributeAllowed(element: string, attribute: Attribute): boolean {
  if (attribute.type !== 'mdxJsxAttribute' || attribute.name === undefined) return false;
  if (!PAGE_ELEMENT_ATTRIBUTES[element].includes(attribute.name)) return false;
  const value: Attribute['value'] = attribute.value;
  if (value === null || value === undefined || typeof value === 'string') return true;
  return value.type === 'mdxJsxAttributeValueExpression' && isLiteralExpression(value.data?.estree);
}

function elementAllowed(node: Node): boolean {
  const name: string = node.name ?? '';
  return isPageElement(name) && (node.attributes ?? []).every((a: Attribute) => attributeAllowed(name, a));
}

function sourceOf(node: Node, source: string): string {
  const start: number | undefined = node.position?.start.offset;
  const end: number | undefined = node.position?.end.offset;
  if (start === undefined || end === undefined) throw new Error(`page-sanitize: a ${node.type} has no source position`);
  return source.slice(start, end);
}

/** `node` as the text it was written as: a paragraph where a block stood, text where text did. */
function asText(node: Node, source: string): Node {
  const text: Node = { type: 'text', value: sourceOf(node, source) };
  return FLOW.has(node.type) ? { type: 'paragraph', children: [text] } : text;
}

function clean(parent: Node, source: string): void {
  if (parent.children === undefined) return;
  parent.children = parent.children.flatMap((node: Node): Node[] => {
    switch (node.type) {
      case 'mdxjsEsm':
        return [asText(node, source)];
      case 'mdxFlowExpression':
      case 'mdxTextExpression':
        return isComment(node) ? [] : [asText(node, source)];
      case 'mdxJsxFlowElement':
      case 'mdxJsxTextElement': {
        const name: string = node.name ?? '';
        if (elementAllowed(node)) break;
        if (isComponentName(name) && !isPageElement(name)) return [{ ...node, attributes: [], children: [] }];
        return [asText(node, source)];
      }
    }
    clean(node, source);
    return [node];
  });
}

/** The remark plugin. */
export function remarkPageSanitize(): (tree: Node, file: SourceFile) => void {
  return (tree: Node, file: SourceFile): void => {
    if (typeof file.value !== 'string') throw new Error('page-sanitize: the page source is not text');
    clean(tree, file.value);
  };
}
