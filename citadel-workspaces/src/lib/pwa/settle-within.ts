/** Resolves with what `listen` settles first, or `fallback` after `ms`; stops listening either way. */
export function settleWithin<T>(ms: number, fallback: T, listen: (settle: (value: T) => void) => () => void): Promise<T> {
  return new Promise<T>((resolve: (value: T) => void): void => {
    let settled: boolean = false;
    let stop: (() => void) | null = null;
    const settle = (value: T): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      stop?.();
      resolve(value);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout((): void => settle(fallback), ms);
    stop = listen(settle);
    if (settled) stop();
  });
}
