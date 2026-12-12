/**
 * The agent's strip ("out of step", "update ready") is fixed at the top, so it takes no space.
 * It lay over the landing page's Active Sessions buttons, the only way into "Open here too", and
 * over the first row of the workspace. It publishes its height, and everything that makes room for
 * the offline banner makes room for it too.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { useRef, type RefObject } from 'react';
import { useStripHeight } from '../use-strip-height';

const HEIGHT: string = '--agent-strip-height';
const published = (): string => document.documentElement.style.getPropertyValue(HEIGHT);

function Strip({ showing }: { showing: boolean }): JSX.Element | null {
  const ref: RefObject<HTMLDivElement> = useRef<HTMLDivElement>(null);
  useStripHeight(ref, showing);
  return showing ? <div ref={ref}>strip</div> : null;
}

describe('the agent strip', () => {
  const real: PropertyDescriptor | undefined = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  // jsdom lays nothing out: 33 px is the strip's height at 1280 px in the real app.
  beforeAll((): void => { Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: (): number => 33 }); });
  afterAll((): void => { if (real) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', real); });
  afterEach(cleanup);

  it('publishes its height while it shows, and gives the room back', () => {
    const { rerender, unmount } = render(<Strip showing />);
    expect(published()).toBe('33px');
    rerender(<Strip showing={false} />);
    expect(published()).toBe('');
    rerender(<Strip showing />);
    unmount();
    expect(published()).toBe('');
  });

  // The glass material places the page under the bar itself (styles/material.css), and so does typing with the bar away (keyboard.css).
  it.each(['src/styles/material.css', 'src/styles/keyboard.css'])('%s makes room for it too', (file: string): void => {
    const source: string = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(source).toMatch(/var\(--offline-banner-height, 0px\)\)? \+ var\(--agent-strip-height, 0px\)/);
  });

  it.each([
    ['src/components/layout/AppLayout.tsx', 2],
    ['src/components/create-workspace/CreateWorkspaceLayout.tsx', 1],
    ['src/pages/Legal.tsx', 1],
    ['src/pages/Agent.tsx', 1],
    ['src/pages/SignIn.tsx', 1],
  ])('%s makes room for it beside the offline banner', (file: string, places: number) => {
    const source: string = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(source.match(/var\(--offline-banner-height,0px\)\+var\(--agent-strip-height,0px\)/g) ?? []).toHaveLength(places);
  });
});
