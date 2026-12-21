/**
 * Where the signed-in layout starts the new-features modal (AppNewFeatures.tsx): loaded by dynamic
 * import after first paint, as the Calendar's background work is. A chunk that does not load is
 * said, and the first-run step is cleared, so the notifications question after it still comes.
 */
import { useEffect, useState, type ComponentType } from 'react';
import { featuresStep } from '@/lib/first-run-steps';

export function NewFeaturesInBackground(): JSX.Element | null {
  const [Features, setFeatures] = useState<ComponentType | null>(null);
  useEffect((): (() => void) => {
    let live: boolean = true;
    import('./AppNewFeatures').then((m: typeof import('./AppNewFeatures')): void => {
      if (live) setFeatures(() => m.default);
    }, (error: unknown): void => {
      console.error('[new-features] the announcements could not load; nothing new is shown in this window', error);
      featuresStep.set('clear');
    });
    return (): void => { live = false; };
  }, []);
  return Features === null ? null : <Features />;
}
