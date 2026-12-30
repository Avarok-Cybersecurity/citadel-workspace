/**
 * The tabs a person hid for themselves in a space: only app tabs can be hidden (the page and chat
 * always stand), and hiding changes nothing for anyone else: the node's stored list is as it was.
 * A hidden key whose tab is no longer in the list, or whose app is no longer here, hides nothing
 * and is not offered back. Pure.
 */
import type { NodeTab } from './tab-list';

export type AppTab = Extract<NodeTab, { kind: 'app' }>;

export interface SplitTabs {
  readonly shown: readonly NodeTab[];
  /** The way back: the hidden tabs that would show otherwise, in the row's order. */
  readonly hidden: readonly AppTab[];
}

export const canHide = (tab: NodeTab): tab is AppTab => tab.kind === 'app';

export function splitHidden(tabs: readonly NodeTab[], hiddenKeys: readonly string[]): SplitTabs {
  const isHidden = (tab: NodeTab): tab is AppTab => canHide(tab) && hiddenKeys.includes(tab.key);
  return { shown: tabs.filter((tab: NodeTab): boolean => !isHidden(tab)), hidden: tabs.filter(isHidden) };
}
