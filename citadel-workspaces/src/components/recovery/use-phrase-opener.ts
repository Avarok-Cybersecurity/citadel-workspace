import { useEffect, useRef } from 'react';

export interface PhraseOpener { opened: (testId: string) => void; kept: () => void }

/**
 * Gives the keyboard back to the button that asked for a new phrase once its question is answered
 * "Not now": the button may have been away while the question stood in its place.
 */
export function usePhraseOpener(asking: boolean): PhraseOpener {
  const from: React.MutableRefObject<string | null> = useRef<string | null>(null);
  const back: React.MutableRefObject<boolean> = useRef<boolean>(false);
  useEffect((): void => {
    if (asking || !back.current || from.current === null) return;
    back.current = false;
    document.querySelector<HTMLElement>(`[data-testid="${from.current}"]`)?.focus();
  }, [asking]);
  return { opened: (testId: string): void => { from.current = testId; }, kept: (): void => { back.current = true; } };
}
