/**
 * Who is in which window of one place, from what their clients said and how long ago. Who said it is
 * the number the server stamped on it. Bounded in every direction, so nobody can fill it. Pure: the
 * time is handed in.
 */
import type { PeopleMessage, Seat } from './message';
import { HOLDS_FOR } from './pace';

/** One person in one window. */
export interface Present { readonly cid: bigint; /** Wall-clock ms. */ readonly since: number }

/** Pages one person may be on at once here; past it their oldest is forgotten. */
export const MAX_SOURCES: number = 8;
/** People kept per place. */
export const MAX_PEOPLE: number = 200;

interface Said { readonly heardAt: number; readonly until: number; readonly since: ReadonlyMap<string, number> }

export class PeopleBook {
  private readonly said: Map<bigint, Map<string, Said>> = new Map();

  constructor(private readonly self: bigint) {}

  /** Whether this page of theirs is one not known until now, and so one that does not know us. */
  heard(from: bigint, message: PeopleMessage, now: number): boolean {
    if (from === this.self || from <= 0n) return false;
    const pages: Map<string, Said> = this.said.get(from) ?? new Map<string, Said>();
    const was: Said | undefined = pages.get(message.source);
    if (message.seats.length === 0) {
      pages.delete(message.source);
      if (pages.size === 0) this.said.delete(from);
      return false;
    }
    if (was === undefined && pages.size === 0 && this.said.size >= MAX_PEOPLE) return false;
    // When they came is what was first heard: saying another time later moves nobody.
    const since: Map<string, number> = new Map(message.seats.map((s: Seat): [string, number] => [s.install, was?.since.get(s.install) ?? now - s.forMs]));
    if (was === undefined && pages.size >= MAX_SOURCES) pages.delete(oldest(pages));
    pages.set(message.source, { heardAt: now, until: now + message.beatMs * HOLDS_FOR, since });
    this.said.set(from, pages);
    return was === undefined;
  }

  /** Forgets who has not been heard of for too long. */
  expire(now: number): void { this.keep((s: Said): boolean => s.until > now); }

  /** The first moment somebody may be gone; null when nobody is here. */
  next(): number | null {
    const untils: number[] = [...this.said.values()].flatMap((pages: Map<string, Said>): number[] => [...pages.values()].map((s: Said): number => s.until));
    return untils.length === 0 ? null : Math.min(...untils);
  }

  /** After a link that was down: who says nothing by `until` went meanwhile. */
  doubt(until: number): void {
    for (const pages of this.said.values()) for (const [source, s] of pages) pages.set(source, { ...s, until: Math.min(s.until, until) });
  }

  clear(): void { this.said.clear(); }

  get people(): number { return this.said.size; }

  /** Who is in the window running `install`: longest here first, so somebody who comes stands at the end and nobody moves. */
  in(install: string): readonly Present[] {
    const all: Present[] = [];
    for (const [cid, pages] of this.said) {
      const times: number[] = [...pages.values()].flatMap((s: Said): number[] => { const at: number | undefined = s.since.get(install); return at === undefined ? [] : [at]; });
      if (times.length > 0) all.push({ cid, since: Math.min(...times) });
    }
    return all.sort((a: Present, b: Present): number => a.since - b.since || (a.cid < b.cid ? -1 : 1));
  }

  private keep(which: (s: Said) => boolean): void {
    for (const [cid, pages] of this.said) {
      for (const [source, s] of pages) if (!which(s)) pages.delete(source);
      if (pages.size === 0) this.said.delete(cid);
    }
  }
}

const oldest = (pages: ReadonlyMap<string, Said>): string => [...pages].reduce((a: [string, Said], b: [string, Said]): [string, Said] => (b[1].heardAt < a[1].heardAt ? b : a))[0];
