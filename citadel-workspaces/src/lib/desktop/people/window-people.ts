/**
 * The people in each window of a person's desktops, one store per window. The store is the
 * window's: it is made with the window and goes with it, so what the window shows can be reloaded,
 * fail or be another app altogether, and the desktop be left and come back to, and it is all the
 * while the same store. The window's frame draws it and hands it to what is inside
 * (components/desktop/people); nothing inside can write it.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { Present } from './book';
import { PlacePeople, type PeopleClock, type Seats } from './place-people';
import type { SharedWindow } from './seats';

export type PersonKind = 'person' | 'bot';
/** One of the others in a window, as this client knows them: the name is its own roster's, never a sender's word. */
export interface WindowPerson {
  readonly cid: bigint;
  /** null while the roster has no name for them. */
  readonly username: string | null;
  readonly name: string;
  readonly kind: PersonKind;
  /** Wall-clock ms. */
  readonly since: number;
}
export type PeopleStore = Pick<ValueStore<readonly WindowPerson[]>, 'get' | 'subscribe'>;
export const NOBODY: readonly WindowPerson[] = [];

/** The way to the others, for the signed-in session. */
export interface PeopleWire {
  readonly self: bigint;
  readonly send: (place: string, payload: Uint8Array, refused: () => void) => void;
  readonly onHeard: (listener: (place: string, from: bigint, payload: Uint8Array) => void) => () => void;
  readonly up: () => boolean;
  readonly onLink: (listener: (up: boolean) => void) => () => void;
}

export interface PeopleWorld {
  readonly clock: PeopleClock;
  readonly random: () => number;
  readonly newSource: () => string;
  readonly whoIs: (cid: bigint) => Omit<WindowPerson, 'cid' | 'since'>;
}

/** What the desktops are now. */
export interface PeopleNow {
  /** Every window there is, shared or not. */
  readonly windows: readonly string[];
  readonly shared: readonly SharedWindow[];
  /** Whether the person is there to be seen: the page is before them, and they let others see them online. */
  readonly present: boolean;
}

const alike = (a: readonly WindowPerson[], b: readonly WindowPerson[]): boolean => a.length === b.length && a.every((p: WindowPerson, i: number): boolean => { const q: WindowPerson = b[i]; return p.cid === q.cid && p.since === q.since && p.name === q.name && p.username === q.username && p.kind === q.kind; });

/** People as they came, then bots as they came. */
const personsFirst = (all: readonly WindowPerson[]): readonly WindowPerson[] => [...all.filter((p: WindowPerson): boolean => p.kind === 'person'), ...all.filter((p: WindowPerson): boolean => p.kind === 'bot')];

export class WindowPeople {
  private readonly stores: Map<string, ValueStore<readonly WindowPerson[]>> = new Map();
  private readonly places: Map<string, PlacePeople> = new Map();
  /** When something was last said in a place that has no shared window now: closing one and opening it again is no way past the pace. */
  private readonly saidAt: Map<string, number> = new Map();
  /** Since when the person has each window before them. */
  private readonly opened: Map<string, number> = new Map();
  private now: PeopleNow = { windows: [], shared: [], present: false };
  private readonly source: string;
  private wire: { readonly at: PeopleWire; readonly stop: () => void } | null = null;

  constructor(private readonly world: PeopleWorld) { this.source = world.newSource(); }

  /** The window's store, there for as long as the window is. */
  of(key: string): PeopleStore {
    const known: ValueStore<readonly WindowPerson[]> | undefined = this.stores.get(key);
    if (known !== undefined) return known;
    const made: ValueStore<readonly WindowPerson[]> = createValueStore<readonly WindowPerson[]>('window-people', NOBODY);
    this.stores.set(key, made);
    return made;
  }

  /** Joined to a session's wire; null: nobody is signed in, and nobody is anywhere. */
  join(at: PeopleWire | null): void {
    this.stop();
    if (at === null) return;
    const stops: (() => void)[] = [
      at.onHeard((place: string, from: bigint, payload: Uint8Array): void => this.places.get(place)?.heard(from, payload)),
      at.onLink((up: boolean): void => { for (const p of this.places.values()) p.link(up); }),
    ];
    this.wire = { at, stop: (): void => stops.forEach((stop: () => void): void => stop()) };
    this.arrange();
  }

  update(now: PeopleNow): void {
    this.now = now;
    const there: ReadonlySet<string> = new Set(now.windows);
    for (const key of [...this.stores.keys()]) if (!there.has(key)) this.stores.delete(key);
    this.arrange();
  }

  /** The roster has other names. */
  renamed(): void { this.show(); }

  /** Goodbye to everyone, at once. `update` and `join` start again. */
  stop(): void {
    for (const p of this.places.values()) p.stop();
    this.places.clear();
    this.wire?.stop();
    this.wire = null;
    this.show();
  }

  private arrange(): void {
    if (this.wire === null) return;
    const { at } = this.wire;
    const { shared, present } = this.now;
    const wanted: ReadonlySet<string> = new Set(shared.map((w: SharedWindow): string => w.place));
    for (const [place, p] of this.places) if (!wanted.has(place)) { p.stop(); this.saidAt.set(place, p.lastSaid); this.places.delete(place); }
    for (const place of wanted) if (!this.places.has(place)) {
      this.places.set(place, new PlacePeople({
        clock: this.world.clock, random: this.world.random, self: at.self, source: this.source, changed: (): void => this.show(),
        send: (payload: Uint8Array, refused: () => void): void => at.send(place, payload, refused),
      }, at.up(), this.saidAt.get(place) ?? -Infinity));
    }
    const time: number = this.world.clock.now();
    const here: readonly SharedWindow[] = present ? shared.filter((w: SharedWindow): boolean => w.here) : [];
    for (const key of [...this.opened.keys()]) if (!here.some((w: SharedWindow): boolean => w.key === key)) this.opened.delete(key);
    const seats: Map<string, Map<string, number>> = new Map([...wanted].map((place: string): [string, Map<string, number>] => [place, new Map()]));
    for (const { key, place, install } of here) {
      const since: number = this.opened.get(key) ?? time;
      this.opened.set(key, since);
      const mine: Map<string, number> | undefined = seats.get(place);
      // Two windows of one app are one place to be in: since the first of them.
      mine?.set(install, Math.min(since, mine.get(install) ?? since));
    }
    for (const [place, p] of this.places) p.sit((seats.get(place) as Seats | undefined) ?? new Map());
    this.show();
  }

  private show(): void {
    const where: ReadonlyMap<string, SharedWindow> = new Map(this.now.shared.map((w: SharedWindow): [string, SharedWindow] => [w.key, w]));
    for (const key of this.now.windows) this.of(key);
    for (const [key, store] of this.stores) {
      const w: SharedWindow | undefined = where.get(key);
      const present: readonly Present[] = w === undefined ? [] : this.places.get(w.place)?.in(w.install) ?? [];
      const people: readonly WindowPerson[] = present.length === 0 ? NOBODY : personsFirst(present.map((p: Present): WindowPerson => ({ ...this.world.whoIs(p.cid), cid: p.cid, since: p.since })));
      if (!alike(store.get(), people)) store.set(people);
    }
  }
}
