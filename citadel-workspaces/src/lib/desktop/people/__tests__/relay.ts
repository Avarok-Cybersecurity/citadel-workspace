/**
 * The server's awareness relay as `kernel/command_processor/documents/reads.rs` has it, on a clock
 * a test turns: to every other session that may view the place, stamped with who sent it; refused
 * for a sender who may not view it. And the clients on it.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WindowPeople, type PeopleWire } from '../window-people';

const TABLE: string = readFileSync(join(process.cwd(), '..', 'docker', 'workspace-server', 'kernel.toml'), 'utf8').split('\n[documents]')[1].split(/\n\[/)[0];
/** As the server is set up. */
function limit(name: string): number {
  const found: RegExpMatchArray | null = new RegExp(`^\\s*${name}\\s*=\\s*(\\d+)`, 'm').exec(TABLE);
  if (found === null) throw new Error(`kernel.toml has no ${name}`);
  return Number(found[1]);
}
const [MOST_BYTES, A_SECOND]: readonly number[] = [limit('max_awareness_bytes'), limit('awareness_per_second')];

export class Clock {
  time: number = 1_000_000;
  private timers: { at: number; run: () => void }[] = [];
  readonly now = (): number => this.time;
  readonly after = (ms: number, run: () => void): (() => void) => {
    const timer: { at: number; run: () => void } = { at: this.time + ms, run };
    this.timers.push(timer);
    return (): void => { this.timers = this.timers.filter((t): boolean => t !== timer); };
  };
  forward(ms: number): void {
    const end: number = this.time + ms;
    for (;;) {
      const next: { at: number; run: () => void } | undefined = this.timers.filter((t): boolean => t.at <= end).sort((a, b): number => a.at - b.at)[0];
      if (next === undefined) break;
      this.timers = this.timers.filter((t): boolean => t !== next);
      this.time = Math.max(this.time, next.at);
      next.run();
    }
    this.time = end;
  }
}

export interface Sent { readonly from: bigint; readonly place: string; readonly payload: Uint8Array; readonly at: number }
interface Session { readonly cid: bigint; heard: ((place: string, from: bigint, payload: Uint8Array) => void) | null; link: ((up: boolean) => void) | null; up: boolean }

/** One page a person has open. */
export interface Page { readonly people: WindowPeople; readonly wire: PeopleWire; readonly session: Session }

export class Relay {
  readonly sent: Sent[] = [];
  /** Who of them each client knows for a bot. */
  readonly bots: Set<bigint> = new Set();
  readonly rights: Map<string, Set<bigint>> = new Map();
  private readonly sessions: Set<Session> = new Set();
  constructor(readonly clock: Clock) {}

  allow(place: string, ...cids: bigint[]): void { this.rights.set(place, new Set(cids)); }

  relay(from: bigint, place: string, payload: Uint8Array): boolean {
    const may: ReadonlySet<bigint> = this.rights.get(place) ?? new Set();
    if (!may.has(from)) return false;
    const recent: number = this.sent.filter((s: Sent): boolean => s.from === from && s.at > this.clock.time - 1_000).length;
    if (payload.byteLength > MOST_BYTES || recent >= A_SECOND) throw new Error('past the server’s limits');
    this.sent.push({ from, place, payload, at: this.clock.time });
    for (const s of this.sessions) if (s.cid !== from && s.up && may.has(s.cid)) s.heard?.(place, from, payload);
    return true;
  }

  /** One page of `cid`'s. */
  page(cid: bigint, names: ReadonlyMap<bigint, string> = new Map()): Page {
    const session: Session = { cid, heard: null, link: null, up: true };
    this.sessions.add(session);
    const wire: PeopleWire = {
      self: cid,
      send: (place: string, payload: Uint8Array, refused: () => void): void => { if (session.up && !this.relay(cid, place, payload)) refused(); },
      onHeard: (listener): (() => void) => { session.heard = listener; return (): void => { session.heard = null; }; },
      up: (): boolean => session.up,
      onLink: (listener): (() => void) => { session.link = listener; return (): void => { session.link = null; }; },
    };
    sources += 1;
    const source: string = `page-${sources}`;
    const people: WindowPeople = new WindowPeople({ clock: this.clock, random: (): number => 0.5, newSource: (): string => source,
      whoIs: (who: bigint) => ({ username: names.get(who) ?? null, name: names.get(who) ?? 'someone', kind: this.bots.has(who) ? 'bot' : 'person' }) });
    people.join(wire);
    return { people, wire, session };
  }

  cut(session: Session, up: boolean): void { session.up = up; session.link?.(up); }
}
let sources: number = 0;
