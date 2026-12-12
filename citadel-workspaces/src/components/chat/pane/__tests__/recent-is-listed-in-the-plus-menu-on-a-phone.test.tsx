/**
 * On a phone the "+" menu lists what was opened in the chat as rows of its own: a branch that opens
 * to the side has no side to open to at 390px, and its rows ran off the screen. A wider window keeps
 * the branch, so the menu stays short.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ComposerAddMenu } from '../ComposerAddMenu';
import type { RecentItem } from '@/lib/chat/recent/recent-items';

const ITEMS: RecentItem[] = [{ kind: 'document', id: 'd1', title: 'Launch plan', openedAt: null }, { kind: 'file', id: 'f1', title: 'notes.pdf', openedAt: null }];

async function plus(width: number, onOpenMenu: () => void, onOpenItem: (item: RecentItem) => void): Promise<void> {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  render(<ComposerAddMenu file={null} offered={['text']} messageType="text" onMessageTypeChange={vi.fn()} recent={{ items: ITEMS, failure: null, onOpenMenu, onOpenItem }} />);
  await act(async () => { fireEvent.keyDown(screen.getByTestId('composer-add'), { key: 'Enter' }); });
}

describe('Recent in the "+" menu', () => {
  afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 }); });

  it('is rows of the menu itself on a phone, read as the menu opens', async () => {
    const onOpenMenu: () => void = vi.fn();
    const onOpenItem: (item: RecentItem) => void = vi.fn();
    await plus(390, onOpenMenu, onOpenItem);
    expect(onOpenMenu).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('menuitem', { name: 'Recent in this chat' })).toBeNull();
    expect(screen.getByTestId('chat-recent-menu')).toHaveAccessibleName('Recent in this chat');
    expect(screen.getAllByTestId('chat-recent-item').map((row: HTMLElement) => row.dataset.recentId)).toEqual(['d1', 'f1']);
    await act(async () => { fireEvent.click(screen.getAllByTestId('chat-recent-item')[0]); });
    expect(onOpenItem).toHaveBeenCalledWith(ITEMS[0]);
  });

  it('stays a branch where there is room beside the menu, and is not read until it is opened', async () => {
    const onOpenMenu: () => void = vi.fn();
    await plus(1280, onOpenMenu, vi.fn());
    expect(screen.getByRole('menuitem', { name: 'Recent in this chat' })).toBeInTheDocument();
    expect(screen.queryAllByTestId('chat-recent-item')).toHaveLength(0);
    expect(onOpenMenu).not.toHaveBeenCalled();
  });
});
