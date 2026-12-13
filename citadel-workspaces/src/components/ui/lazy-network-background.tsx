import { lazy, Suspense, type LazyExoticComponent } from 'react';
import type { NetworkBackgroundProps } from './network-background';

/**
 * The network background, fetched after the screen it decorates has rendered: it is decoration, so
 * its code stays off the landing page's critical path (scripts/check-bundle-budget.mjs) and the
 * first paint never waits for it. Until it arrives the screen's own ground shows, unchanged.
 */
const NetworkBackground: LazyExoticComponent<(props: NetworkBackgroundProps) => JSX.Element> = lazy(
  () => import('./network-background').then((m) => ({ default: m.NetworkBackground })),
);

export function LazyNetworkBackground(props: NetworkBackgroundProps): JSX.Element {
  return (
    <Suspense fallback={null}>
      <NetworkBackground {...props} />
    </Suspense>
  );
}
