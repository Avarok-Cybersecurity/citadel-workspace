/** What activating a card of the graph does (a click, a tap, Enter or Space), stated by whoever draws the graph. */
import type { GraphNode } from '@/lib/network-path/model';

export interface NodeAct {
  /** Completes "Press Enter to …" in the card's spoken name. */
  hint: string;
  run: () => void;
}

export interface NodeActs {
  /** Completes "Enter to …" in the graph's spoken name. */
  enterTo: string;
  /** Null for a card with nothing to do: activating it pins its tooltip. */
  of: (node: GraphNode) => NodeAct | null;
}
