/** What this tab knows of the home's stored page: asked for once the server stores one, and kept current. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { createStoredHome, type StoredHomeStore } from '../stored-home';

const root = (mdx: string): DomainNode => ({ id: WORKSPACE_ROOT_ID, name: 'Acme', mdx_content: mdx, mdx_content_hash: `#${mdx}` }) as DomainNode;

describe('the stored home page', () => {
  let reads: number;
  let overdue: (() => void) | null;
  let refuse: boolean;
  let home: StoredHomeStore;
  const content = (): string | undefined => {
    const now: ReturnType<StoredHomeStore['get']> = home.get();
    return now.kind === 'read' ? now.node.mdx_content : undefined;
  };

  beforeEach(() => {
    reads = 0; overdue = null; refuse = false;
    home = createStoredHome({
      read: async (): Promise<void> => { reads += 1; if (refuse) throw new Error('down'); },
      arm: (call: () => void): void => { overdue = call; },
      disarm: (): void => { overdue = null; },
      log: (): void => {},
    });
    home.begin(1n);
  });

  it('is not asked of a server that does not store one', () => {
    expect(home.get().kind).toBe('asking');
    home.capabilities(false);
    expect(home.get().kind).toBe('unsupported');
    expect(reads).toBe(0);
  });

  it('is read once a set-up, whoever else asks for the capabilities', () => {
    home.capabilities(true);
    expect(home.get().kind).toBe('reading');
    home.loaded(root('mine'));
    home.capabilities(true);
    expect(reads).toBe(1);
    expect(content()).toBe('mine');
    expect(overdue).toBeNull();
  });

  it('follows a colleague\'s save, content and hash together, and no other page\'s', () => {
    home.capabilities(true);
    home.loaded(root('mine'));
    home.updated({ nodeId: 'office-1', mdxContent: 'x', mdxContentHash: 'x' });
    home.loaded({ ...root('x'), id: 'office-1' });
    expect(content()).toBe('mine');
    home.updated({ nodeId: WORKSPACE_ROOT_ID, mdxContent: 'theirs', mdxContentHash: '#theirs' });
    expect(home.get()).toEqual({ kind: 'read', node: root('theirs') });
  });

  it('says so when the read goes unanswered or cannot be sent, and takes a late answer', async () => {
    home.capabilities(true);
    overdue?.();
    expect(home.get().kind).toBe('unread');
    home.loaded(root('late'));
    expect(content()).toBe('late');
    home.begin(2n);
    refuse = true;
    home.capabilities(true);
    await Promise.resolve(); await Promise.resolve();
    expect(home.get().kind).toBe('unread');
  });

  it('is kept while the same account reconnects, and dropped for another', () => {
    home.capabilities(true);
    home.loaded(root('mine'));
    home.begin(1n);
    expect(content()).toBe('mine');
    home.capabilities(true);
    expect(reads).toBe(2);
    home.begin(2n);
    expect(home.get().kind).toBe('asking');
  });
});
