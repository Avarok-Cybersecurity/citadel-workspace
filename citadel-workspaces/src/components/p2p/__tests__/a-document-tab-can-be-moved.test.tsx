/**
 * A chat's document tab moves by dragging it onto another, or by Move left / Move right in its
 * menu (a long press on a phone, the context-menu key on a keyboard). Messages never moves, and
 * a tab offers no move it cannot make. Real tab bar and menu; the only fake is the move callback.
 */
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { ChatTabBar, MESSAGES_TAB, createLiveDocumentTab, type ChatTab } from '../ChatTabBar';

const tabs: ChatTab[] = [MESSAGES_TAB, createLiveDocumentTab('cdoc-a', 'Plan'), createLiveDocumentTab('cdoc-b', 'Budget'), createLiveDocumentTab('cdoc-c', 'Notes')];

function setup(): Mock {
  const onTabMove: Mock = vi.fn();
  render(<ChatTabBar tabs={tabs} activeTabId="messages" onTabSelect={vi.fn()} onTabClose={vi.fn()} onTabMove={onTabMove} onTabRename={vi.fn()} renamable={(): boolean => false} trailing={null} inTitleBar={false} />);
  return onTabMove;
}

/** jsdom has no DataTransfer: the drag events carry a stand-in with the fields the bar sets. */
function drag(kind: 'dragStart' | 'dragOver' | 'drop', target: HTMLElement): void {
  const event: Event = createEvent[kind](target);
  Object.defineProperty(event, 'dataTransfer', { value: { setData: vi.fn(), effectAllowed: '', dropEffect: '' } });
  fireEvent(target, event);
}

afterEach(cleanup);

describe('moving a document tab', () => {
  it('dragged onto the first document, takes its place', () => {
    const onTabMove: Mock = setup();
    drag('dragStart', screen.getByTestId('chat-tab-slot-doc-cdoc-c'));
    drag('dragOver', screen.getByTestId('chat-tab-slot-doc-cdoc-a'));
    drag('drop', screen.getByTestId('chat-tab-slot-doc-cdoc-a'));
    expect(onTabMove).toHaveBeenCalledWith('doc-cdoc-c', 0);
  });

  it('cannot be dropped on Messages, and Messages cannot be dragged', () => {
    const onTabMove: Mock = setup();
    expect(screen.getByTestId('chat-tab-slot-messages').getAttribute('draggable')).toBeNull();
    drag('dragStart', screen.getByTestId('chat-tab-slot-doc-cdoc-b'));
    drag('drop', screen.getByTestId('chat-tab-slot-messages'));
    expect(onTabMove).not.toHaveBeenCalled();
  });

  it('moves one place from its menu, and offers only the moves it can make', async () => {
    const onTabMove: Mock = setup();
    fireEvent.contextMenu(screen.getByRole('button', { name: /^Plan$/ }));
    expect(screen.queryByTestId('tab-move-left')).toBeNull();
    fireEvent.click(await screen.findByTestId('tab-move-right'));
    expect(onTabMove).toHaveBeenCalledWith('doc-cdoc-a', 1);
  });
});
