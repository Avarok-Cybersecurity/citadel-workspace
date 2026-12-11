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

export interface OfficeHeaderSlot {
  element: HTMLElement;
  room: TabsRoom;
}

export const OfficeHeaderSlotContext: Context<OfficeHeaderSlot | null> = createContext<OfficeHeaderSlot | null>(null);
