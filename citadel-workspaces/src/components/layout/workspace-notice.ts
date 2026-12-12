/**
 * A notice about the whole workspace, which the shell (AppLayout) draws as the first row of the page, so
 * the page gives it room. Fixed over the page, it lay on the message box.
 */
import { createContext, type Context, type ReactNode } from 'react';

export const WorkspaceNoticeContext: Context<ReactNode> = createContext<ReactNode>(null);
