/**
 * Scroll anchoring for peers' updates. The page view names the content on screen (positions,
 * anchored to CRDT units as a caret is); around each peer's update their rectangles are read
 * before and after, so the view scrolls by exactly how far that content moved and nothing on
 * screen moves under the person reading or typing. A browser's own scroll anchoring cannot do
 * this: the pages are canvases of a fixed size, and what moves is the text drawn inside them.
 *
 * More than one anchor, because a line pushed off the foot of a page reappears at the head of
 * the next: it moved a page's margins and gap, where everything else on screen moved a line.
 * The first anchor that stayed on its page is the one followed.
 */
import type { AnchorMove, EditorPosition, PageRect, PeerView } from './controller';
import type { Pt100 } from './model-values';
import type { CdocClient } from '../worker/cdoc-client';
import { decodePeerView, decodePosition, encodeAwareness } from './wire/decode-records';

/** The worker's hit test, unqueued: the session's queue calls it. */
export async function hitTestOn(client: CdocClient, page: number, x: Pt100, y: Pt100): Promise<EditorPosition> {
  return decodePosition((await client.request({ kind: 'hitTest', page, x, y })).position);
}

/** An awareness record mapped onto this replica's pages, unqueued. */
export async function peerViewOn(client: CdocClient, record: Uint8Array): Promise<PeerView> {
  return decodePeerView((await client.request({ kind: 'peerView', record })).record);
}

export interface AnchorPoint {
  readonly page: number;
  readonly x: Pt100;
  readonly y: Pt100;
}

export interface AnchorPorts {
  /** The position nearest a page point (the worker's hit test), unqueued: the caller is the session's queue. */
  hitTest(page: number, x: Pt100, y: Pt100): Promise<EditorPosition>;
  /** Where `position` is drawn now, or null when this replica cannot place it. */
  rectOf(position: EditorPosition): Promise<PageRect | null>;
}

export class ScrollAnchor {
  private positions: readonly EditorPosition[] = [];

  constructor(private readonly ports: AnchorPorts) {}

  /** Over the worker's editor: a position is placed as any peer's caret is (an awareness record of it). */
  static over(client: CdocClient): ScrollAnchor {
    return new ScrollAnchor({
      hitTest: (page: number, x: Pt100, y: Pt100): Promise<EditorPosition> => hitTestOn(client, page, x, y),
      rectOf: async (at: EditorPosition): Promise<PageRect | null> => (await peerViewOn(client, encodeAwareness({ client: 0n, anchor: at, head: at }))).caret,
    });
  }

  /** The content at these page points, in order of preference, is what the view keeps still. */
  async at(points: readonly AnchorPoint[]): Promise<void> {
    const found: EditorPosition[] = [];
    for (const p of points) found.push(await this.ports.hitTest(p.page, p.x, p.y));
    this.positions = found;
  }

  /** Runs `apply` (a peer's update) and reports where the anchor was before and after it. */
  async around<T>(apply: () => Promise<T>): Promise<{ readonly value: T; readonly anchor: AnchorMove | null }> {
    const positions: readonly EditorPosition[] = this.positions;
    const before: (PageRect | null)[] = [];
    for (const p of positions) before.push(await this.ports.rectOf(p));
    const value: T = await apply();
    const moves: AnchorMove[] = [];
    for (const [i, p] of positions.entries()) {
      const [from, to]: [PageRect | null, PageRect | null] = [before[i], await this.ports.rectOf(p)];
      if (from !== null && to !== null) moves.push({ before: from, after: to });
    }
    return { value, anchor: moves.find((m: AnchorMove): boolean => m.before.page === m.after.page) ?? moves[0] ?? null };
  }
}
