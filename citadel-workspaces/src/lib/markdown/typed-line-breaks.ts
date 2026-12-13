/**
 * What was typed on its own line is drawn on its own line.
 *
 * CommonMark turns a single newline inside a paragraph into a space, which suits wrapped prose and
 * nothing anyone types here: "Playground: …", "Book: …", "Docs: …" on three lines were drawn as one,
 * in chat and on pages alike. This walks the markdown tree and ends a line wherever a text node holds
 * a newline. Code keeps its own newlines: it is a `code` or `inlineCode` node, not text.
 *
 * Shared by the chat renderer (as-typed.ts) and the page renderer (render-mdx.ts).
 */
export interface MdastNode {
  type: string;
  value?: string;
  children?: MdastNode[];
}

/** A text value as text nodes separated by `break` nodes, one per typed newline. */
export function typedLines(value: string): MdastNode[] {
  return value.split(/\r\n|\r|\n/).flatMap((line: string, i: number): MdastNode[] => {
    const text: MdastNode[] = line === '' ? [] : [{ type: 'text', value: line }];
    return i === 0 ? text : [{ type: 'break' }, ...text];
  });
}

/**
 * Rewrites every text node under `parent` into typed lines. `other` may replace a non-text child
 * (returning its replacement) or decline (returning null), in which case the walk descends into it.
 */
export function rewriteTypedLines(
  parent: MdastNode,
  other: (child: MdastNode, parent: MdastNode) => MdastNode[] | null,
): void {
  if (parent.children === undefined) return;
  parent.children = parent.children.flatMap((child: MdastNode): MdastNode[] => {
    if (child.type === 'text') return typedLines(child.value ?? '');
    const replaced: MdastNode[] | null = other(child, parent);
    if (replaced !== null) return replaced;
    rewriteTypedLines(child, other);
    return [child];
  });
}

const DESCEND: (child: MdastNode, parent: MdastNode) => null = (): null => null;

/** The remark plugin for documents: only text changes; every other node is left as parsed. */
export function remarkTypedLineBreaks(): (tree: MdastNode) => void {
  return (tree: MdastNode): void => rewriteTypedLines(tree, DESCEND);
}
