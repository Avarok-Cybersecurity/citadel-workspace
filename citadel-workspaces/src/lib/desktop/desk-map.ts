/** The places desktops are in, as the page's tree has them: only ones the person may see are in it at all. Pure. */

/** A space, as the page's tree has it. `kind` is its level's name in the live schema ("Office"), never a fixed word. */
export interface MapNode { readonly id: string; readonly name: string; readonly kind: string; readonly parent: string | null; readonly children: readonly string[] }

export interface MapStep { readonly nodeId: string; readonly name: string }
/** Where a desktop is, outermost first: the workspace, each space on the way down, the space itself. */
export function pathTo(from: string, node: (id: string) => MapNode | null): MapStep[] {
  const steps: MapStep[] = [];
  const walked: Set<string> = new Set();
  for (let at: MapNode | null = node(from); at !== null && !walked.has(at.id); at = at.parent === null ? null : node(at.parent)) {
    walked.add(at.id);
    steps.unshift({ nodeId: at.id, name: at.name });
  }
  return steps;
}
