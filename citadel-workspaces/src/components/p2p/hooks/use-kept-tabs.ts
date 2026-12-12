/**
 * A chat's document tabs as one state that is both what the row shows and what this device keeps
 * (lib/chat/tab-memory): every open, close, move, rename and selection is one change, applied here
 * at once and written to the account's record at once. On arrival the record is read back; a change
 * made before it answered is applied on top of what it held, so nothing chosen in that moment is lost.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import { errorLog } from '@/lib/debug-config';
import { chatDocumentFormat } from '@/lib/p2p/chat-document-id';
import { NO_TABS, applyChange, restoredState, type KeptTab, type TabChange, type TabState } from '@/lib/chat/tab-memory/tab-memory-rules';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';

export interface KeptTabs {
  readonly state: TabState;
  readonly stateRef: MutableRefObject<TabState>;
  readonly apply: (change: TabChange) => void;
}

/** A kept tab this version can open again: one made in the earlier chat editor is dropped on return. */
const opensAgain = (tab: KeptTab): boolean => chatDocumentFormat(tab.id) === 'cdoc';

export function useKeptTabs(memory: TabMemoryPort | null, onRestored: (state: TabState) => void): KeptTabs {
  const [state, setState] = useState<TabState>(NO_TABS);
  const stateRef: MutableRefObject<TabState> = useRef<TabState>(NO_TABS);
  const pending: MutableRefObject<TabChange[] | null> = useRef<TabChange[] | null>(null);
  const memoryRef: MutableRefObject<TabMemoryPort | null> = useRef<TabMemoryPort | null>(memory);
  memoryRef.current = memory;
  const restoredRef: MutableRefObject<(state: TabState) => void> = useRef(onRestored);
  restoredRef.current = onRestored;

  const apply: (change: TabChange) => void = useCallback((change: TabChange): void => {
    stateRef.current = applyChange(stateRef.current, change);
    setState(stateRef.current);
    pending.current?.push(change);
    memoryRef.current?.change(change).catch((error: unknown): void => errorLog('ChatTabs', 'the open tabs were not kept on this device', error));
  }, []);

  const key: string | null = memory?.key ?? null;
  useEffect((): (() => void) | undefined => {
    const port: TabMemoryPort | null = memoryRef.current;
    if (port === null) return undefined;
    let live: boolean = true;
    pending.current = [];
    port.load().then((kept: TabState): void => {
      if (!live) return;
      const reopened: TabState = restoredState(kept, opensAgain);
      // A tab that cannot open again leaves the record too, quietly: it would never show.
      for (const gone of kept.tabs.filter((t: KeptTab): boolean => !reopened.tabs.includes(t))) {
        port.change({ kind: 'close', id: gone.id }).catch((error: unknown): void => errorLog('ChatTabs', 'a tab that cannot open again stayed kept', error));
      }
      const restored: TabState = (pending.current ?? []).reduce(applyChange, reopened);
      pending.current = null;
      stateRef.current = restored;
      setState(restored);
      restoredRef.current(restored);
    }).catch((error: unknown): void => {
      pending.current = null;
      errorLog('ChatTabs', 'the tabs kept on this device could not be read', error);
    });
    return (): void => { live = false; };
  }, [key]);

  return { state, stateRef, apply };
}
