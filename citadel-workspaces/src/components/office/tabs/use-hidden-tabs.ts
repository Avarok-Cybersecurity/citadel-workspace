/**
 * Which of a pane's tabs this person hid: read once per account and node from the account's tab
 * memory on this device, and each hide or show written there as a change. Without an account
 * (`memory` null) the choice lasts as long as the pane.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { TabMemoryPort } from '@/lib/chat/tab-memory/tab-memory-store';
import type { TabState } from '@/lib/chat/tab-memory/tab-memory-rules';
import { errorLog } from '@/lib/debug-config';

export interface HiddenTabKeys {
  readonly keys: readonly string[];
  readonly hide: (key: string) => void;
  readonly show: (key: string) => void;
}

const NONE: readonly string[] = [];

export function useHiddenTabKeys(memory: TabMemoryPort | null): HiddenTabKeys {
  const [keys, setKeys] = useState<readonly string[]>(NONE);
  const memoryRef: MutableRefObject<TabMemoryPort | null> = useRef<TabMemoryPort | null>(memory);
  memoryRef.current = memory;
  const memoryKey: string | null = memory?.key ?? null;
  useEffect((): (() => void) | undefined => {
    const port: TabMemoryPort | null = memoryRef.current;
    if (memoryKey === null || port === null) return undefined;
    let live: boolean = true;
    port.load().then((kept: TabState): void => { if (live) setKeys(kept.hidden); })
      .catch((error: unknown): void => errorLog('NodeTabs', 'the tabs hidden on this device could not be read', error));
    return (): void => { live = false; };
  }, [memoryKey]);

  const note: (kind: 'hide' | 'show', key: string) => void = useCallback((kind: 'hide' | 'show', key: string): void => {
    setKeys((now: readonly string[]): readonly string[] => {
      const rest: string[] = now.filter((k: string): boolean => k !== key);
      return kind === 'hide' ? [...rest, key] : rest;
    });
    memoryRef.current?.change({ kind, id: key }).catch((error: unknown): void => errorLog('NodeTabs', 'the hidden tab was not kept on this device', error));
  }, []);
  const hide: (key: string) => void = useCallback((key: string): void => note('hide', key), [note]);
  const show: (key: string) => void = useCallback((key: string): void => note('show', key), [note]);
  return { keys, hide, show };
}
