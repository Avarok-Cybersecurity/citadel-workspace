/**
 * At most one `run` in flight; calls made meanwhile collapse into one with the latest argument,
 * run when the one in flight settles. For reports that only the newest matters of (the scroll
 * anchor while scrolling), so a burst never queues a request per frame ahead of keystrokes.
 */
export function coalesced<T>(run: (value: T) => Promise<void>, onError: (error: unknown) => void): (value: T) => void {
  let busy: boolean = false;
  let next: { readonly value: T } | null = null;
  const start = (value: T): void => {
    busy = true;
    run(value).catch(onError).finally((): void => {
      busy = false;
      const queued: { readonly value: T } | null = next;
      next = null;
      if (queued !== null) start(queued.value);
    });
  };
  return (value: T): void => {
    if (busy) next = { value };
    else start(value);
  };
}
