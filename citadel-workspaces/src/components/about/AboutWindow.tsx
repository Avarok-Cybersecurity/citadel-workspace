import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';

const About: LazyExoticComponent<ComponentType> = lazy(() => import('./About').then((m) => ({ default: m.About })));

/** The About page in a desktop window, which it scrolls in. */
export function AboutWindow(): JSX.Element {
  return (
    <div className="h-full overflow-y-auto bg-background p-[16px] text-foreground" data-testid="about-window">
      <Suspense fallback={<p role="status" className="text-[14px] text-muted-foreground">Loading…</p>}><About /></Suspense>
    </div>
  );
}
