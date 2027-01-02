import { useEffect, useState } from 'react';

/** Whether a media query holds, kept current as it changes. */
export function useMediaQuery(query: string): boolean {
  const [holds, setHolds] = useState<boolean>(() => window.matchMedia(query).matches);
  useEffect(() => {
    const mql: MediaQueryList = window.matchMedia(query);
    const onChange = (): void => setHolds(mql.matches);
    mql.addEventListener('change', onChange);
    onChange();
    return (): void => mql.removeEventListener('change', onChange);
  }, [query]);
  return holds;
}
