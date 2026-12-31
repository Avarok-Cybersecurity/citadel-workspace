/** The desktop's one line about what was just done, and the way back from it, for a few seconds. */
import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { ClockPort } from './desk-ports';

export const NOTICE_MS: number = 6000;
export interface Notice { readonly n: number; readonly text: string; readonly undo: (() => void) | null }
export interface NoticeBoard { readonly now: Notice | null; readonly say: (text: string, undo: (() => void) | null) => void }

export function useNotice(clock: ClockPort): NoticeBoard {
  const [now, setNow] = useState<Notice | null>(null);
  const count: MutableRefObject<number> = useRef<number>(0);
  const cancel: MutableRefObject<() => void> = useRef<() => void>((): void => undefined);
  const say: NoticeBoard['say'] = useCallback((text: string, undo: (() => void) | null): void => {
    cancel.current();
    count.current += 1;
    const clear = (): void => { cancel.current(); setNow(null); };
    setNow({ n: count.current, text, undo: undo === null ? null : (): void => { clear(); undo(); } });
    cancel.current = clock.after(NOTICE_MS, (): void => setNow(null));
  }, [clock]);
  return useMemo((): NoticeBoard => ({ now, say }), [now, say]);
}
