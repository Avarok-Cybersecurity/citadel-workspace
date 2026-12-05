import { describe, expect, it } from 'vitest';
import { conversationInFront, dockMotion, dockView, shownDocumentTab, type DockTab } from '../dock-view';

const MESSAGES: DockTab = { id: 'messages', type: 'messages' };
const NOTES: DockTab = { id: 'doc-a', type: 'live_document' };
const PLAN: DockTab = { id: 'doc-b', type: 'live_document' };
const TABS: readonly DockTab[] = [MESSAGES, NOTES, PLAN];

describe('which document is shown', () => {
  it('is the active document tab', () => {
    expect(shownDocumentTab({ tabs: TABS, activeTabId: 'doc-b' })).toBe('doc-b');
    expect(shownDocumentTab({ tabs: TABS, activeTabId: 'doc-a' })).toBe('doc-a');
  });

  it('is none when Messages is chosen, though documents are open: the conversation shows alone', () => {
    expect(shownDocumentTab({ tabs: TABS, activeTabId: 'messages' })).toBeNull();
  });

  it('is none for a tab that is not an open document', () => {
    expect(shownDocumentTab({ tabs: [MESSAGES, PLAN], activeTabId: 'doc-a' })).toBeNull();
  });
});

describe('what the chat shows', () => {
  it('is the conversation alone with no document', () => {
    expect(dockView({ side: true, collapsed: false, shownDocument: null })).toBe('conversation');
    expect(dockView({ side: false, collapsed: true, shownDocument: null })).toBe('conversation');
  });

  it('is the document alone where they cannot sit side by side', () => {
    expect(dockView({ side: false, collapsed: false, shownDocument: 'doc-a' })).toBe('document');
  });

  it('is both side by side, or the document with the folded conversation', () => {
    expect(dockView({ side: true, collapsed: false, shownDocument: 'doc-a' })).toBe('docked');
    expect(dockView({ side: true, collapsed: true, shownDocument: 'doc-a' })).toBe('folded');
  });

  it('has the conversation in front wherever its messages can be read', () => {
    expect(conversationInFront('conversation')).toBe(true);
    expect(conversationInFront('docked')).toBe(true);
    expect(conversationInFront('document')).toBe(false);
    expect(conversationInFront('folded')).toBe(false);
  });
});

describe('how the conversation moves between views', () => {
  it('slides right into the dock as a document opens, and back to full width as it closes', () => {
    expect(dockMotion('conversation', 'docked')).toBe('dock');
    expect(dockMotion('docked', 'conversation')).toBe('undock');
  });

  it('folds to the right and unfolds from it', () => {
    expect(dockMotion('docked', 'folded')).toBe('fold');
    expect(dockMotion('folded', 'docked')).toBe('unfold');
  });

  it('does not move where nothing moved or the window was resized across the breakpoint', () => {
    expect(dockMotion('docked', 'docked')).toBeNull();
    expect(dockMotion('document', 'docked')).toBeNull();
    expect(dockMotion('docked', 'document')).toBeNull();
    expect(dockMotion('conversation', 'document')).toBeNull();
    expect(dockMotion('folded', 'conversation')).toBe('undock');
  });
});
