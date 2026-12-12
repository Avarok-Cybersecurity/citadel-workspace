/**
 * Markdown, with a message's own expectations: what was typed is what is shown.
 *
 * - A single newline ends a line. CommonMark makes it a space, which is right for a wrapped
 *   document and wrong for a chat box: three "name=value" lines were drawn as one.
 * - HTML is text. It was never interpreted, but a block of it lost its line breaks.
 *
 * Code keeps its own newlines: it is a `code` node, not text.
 */
interface Node {
  type: string;
  value?: string;
  children?: Node[];
}

/** Blocks may only hold blocks, so text standing directly in one of these needs a paragraph. */
const HOLDS_BLOCKS: ReadonlySet<string> = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

function lines(value: string): Node[] {
  return value.split(/\r\n|\r|\n/).flatMap((line: string, i: number): Node[] => {
    const text: Node[] = line === '' ? [] : [{ type: 'text', value: line }];
    return i === 0 ? text : [{ type: 'break' }, ...text];
  });
}

function rewrite(parent: Node): void {
  if (parent.children === undefined) return;
  parent.children = parent.children.flatMap((child: Node): Node[] => {
    if (child.type === 'text') return lines(child.value ?? '');
    if (child.type === 'html') {
      const text: Node[] = lines(child.value ?? '');
      return HOLDS_BLOCKS.has(parent.type) ? [{ type: 'paragraph', children: text }] : text;
    }
    rewrite(child);
    return [child];
  });
}

/** The remark plugin. */
export function asTyped(): (tree: Node) => void {
  return rewrite;
}
