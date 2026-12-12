/**
 * What a chat with documents shows, decided from its tabs and its width: the conversation alone,
 * a document alone (tabs, where the two cannot sit side by side), both side by side ("docked"),
 * or the document with the conversation folded to a rail ("folded"). And how the conversation
 * moves between them. Pure: the pane (components/chat/pane/doc-dock) measures and animates.
 */

/** The part of a chat tab this reads. */
export interface DockTab {
  readonly id: string;
  readonly type: 'messages' | 'live_document' | 'app';
}

export type DockView = 'conversation' | 'document' | 'docked' | 'folded';

/** How the conversation moves as the view changes: into the dock, out to full width, folded or unfolded. */
export type DockMotion = 'dock' | 'undock' | 'fold' | 'unfold';

interface ShownInput {
  readonly tabs: readonly DockTab[];
  readonly activeTabId: string;
}

/**
 * The document tab whose document is shown, or null for none. The chosen tab alone decides: a
 * document tab shows its document (the conversation docked beside it where there is room), and
 * Messages shows the conversation by itself, the document closed and nothing docked. A second
 * source (the document chosen last, kept beside the conversation) once left the document on
 * screen after Messages was chosen.
 */
export function shownDocumentTab({ tabs, activeTabId }: ShownInput): string | null {
  return tabs.some((t: DockTab): boolean => t.id === activeTabId && t.type === 'live_document') ? activeTabId : null;
}

export function dockView({ side, collapsed, shownDocument }: { side: boolean; collapsed: boolean; shownDocument: string | null }): DockView {
  if (shownDocument === null) return 'conversation';
  if (!side) return 'document';
  return collapsed ? 'folded' : 'docked';
}

/** Whether the conversation's messages are on screen to be read. */
export function conversationInFront(view: DockView): boolean {
  return view === 'conversation' || view === 'docked';
}

/** The move from `from` to `to`; null where nothing slides (no change, or a resize across the breakpoint). */
export function dockMotion(from: DockView, to: DockView): DockMotion | null {
  if (to === 'docked') return from === 'conversation' ? 'dock' : from === 'folded' ? 'unfold' : null;
  if (to === 'conversation') return from === 'docked' || from === 'folded' ? 'undock' : null;
  if (to === 'folded') return from === 'docked' ? 'fold' : null;
  return null;
}
