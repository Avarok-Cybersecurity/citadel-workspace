/**
 * Room in the office header's row (OfficeLayout) for what the page below may move up into it: a
 * room's tabs, while its chat shows a document beside the conversation (tabs/NodeTabs). Null where
 * the page is not framed by an office header, or before the row has been measured.
 *
 * The slot comes with the room the bar has for it (top-bar-room.ts `tabsFitBar`): the node's name
 * shares the row, and a slot filled without asking took all of it.
 */
import { createContext, type Context } from 'react';
import type { TabsRoom } from './top-bar-room';
import type { MoreAction } from './OfficeMoreMenu';

export interface OfficeHeaderSlot {
  element: HTMLElement;
  room: TabsRoom;
}

export const OfficeHeaderSlotContext: Context<OfficeHeaderSlot | null> = createContext<OfficeHeaderSlot | null>(null);

/** Editing the space's page, as the tab row offers it (EditPageButton). */
export interface PageEdit {
  start: () => void;
  /** Why this person cannot edit it now; null when they can. */
  blocked: string | null;
  /** The page is being edited: its Cancel and Save stand in the bar instead. */
  editing: boolean;
}

/**
 * What the space's bar takes from the page under it, so the bar has one "⋯" and the tab row is only
 * tabs: the element its call buttons stand in, and where the open tab's own actions are handed over.
 * Null outside a space's bar (a tab row on its own keeps both).
 */
export interface OfficeBar {
  calls: HTMLElement | null;
  setTabActions: (groups: readonly (readonly MoreAction[])[]) => void;
  /** Where the space's top-bar apps put their buttons on a desktop; null until drawn. */
  apps: HTMLElement | null;
  /** The same apps as "⋯" rows, shown below md (MoreAction `phoneOnly`). */
  setAppActions: (actions: readonly MoreAction[]) => void;
  edit: PageEdit;
}

export const OfficeBarContext: Context<OfficeBar | null> = createContext<OfficeBar | null>(null);
