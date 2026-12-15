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

  it('makes room for it beside the offline banner in the workspace', () => {
    const source: string = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
    expect(source.match(/var\(--offline-banner-height,0px\)\+var\(--agent-strip-height,0px\)/g) ?? []).toHaveLength(2);
  });

  // The pages outside the workspace take the room above them from one property, which the
  // Allow-access pill's room is in too: they once each summed banner and strip, and the pill covered them.
  it('is in the one room the pages outside the workspace make', () => {
    const css: string = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    expect(css).toContain('--page-top-room: calc(var(--offline-banner-height, 0px) + var(--agent-strip-height, 0px) + var(--agent-pill-room, 0px));');
  });

  it.each([
    'src/components/create-workspace/CreateWorkspaceLayout.tsx',
    'src/components/first-screen/FirstScreen.tsx',
    'src/pages/Legal.tsx',
    'src/pages/Agent.tsx',
    'src/pages/SignIn.tsx',
    'src/pages/NotFound.tsx',
    'src/pages/Connect.tsx',
    'src/pages/DeviceSettings.tsx',
  ])('%s makes that room', (file: string) => {
    const source: string = readFileSync(resolve(process.cwd(), file), 'utf8');
    expect(source.match(/var\(--page-top-room\)/g) ?? []).toHaveLength(1);
    expect(source).not.toMatch(/var\(--offline-banner-height,0px\)\+var\(--agent-strip-height,0px\)/);
  });
});
