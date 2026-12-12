/**
 * Home's catch-up strip: what is waiting for this person, from what the app already holds. Each
 * conversation's unread count is the one its sidebar row shows (the same stores, read by
 * use-catch-up.ts); today's events are the workspace Calendar's. An item names one place and
 * opens it. Spaces carry no unread count in this app, so none is shown for them.
 */
import { formatUnreadCount } from '@/lib/format-unread';

export type CatchUpTarget =
  | { readonly kind: 'person'; readonly cid: bigint; readonly username: string }
  | { readonly kind: 'group'; readonly id: string }
  | { readonly kind: 'calendar'; readonly nodeId: string };

export interface CatchUpItem {
  readonly key: string;
  /** What is said first, in bold: "2 new", "14:00". */
  readonly lead: string;
  /** Where or what: "in Design sync", "from Teo Vance", an event's title. */
  readonly rest: string;
  readonly target: CatchUpTarget;
}

export interface UnreadChat {
  readonly cid: bigint;
  readonly peerUsername: string;
  /** What the person is called on screen. */
  readonly name: string;
  readonly unreadCount: number;
  readonly lastMessageTime?: number;
}

export interface UnreadGroup {
  readonly id: string;
  readonly name: string;
  readonly unreadCount: number;
  readonly lastMessageTime?: number;
}

export interface TodayEvent {
  readonly id: string;
  /** Null when this reader is shown only that the time is busy. */
  readonly title: string | null;
  /** Null for an all-day event. */
  readonly startMs: bigint | null;
  /** The start as the reader's Calendar writes it, or "All day". */
  readonly time: string;
  /** The space whose Calendar holds it. */
  readonly nodeId: string;
  readonly cancelled: boolean;
}

export interface CatchUpSources {
  readonly chats: readonly UnreadChat[];
  readonly groups: readonly UnreadGroup[];
  readonly events: readonly TodayEvent[];
}

interface Dated { readonly item: CatchUpItem; readonly at: number }

const newest = (a: Dated, b: Dated): number => b.at - a.at;
const lead = (count: number): string => `${formatUnreadCount(count)} new`;
/** All-day first, then by start. */
const byStart = (a: TodayEvent, b: TodayEvent): number => (a.startMs === null ? (b.startMs === null ? 0 : -1) : b.startMs === null ? 1 : a.startMs < b.startMs ? -1 : a.startMs > b.startMs ? 1 : 0);

export function catchUpItems({ chats, groups, events }: CatchUpSources): CatchUpItem[] {
  const unread: Dated[] = [
    ...chats.filter((c: UnreadChat): boolean => c.unreadCount > 0).map((c: UnreadChat): Dated => ({
      at: c.lastMessageTime ?? 0,
      item: { key: `person:${c.cid.toString()}`, lead: lead(c.unreadCount), rest: `from ${c.name}`, target: { kind: 'person', cid: c.cid, username: c.peerUsername } },
    })),
    ...groups.filter((g: UnreadGroup): boolean => g.unreadCount > 0).map((g: UnreadGroup): Dated => ({
      at: g.lastMessageTime ?? 0,
      item: { key: `group:${g.id}`, lead: lead(g.unreadCount), rest: `in ${g.name}`, target: { kind: 'group', id: g.id } },
    })),
  ].sort(newest);
  const today: CatchUpItem[] = events
    .filter((e: TodayEvent): e is TodayEvent & { title: string } => !e.cancelled && e.title !== null)
    .sort(byStart)
    .map((e: TodayEvent & { title: string }): CatchUpItem => ({ key: `event:${e.id}`, lead: e.time, rest: e.title, target: { kind: 'calendar', nodeId: e.nodeId } }));
  return [...unread.map((d: Dated): CatchUpItem => d.item), ...today];
}
