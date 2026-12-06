/**
 * Room in the office header's row (OfficeLayout) for what the page below may move up into it: a
 * room's tabs, while its chat shows a document beside the conversation (tabs/NodeTabs). Null where
 * the page is not framed by an office header, or before the row has mounted.
 */
import { createContext, type Context } from 'react';

export const OfficeHeaderSlotContext: Context<HTMLElement | null> = createContext<HTMLElement | null>(null);
