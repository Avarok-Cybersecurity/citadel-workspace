import { Profiler } from 'react';

/** Longer than the 5 ms React's scheduler works before it lets the page go on. */
const PAST_ONE_SLICE_MS: number = 8;

/**
 * Each commit inside takes longer than one slice, as on a busy machine. After a quick commit React
 * runs its effects before anything else gets a turn, so what an effect does late is never seen.
 */
export function onABusyMachine(shown: JSX.Element): JSX.Element {
  const spend = (): void => {
    const until: number = performance.now() + PAST_ONE_SLICE_MS;
    while (performance.now() < until) { /* the slice is used up */ }
  };
  return <Profiler id="busy-machine" onRender={spend}>{shown}</Profiler>;
}

/** Runs `then` once, right after the commit that showed something and before the page goes on. */
export function asShown<E extends Element>(shown: () => E | null, then: (element: E) => void): void {
  const observer: MutationObserver = new MutationObserver((): void => {
    const element: E | null = shown();
    if (element === null) return;
    observer.disconnect();
    then(element);
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
}

/** What held the keyboard at the moment something was shown. */
export function focusAsShown(shown: () => Element | null): () => Element | null {
  let held: Element | null = null;
  asShown(shown, (): void => { held = document.activeElement; });
  return (): Element | null => held;
}

/**
 * An answer that comes on its own, after the press that asked for it is over. A browser's
 * `window.event` is empty by then; React's development build leaves the press in jsdom's, and
 * would take the answer for a part of the press.
 */
export async function afterThePress(): Promise<void> {
  await new Promise<void>((resolve: () => void): void => { setTimeout(resolve, 0); });
  Object.defineProperty(window, 'event', { value: undefined, configurable: true, writable: true });
}
