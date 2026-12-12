/**
 * Markdown, with a message's own expectations: what was typed is what is shown.
 *
 * - A single newline ends a line (lib/markdown/typed-line-breaks.ts, shared with pages).
 * - HTML is text. It was never interpreted, but a block of it lost its line breaks.
 *
 * Code keeps its own newlines: it is a `code` node, not text.
 */
import { rewriteTypedLines, typedLines, type MdastNode } from '@/lib/markdown/typed-line-breaks';

/** Blocks may only hold blocks, so text standing directly in one of these needs a paragraph. */
const HOLDS_BLOCKS: ReadonlySet<string> = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition']);

function htmlAsText(child: MdastNode, parent: MdastNode): MdastNode[] | null {
  if (child.type !== 'html') return null;
  const text: MdastNode[] = typedLines(child.value ?? '');
  return HOLDS_BLOCKS.has(parent.type) ? [{ type: 'paragraph', children: text }] : text;
}

/** The remark plugin. */
export function asTyped(): (tree: MdastNode) => void {
  return (tree: MdastNode): void => rewriteTypedLines(tree, htmlAsText);
}
