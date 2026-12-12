/**
 * Moving a chat's document tab: by dragging it onto another, or by "Move left" / "Move right" in
 * its menu (a long press on a phone, the context-menu key on a keyboard). Messages stays first,
 * so a position is counted among the document tabs only.
 */
import { useRef, type DragEvent, type MutableRefObject } from 'react';

/** What a document tab offers to move it; null where the tab cannot move (Messages, a lone document). */
export interface TabMove {
  readonly left: (() => void) | null;
  readonly right: (() => void) | null;
  /** Spread on the tab: it can be dragged, and another tab dropped on it takes its place. */
  readonly drag: {
    readonly draggable: true;
    readonly onDragStart: (e: DragEvent<HTMLElement>) => void;
    readonly onDragOver: (e: DragEvent<HTMLElement>) => void;
    readonly onDrop: (e: DragEvent<HTMLElement>) => void;
    readonly onDragEnd: () => void;
  };
}

const KIND: string = 'application/x-citadel-chat-tab';

/** One per row: which tab is being dragged, and each document tab's moves. */
export function useTabMoves(documentIds: readonly string[], onMove: (tabId: string, to: number) => void): (tabId: string) => TabMove | null {
  const dragging: MutableRefObject<string | null> = useRef<string | null>(null);
  return (tabId: string): TabMove | null => {
    const at: number = documentIds.indexOf(tabId);
    if (at < 0 || documentIds.length < 2) return null;
    return {
      left: at > 0 ? (): void => onMove(tabId, at - 1) : null,
      right: at < documentIds.length - 1 ? (): void => onMove(tabId, at + 1) : null,
      drag: {
        draggable: true,
        onDragStart: (e: DragEvent<HTMLElement>): void => {
          dragging.current = tabId;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(KIND, tabId);
        },
        onDragOver: (e: DragEvent<HTMLElement>): void => {
          if (dragging.current === null) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        },
        onDrop: (e: DragEvent<HTMLElement>): void => {
          const moved: string | null = dragging.current;
          dragging.current = null;
          if (moved === null || moved === tabId) return;
          e.preventDefault();
          onMove(moved, at);
        },
        onDragEnd: (): void => { dragging.current = null; },
      },
    };
  };
}
