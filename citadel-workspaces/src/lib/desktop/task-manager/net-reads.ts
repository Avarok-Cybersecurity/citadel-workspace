/** What the apps' web requests moved, as figures: totals as the agent counts them, and how fast out of two of its answers. Pure. */
import { is, said, UNMEASURED, WAITING, type Figure } from './figure';
import { GAP_MS } from './history';
import type { Figures } from './rows';

/** In bytes, or in bytes a second. */
export interface Moved { readonly sent: number; readonly received: number }
export type NetMissing = 'signed-out' | 'in-page' | 'older' | 'not-connected' | 'silent';
export type NetAnswer =
  /** By installed app, since the agent started; null for one it would not answer for. */
  | { readonly kind: 'is'; readonly at: number; readonly moved: ReadonlyMap<string, Moved | null> }
  | { readonly kind: 'missing'; readonly why: NetMissing };
export const NET_MISSING_WORDS: Readonly<Record<NetMissing, string>> = {
  'signed-out': 'Nobody is signed in here.',
  'in-page': 'Apps reach the web through the Citadel Agent installed on a computer, and there is none here.',
  older: 'The Citadel Agent installed here does not carry apps’ web requests. Update it to see them.',
  'not-connected': 'The Citadel Agent is not connected. Its figures appear when it is.',
  silent: 'The Citadel Agent did not give its figures. It is being asked again.',
};

export interface NetNow { /** null before the first. */ readonly answer: NetAnswer | null; /** Bytes a second, by installed app. */ readonly rates: ReadonlyMap<string, Moved> }
export const NO_NET: NetNow = { answer: null, rates: new Map() };

/** `next` after what was known: a rate needs two answers near enough to each other, and counts that only grew. */
export function withAnswer(was: NetNow, next: NetAnswer | null): NetNow {
  const { answer: last }: NetNow = was;
  if (next === last) return was;
  if (next === null || next.kind === 'missing' || last === null || last.kind === 'missing') return { answer: next, rates: new Map() };
  const ms: number = next.at - last.at;
  if (ms <= 0 || ms > GAP_MS) return { answer: next, rates: new Map() };
  const rates: readonly (readonly [string, Moved])[] = [...next.moved].flatMap(([id, now]: readonly [string, Moved | null]): readonly (readonly [string, Moved])[] => {
    const before: Moved | null = last.moved.get(id) ?? null;
    if (now === null || before === null || now.sent < before.sent || now.received < before.received) return [];
    return [[id, { sent: ((now.sent - before.sent) * 1000) / ms, received: ((now.received - before.received) * 1000) / ms }]];
  });
  return { answer: next, rates: new Map(rates) };
}

type NetFigures = Pick<Figures, 'up' | 'dn' | 'sent' | 'recv'>;
const every = (f: Figure): NetFigures => ({ up: f, dn: f, sent: f, recv: f });
/** In place of a figure that stands on another window of the same app. */
export const SHARED_FIGURE: Figure = said('Shared');
export const SHARED_WHERE: string = 'Counted for all windows of this app together, on the first of them';

/** The figures of a window of `install` (null: of none the agent counts). They are the app's, not the window's: `first` says whether this is the window they stand on. */
export function movedBy({ answer, rates }: NetNow, install: string | null, first: boolean): NetFigures {
  if (install === null || answer?.kind === 'missing') return every(UNMEASURED);
  const total: Moved | null | undefined = answer?.moved.get(install);
  if (total === undefined) return every(WAITING);
  if (total === null) return every(UNMEASURED);
  if (!first) return every(SHARED_FIGURE);
  const rate: Moved | undefined = rates.get(install);
  return { up: rate === undefined ? WAITING : is(rate.sent), dn: rate === undefined ? WAITING : is(rate.received), sent: is(total.sent), recv: is(total.received) };
}

/** All apps together, for the graph; null where nothing is known. */
export const ratesTogether = ({ rates }: NetNow): { readonly up: number | null; readonly dn: number | null } => {
  const all: readonly Moved[] = [...rates.values()];
  const of = (pick: (m: Moved) => number): number | null => (all.length === 0 ? null : all.reduce((sum: number, m: Moved): number => sum + pick(m), 0));
  return { up: of((m: Moved): number => m.sent), dn: of((m: Moved): number => m.received) };
};
