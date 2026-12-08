import { useEffect, useState } from 'react';

/** Whether the window is at least `px` wide, kept current as it is resized. */
export function useMinWidth(px: number): boolean {
  const query: string = `(min-width: ${px}px)`;
  const [wide, setWide] = useState<boolean>(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql: MediaQueryList = window.matchMedia(query);
    const onChange = (): void => setWide(mql.matches);
    mql.addEventListener('change', onChange);
    onChange();
    return (): void => mql.removeEventListener('change', onChange);
  }, [query]);
  return wide;
}
