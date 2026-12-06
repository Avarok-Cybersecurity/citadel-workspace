/**
 * Another person's edits never move this person's view. A peer's update that moves the caret
 * (their own text moved) never scrolls to it; a peer's edit above the viewport leaves the content
 * on screen where it was (the scroll anchor, use-steady-view.ts); local typing still scrolls the
 * caret into view. The page view over the real cdoc-edit, and a second real replica as the peer.
 * jsdom has no layout: the viewport is 800px tall and pages are laid out by layoutPages from the
 * editor's page sizes, as the column lays them out.
 */
import { describe, expect, it } from 'vitest';
import { act, screen, waitFor } from '@testing-library/react';
import { mount, settled, statedViewport, type, type Mounted } from './editor-harness';
import { columnTop, layoutPages, pointAtColumnY, type PageLayout } from '../page-view/page-layout';
import type { PagePoint } from '@/lib/cdoc/editor/input/pointer';
import { PAGE_GAP_PX } from '../page-view/PageColumn';
import { deviceScale, type DeviceScale } from '@/lib/cdoc/paint/units';
import type { EditorPosition, PageRect } from '@/lib/cdoc/editor/controller';
import { EditorSession } from '@/lib/cdoc/editor/editor-session';
import { encodeAwareness } from '@/lib/cdoc/editor/wire/decode-records';
import { inProcessRuntime, type TestRuntime } from '@/lib/cdoc/__tests__/wasm-rig';
import { NO_PICTURES } from '@/lib/cdoc/__tests__/no-pictures';

statedViewport();
const VIEWPORT: number = 800;
const SCALE: DeviceScale = deviceScale(1, 1);

const region = (): HTMLElement => screen.getByRole('region', { name: 'Document pages' });
const layoutOf = (m: Mounted): PageLayout => layoutPages(m.editor.pageSizes, SCALE, PAGE_GAP_PX);

interface Pair {
  readonly a: Mounted;
  readonly b: EditorSession;
  /** Runs `step` on B and delivers what it changed to A, as the relay does. */
  readonly peer: (step: (b: EditorSession) => Promise<unknown>) => Promise<void>;
}

/** A, on screen, with a long document; B a replica of it. */
async function pair(): Promise<Pair> {
  const a: Mounted = await mount('main-thread');
  await act(async () => { await a.editor.execute({ name: 'insertText', text: 'line\n'.repeat(150) }); });
  await settled(a.editor);
  const peerRuntime: TestRuntime = inProcessRuntime('main-thread');
  const b: EditorSession = await EditorSession.open({ client: peerRuntime.client, renderer: peerRuntime.renderer, pictures: NO_PICTURES }, 12n, { kind: 'snapshot', snapshot: await a.editor.snapshot() });
  const peer = async (step: (b: EditorSession) => Promise<unknown>): Promise<void> => {
    const updates: Uint8Array[] = [];
    const off: () => void = b.on('change', ({ update }: { readonly update: Uint8Array }): void => { updates.push(update); });
    await step(b);
    off();
    await act(async () => { for (const u of updates) await a.editor.applyRemote(u); });
    await settled(a.editor);
  };
  return { a, b, peer };
}

function scrollTo(top: number): void {
  act(() => {
    region().scrollTop = top;
    region().dispatchEvent(new Event('scroll'));
  });
}

/** Where `at` is drawn on A's screen, CSS px from the viewport's top. */
async function onScreen(m: Mounted, at: EditorPosition): Promise<number> {
  const rect: PageRect | null = (await m.editor.peerView(encodeAwareness({ client: 0n, anchor: at, head: at }))).caret;
  const top: number | null = rect === null ? null : columnTop(layoutOf(m), rect, SCALE.css);
  if (top === null) throw new Error('A cannot place the content');
  return top - region().scrollTop;
}

describe("a peer's edits", () => {
  it('never scroll to a caret they moved', async () => {
    const { a, peer } = await pair();
    scrollTo(0);
    await settled(a.editor);
    const caretBefore: PageRect | null = a.editor.state.caret;
    // A paragraph split well above A's caret (at the end) and below the view: A's caret moves down.
    await peer(async (b: EditorSession) => {
      await b.execute({ name: 'moveCaret', granularity: 'document', forward: false, extend: false });
      for (let i: number = 0; i < 40; i++) await b.execute({ name: 'moveCaret', granularity: 'line', forward: true, extend: false });
      await b.execute({ name: 'insertText', text: 'peer\n'.repeat(5) });
    });
    expect(a.editor.state.caret).not.toEqual(caretBefore);
    expect(region().scrollTop).toBe(0);
  });

  it('above the viewport leave the content on screen where it was', async () => {
    const { a, peer } = await pair();
    scrollTo(3 * VIEWPORT);
    await settled(a.editor);
    const top: PagePoint | null = pointAtColumnY(layoutOf(a), region().scrollTop, SCALE.css);
    if (top === null) throw new Error('no page at the top of the view');
    const shown: EditorPosition = await a.editor.hitTest(top.page, top.x, top.y);
    const before: number = await onScreen(a, shown);
    await peer(async (b: EditorSession) => {
      await b.execute({ name: 'moveCaret', granularity: 'document', forward: false, extend: false });
      await b.execute({ name: 'insertText', text: 'above\n'.repeat(12) });
      await b.execute({ name: 'insertBreak', kind: 'line' });
    });
    await waitFor(async () => expect(await onScreen(a, shown)).toBe(before));
    expect(region().scrollTop).toBeGreaterThan(3 * VIEWPORT);
  });

  it('leave local typing free to scroll the caret into view', async () => {
    const { a, peer } = await pair();
    scrollTo(0);
    await peer(async (b: EditorSession) => { await b.execute({ name: 'insertText', text: 'x' }); });
    type(a.input, 'z');
    await settled(a.editor);
    const caret: PageRect | null = a.editor.state.caret;
    const top: number | null = caret === null ? null : columnTop(layoutOf(a), caret, SCALE.css);
    if (top === null) throw new Error('no caret');
    await waitFor(() => expect(region().scrollTop).toBeGreaterThan(top - VIEWPORT));
    expect(top).toBeLessThanOrEqual(region().scrollTop + VIEWPORT);
  });
});
