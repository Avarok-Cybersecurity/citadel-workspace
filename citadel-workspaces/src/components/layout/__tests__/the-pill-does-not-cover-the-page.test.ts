/**
 * Inside the workspace shell the agent's pill ("Citadel Agent blocked by Chrome", "Allow access")
 * sat over the page: the first-run notifications banner's heading, every Settings title, and the
 * file manager's "Server Storage" tab (live audit on staging, 2026-12-25, 1440 and 390 px). Both
 * panes under the top bar now pad by --shell-top-room, which counts the pill's published room.
 *
 * Read from the sources the bundle is built from: the layout itself needs a browser, and the live
 * check (the pill's box against the first heading's) is in the audit's STATUS.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = (path: string): string => readFileSync(resolve(__dirname, '../../..', path), 'utf8');

describe("the shell leaves the pill's room at the top of the page", () => {
  it('--shell-top-room is the top bar plus everything fixed under it, the pill included', () => {
    const css: string = src('index.css');
    expect(css).toMatch(/--shell-top-room:\s*calc\(3\.5rem \+ var\(--page-top-room\)\)/);
    expect(css).toMatch(/--page-top-room:[^;]*var\(--agent-pill-room, 0px\)/);
  });

  it.each([
    ['the page', 'components/layout/AppLayout.tsx', /id="main-content"[\s\S]*?className="([^"]*)"/],
    ['a notice above it', 'components/layout/notice-shelf/NoticeShelf.tsx', /'(max-h-\[45dvh\][^']*)'/],
  ])('%s pads by it', (_what: string, path: string, pattern: RegExp) => {
    const className: string = src(path).match(pattern)?.[1] ?? '';
    expect(className).toMatch(/\bpt-\[calc\(var\(--shell-top-room\)/);
    expect(className).not.toMatch(/pt-\[calc\(3\.5rem\+var\(--offline-banner-height,0px\)/);
  });
});
