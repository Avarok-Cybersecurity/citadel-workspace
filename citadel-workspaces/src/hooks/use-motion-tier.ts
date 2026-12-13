/**
 * How much script-driven motion may run: 'full', 'lite' or 'off' (lib/motion-tier.ts).
 *
 * The document's classes say what the app chose (motion-state writes them,
 * from the Animations setting, the device and the frame probe); the OS asking
 * for reduced motion makes it off on top, live. index.css honours the same pair
 * for CSS motion, so script and CSS motion stop for the same reasons. Read
 * every time the root's classes change, so a downgrade mid-session reaches a
 * tree already mounted.
 *
 * The OS preference is read from the media query itself rather than through
 * framer-motion, so a surface on the landing page (the network background) can
 * follow the tier without bringing the motion library with it.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { documentMotionTier } from '@/lib/motion-state';
import { motionTier, type MotionTier } from '@/lib/motion-tier';

const REDUCED_MOTION_QUERY: string = '(prefers-reduced-motion: reduce)';

function subscribeToReducedMotion(onChange: () => void): () => void {
  const query: MediaQueryList = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener('change', onChange);
  return (): void => query.removeEventListener('change', onChange);
}

function osReducesMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches;
}

export function useMotionTier(): MotionTier {
  const osReduces: boolean = useSyncExternalStore(subscribeToReducedMotion, osReducesMotion);
  const [chosen, setChosen] = useState<MotionTier>(documentMotionTier);
  useEffect((): (() => void) => {
    const observer: MutationObserver = new MutationObserver((): void => setChosen(documentMotionTier()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    setChosen(documentMotionTier());
    return (): void => observer.disconnect();
  }, []);
  return motionTier(chosen, osReduces);
}
