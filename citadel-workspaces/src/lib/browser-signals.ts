/**
 * Yes/no facts the browser announces when they change: whether this page is in front, whether
 * the device has a network. Code that would otherwise poll for them takes a `BooleanSignal`
 * instead (SBIO), so a test hands in a fake it flips by hand and the page hands in these.
 */
export interface BooleanSignal {
  read(): boolean;
  /** Calls `listener` after each change; the returned function unsubscribes. */
  subscribe(listener: () => void): () => void;
}

function listenOn(target: EventTarget, events: readonly string[], listener: () => void): () => void {
  for (const e of events) target.addEventListener(e, listener);
  return (): void => { for (const e of events) target.removeEventListener(e, listener); };
}

/** The page is visible (not a background tab, not minimised). */
export function pageVisibility(doc: Document): BooleanSignal {
  return {
    read: (): boolean => doc.visibilityState === 'visible',
    subscribe: (listener: () => void): (() => void) => listenOn(doc, ['visibilitychange'], listener),
  };
}

/** The browser believes the device has a network. */
export function networkOnline(win: Window): BooleanSignal {
  return {
    read: (): boolean => win.navigator.onLine,
    subscribe: (listener: () => void): (() => void) => listenOn(win, ['online', 'offline'], listener),
  };
}
