/** What the organisation needs from the page: what is known of a place, as its card says it, and the version in its corner. */
import type { ReactNode } from 'react';
import type { WindowApp } from '@/lib/desktop/window-types';

export interface CardAsk { readonly nodeId: string; readonly name: string; readonly phone: boolean; /** Taken before going anywhere else. */ readonly onLeave: () => void }
export interface OrgPorts {
  /** Who is in the place and online, as far as this person may know, then the app's own actions there. */
  readonly About: (ask: CardAsk) => ReactNode;
  /** Whether an app runs in a place for this person; null while that is not known. */
  readonly mayRun: (app: WindowApp, nodeId: string) => boolean | null;
  readonly version: string | null;
  /** Opens the About page; null until there is one. */
  readonly openAbout: (() => void) | null;
}
