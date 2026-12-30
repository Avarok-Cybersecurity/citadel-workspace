/**
 * Whether this person has their Desktop tab open in this space. It is theirs alone: kept with
 * the account's tabs for this pane on this device (lib/chat/tab-memory), never written to the
 * space, so opening or closing it changes nobody else's row. Without a memory (no signed-in
 * account yet) it lasts as long as the pane.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';
import type { KeptTab, TabState } from '@/lib/chat/tab-memory/tab-memory-rules';
import { DESKTOP_TAB } from '@/lib/node-tabs/tab-list';
import { errorLog } from '@/lib/debug-config';

export interface DesktopTab {
  readonly open: boolean;
  readonly show: () => void;
  readonly close: () => void;
}

const KEPT: KeptTab = { id: DESKTOP_TAB.key, title: 'Desktop' };

export function useDesktopTab(memory: TabMemoryPort | null): DesktopTab {
  const [open, setOpen] = useState<boolean>(false);
  const memoryRef: MutableRefObject<TabMemoryPort | null> = useRef<TabMemoryPort | null>(memory);
  memoryRef.current = memory;
  const memoryKey: string | null = memory?.key ?? null;
  // A choice made before the kept answer arrives wins over it.
  const chosen: MutableRefObject<boolean> = useRef<boolean>(false);
  useEffect((): (() => void) | undefined => {
    const port: TabMemoryPort | null = memoryRef.current;
    if (memoryKey === null || port === null) return undefined;
    let live: boolean = true;
    port.load().then((kept: TabState): void => { if (live && !chosen.current) setOpen(kept.tabs.some((tab: KeptTab): boolean => tab.id === KEPT.id)); })
      .catch((error: unknown): void => errorLog('NodeTabs', 'whether the Desktop tab was open could not be read on this device', error));
    return (): void => { live = false; };
  }, [memoryKey]);

  const set: (next: boolean) => void = useCallback((next: boolean): void => {
    chosen.current = true;
    setOpen(next);
    memoryRef.current?.change(next ? { kind: 'open', tab: KEPT } : { kind: 'close', id: KEPT.id })
      .catch((error: unknown): void => errorLog('NodeTabs', 'the Desktop tab was not kept on this device', error));
  }, []);
  const show: () => void = useCallback((): void => set(true), [set]);
  const close: () => void = useCallback((): void => set(false), [set]);
  return { open, show, close };
}
