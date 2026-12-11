/**
 * The seen-by row in the transcript, rendered for real (list, bubbles, AvatarGroup) over the real
 * store, with only the cursor source replaced. Each reader's face sits under the last message they
 * read; at most four faces and a "+N"; one button that says who in words and opens the names in
 * place; and a cursor moving elsewhere does not render a row whose readers did not change.
 */
import { describe, it, expect } from 'vitest';
import { Profiler, type ProfilerOnRenderCallback } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MessageList } from '@/components/chat/pane/MessageList';
import { listProps, between } from '@/components/chat/pane/__tests__/doubles/list-props';
import { SeenByContext } from '../seen-by-context';
import { SeenByRow } from '../SeenByRow';
import { seenByStore, type SeenByPort, type SeenBySource } from '@/lib/chat/seen-by/seen-by-store';
import type { HeldMessage } from '@/lib/chat/seen-by/seen-by-placement';
import type { RosterEntry } from '@/lib/chat/transport/read-receipts';
import type { ChatMessage } from '@/lib/chat/transport/chat-transport';

const NAMES: string[] = ['Alice Kim', 'Bob Byte', 'Cy Press', 'Dee Bug', 'Eve Ng', 'Fay Oh'];
const members: RosterEntry[] = [{ username: 'me', displayName: 'Me', online: null }, ...NAMES.map((n: string): RosterEntry => ({ username: n.split(' ')[0].toLowerCase(), displayName: n, online: null }))];
const ids: string[] = ['m1', 'm2', 'm3'];

type Movable = SeenBySource & { move(member: string, upto: string): void };

function source(): Movable {
  const cursors: Map<string, string> = new Map();
  const listeners: Set<() => void> = new Set();
  return {
    messages: (): readonly HeldMessage[] => ids.map((id: string): HeldMessage => ({ id, author: 'writer' })),
    cursors: (): ReadonlyMap<string, string> => cursors,
    members: (): readonly RosterEntry[] => members,
    self: (): string => 'me',
    subscribe: (l: () => void): (() => void) => { listeners.add(l); return (): void => { listeners.delete(l); }; },
    move: (member: string, upto: string): void => { cursors.delete(member); cursors.set(member, upto); act((): void => { for (const l of listeners) l(); }); },
  };
}

const messages: ChatMessage[] = ids.map((id: string): ChatMessage => between({ id, content: `text ${id}`, sender_cid: 2n, recipient_cid: 1n, timestamp: 1_700_000_000_000, index: 0, status: 'sent', message_type: 'text' }));

function renderList(port: SeenByPort): void {
  render(<SeenByContext.Provider value={port}><MessageList {...listProps(messages)} /></SeenByContext.Provider>);
}

const rowUnder = (id: string): HTMLElement | null => document.querySelector(`[data-seen-by-for="${id}"]`);

describe('the seen-by row', () => {
  it('sits under the last message each reader saw, and moves down as they read', () => {
    const s: Movable = source();
    s.move('alice', 'm1');
    renderList(seenByStore(s));
    expect(rowUnder('m1')).not.toBeNull();
    s.move('alice', 'm3');
    expect(rowUnder('m1')).toBeNull();
    expect(rowUnder('m3')).not.toBeNull();
    // It follows its own message's bubble in the transcript.
    const bubble: Element | null = document.querySelector('[data-message-id="m3"]');
    expect(bubble?.compareDocumentPosition(rowUnder('m3')!) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('draws four faces and a "+N" for six readers, most recent first, and names them in words', () => {
    const s: Movable = source();
    for (const n of ['alice', 'bob', 'cy', 'dee', 'eve', 'fay']) s.move(n, 'm2');
    renderList(seenByStore(s));
    const row: HTMLElement = rowUnder('m2')!;
    expect(within(row).getAllByTestId('avatar-group-face')).toHaveLength(4);
    expect(within(row).getByTestId('avatar-group-overflow').textContent).toBe('+2');
    expect(within(row).getByRole('button').getAttribute('aria-label')).toBe('Seen by Fay Oh, Eve Ng and 4 others');
  });

  it('never shows the viewer, and shows nobody who is not a member now', () => {
    const s: Movable = source();
    s.move('me', 'm3');
    s.move('stranger', 'm3');
    renderList(seenByStore(s));
    expect(screen.queryByTestId('seen-by-row')).toBeNull();
  });

  it('opens every name in place, from a click or from the keyboard', async () => {
    const s: Movable = source();
    for (const n of ['alice', 'bob', 'cy', 'dee', 'eve', 'fay']) s.move(n, 'm2');
    renderList(seenByStore(s));
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    const trigger: HTMLElement = screen.getByTestId('seen-by-trigger');
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const details: HTMLElement = screen.getByTestId('seen-by-details');
    expect(within(details).getAllByRole('listitem').map((li: HTMLElement) => li.textContent)).toEqual([...NAMES].reverse());
    await user.click(trigger);
    expect(screen.queryByTestId('seen-by-details')).toBeNull();
  });

  it('does not render a row whose readers a cursor move left alone', () => {
    const s: Movable = source();
    s.move('alice', 'm1');
    s.move('bob', 'm2');
    const store: SeenByPort = seenByStore(s);
    const renders: Record<string, number> = { m1: 0, m2: 0, m3: 0 };
    const count: ProfilerOnRenderCallback = (id: string): void => { renders[id] += 1; };
    render(
      <SeenByContext.Provider value={store}>
        {ids.map((id: string) => <Profiler key={id} id={id} onRender={count}><SeenByRow messageId={id} /></Profiler>)}
      </SeenByContext.Provider>,
    );
    const before: Record<string, number> = { ...renders };
    s.move('bob', 'm3');
    expect(renders.m1).toBe(before.m1);
    expect(renders.m2).toBeGreaterThan(before.m2);
    expect(renders.m3).toBeGreaterThan(before.m3);
  });
});
