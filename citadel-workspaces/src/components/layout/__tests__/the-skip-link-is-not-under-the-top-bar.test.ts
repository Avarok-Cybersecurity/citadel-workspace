/**
 * "Skip to main content" is shown when focused, at the top left, exactly where the fixed top bar
 * is. Both were z-50 and the bar comes later, so the focused link was drawn under it: invisible
 * (live audit on staging, 2026-12-25; WCAG 2.4.11 Focus Not Obscured). Its focused layer must
 * outrank the bar's, read from the classes the bundle is built from.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (p: string): string => readFileSync(join(process.cwd(), 'src', p), 'utf8');
const NAMED: Readonly<Record<string, number>> = { loader: 100, outage: 105, banner: 110, overlay: 120, alert: 130 };

function layer(className: string, prefix: string): number {
  const m: RegExpMatchArray | null = className.match(new RegExp(`(?:^|\\s)${prefix}z-(\\[\\d+\\]|\\d+|[a-z]+)(?=\\s|$)`));
  if (m === null) return 0;
  const v: string = m[1].replace(/[[\]]/g, '');
  return /^\d+$/.test(v) ? Number(v) : NAMED[v] ?? 0;
}

describe('the skip link', () => {
  it('is drawn above the top bar when it has focus', () => {
    const link: string = src('components/layout/AppLayout.tsx').match(/<a\s+href="#main-content"\s+className="([^"]+)"/)?.[1] ?? '';
    const bar: string = src('components/layout/sidebar/TopBar.tsx').match(/<header data-surface="topbar"[^>]*className="([^"]+)"/)?.[1] ?? '';
    expect(layer(bar, '')).toBeGreaterThan(0);
    expect(layer(link, 'focus:')).toBeGreaterThan(layer(bar, ''));
    // ...and above the agent's pill, which sits under the bar at the top of the page.
    expect(layer(link, 'focus:')).toBeGreaterThan(NAMED.banner);
  });
});
