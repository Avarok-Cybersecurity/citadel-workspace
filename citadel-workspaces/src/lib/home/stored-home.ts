/**
 * The workspace home's stored page, as this tab holds it.
 *
 * The home is the workspace root, which the server never lists among the nodes, so its page is
 * asked for by itself, once the server has said it stores one (`stores_home_page`); a server built
 * before says nothing. It stays out of `state.nodes`, which is the sidebar's tree.
 */
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { notifyEach } from '@/lib/notify-listeners';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';

export type StoredHome =
  /** The server has not said yet whether it stores one. */
  | { readonly kind: 'asking' }
  /** An older server: there is nowhere to save it. */
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'reading' }
  /** It stores one, and the read went unanswered. */
  | { readonly kind: 'unread' }
  | { readonly kind: 'read'; readonly node: DomainNode };

export interface HomeContentUpdate {
  readonly nodeId: string;
  readonly mdxContent: string;
  readonly mdxContentHash: string;
}

export interface StoredHomeDeps {
  /** Sends the read; its answer comes back through `loaded`. */
  readonly read: () => Promise<void>;
  /** Calls back when an answer is overdue, until `disarm`. */
  readonly arm: (overdue: () => void) => void;
  readonly disarm: () => void;
  readonly log: (message: string, error: unknown) => void;
}

export interface StoredHomeStore {
  readonly get: () => StoredHome;
  readonly subscribe: (listener: () => void) => () => void;
  /** A session is being set up. The same account keeps its page while it is read again. */
  readonly begin: (cid: bigint) => void;
  readonly capabilities: (storesHomePage: boolean) => void;
  readonly loaded: (node: DomainNode) => void;
  readonly updated: (update: HomeContentUpdate) => void;
}

export function createStoredHome(deps: StoredHomeDeps): StoredHomeStore {
  let home: StoredHome = { kind: 'asking' };
  let account: bigint | null = null;
  // Capabilities are asked for by other surfaces too; only the first answer of a set-up reads.
  let due: boolean = false;
  const listeners: Set<() => void> = new Set();
  const set = (next: StoredHome): void => {
    home = next;
    notifyEach(listeners, 'stored home');
  };
  const unread = (): void => { if (home.kind === 'reading') set({ kind: 'unread' }); };

  return {
    get: (): StoredHome => home,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener);
      return (): void => { listeners.delete(listener); };
    },
    begin: (cid: bigint): void => {
      due = true;
      if (account === cid) return;
      account = cid;
      deps.disarm();
      set({ kind: 'asking' });
    },
    capabilities: (storesHomePage: boolean): void => {
      if (!due) return;
      due = false;
      if (!storesHomePage) {
        set({ kind: 'unsupported' });
        return;
      }
      if (home.kind !== 'read') set({ kind: 'reading' });
      deps.arm(unread);
      deps.read().catch((error: unknown): void => {
        deps.log('Could not ask for the home page', error);
        unread();
      });
    },
    loaded: (node: DomainNode): void => {
      if (node.id !== WORKSPACE_ROOT_ID) return;
      deps.disarm();
      set({ kind: 'read', node });
    },
    updated: (update: HomeContentUpdate): void => {
      if (update.nodeId !== WORKSPACE_ROOT_ID || home.kind !== 'read') return;
      set({ kind: 'read', node: { ...home.node, mdx_content: update.mdxContent, mdx_content_hash: update.mdxContentHash } });
    },
  };
}
