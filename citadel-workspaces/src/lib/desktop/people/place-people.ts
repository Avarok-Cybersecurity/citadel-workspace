/**
 * One place's side of "who is in which window": what this person's client says there, when, and what
 * it heard from the others. It reaches the world only through its ports, so two of them can be stood
 * against each other. While the person is in no window there it says nothing, and still listens.
 */
import { MAX_SEATS, readMessage, writeMessage, type PeopleMessage, type Seat } from './message';
import { PeopleBook, type Present } from './book';
import { ANSWER_GAP_MS, ANSWER_WITHIN_MS, beatFor, MIN_GAP_MS } from './pace';

export interface PeopleClock { readonly now: () => number; readonly after: (ms: number, run: () => void) => () => void }

export interface PlaceWorld {
  readonly clock: PeopleClock;
  /** From 0 up to 1. */
  readonly random: () => number;
  /** This person, as the server stamps them. */
  readonly self: bigint;
  /** This page's own name among the person's pages. */
  readonly source: string;
  /** Hands `payload` to the server for everyone in the place. `refused`: the server said no. */
  readonly send: (payload: Uint8Array, refused: () => void) => void;
  /** Who is there changed. */
  readonly changed: () => void;
}

/** The windows of the place this person is in now, by install, and since when. */
export type Seats = ReadonlyMap<string, number>;
const NOWHERE: Seats = new Map();
const same = (a: Seats, b: Seats): boolean => a.size === b.size && [...a].every(([install, since]: [string, number]): boolean => b.get(install) === since);

export class PlacePeople {
  private readonly book: PeopleBook;
  private seats: Seats = NOWHERE;
  /** The others were last told of a window; nobody needs a goodbye from someone they never heard. */
  private told: boolean = false;
  /** The next message asks who is here. */
  private asks: boolean = false;
  private up: boolean;
  private refused: boolean = false;
  private stopped: boolean = false;
  private answeredAt: number = -Infinity;
  private due: { readonly at: number; readonly cancel: () => void } | null = null;
  private expiry: (() => void) | null = null;

  /** `saidAt`: when this page last said anything in the place, -Infinity when it never did. */
  constructor(private readonly world: PlaceWorld, up: boolean, private saidAt: number) {
    this.book = new PeopleBook(world.self);
    this.up = up;
  }

  /** The person is in these windows and no others. */
  sit(seats: Seats): void {
    if (this.stopped || same(this.seats, seats)) return;
    if (this.seats.size === 0) this.asks = true;
    this.seats = seats;
    // Asking again after a no: the rights may be others now.
    this.refused = false;
    if (seats.size > 0 || this.told) this.sayIn(0);
    else this.hush();
  }

  heard(from: bigint, payload: Uint8Array): void {
    if (this.stopped || this.refused) return;
    const message: PeopleMessage | null = readMessage(payload);
    if (message === null) return;
    const newcomer: boolean = this.book.heard(from, message, this.world.clock.now());
    this.changed();
    // Someone who does not know us: told once, however many come at once.
    if ((newcomer || message.asks) && this.seats.size > 0) this.sayIn(Math.max(this.world.random() * ANSWER_WITHIN_MS, this.answeredAt + ANSWER_GAP_MS - this.world.clock.now()), true);
  }

  link(up: boolean): void {
    if (this.stopped || up === this.up) return;
    this.up = up;
    if (!up) { this.hush(); return; }
    // Nothing was heard while it was down: who is still here says so when asked.
    this.book.doubt(this.world.clock.now() + ANSWER_GAP_MS + ANSWER_WITHIN_MS);
    this.watch();
    this.asks = true;
    this.told = false;
    this.refused = false;
    if (this.seats.size > 0) this.sayIn(0);
  }

  get lastSaid(): number { return this.saidAt; }

  in(install: string): readonly Present[] { return this.book.in(install); }

  /** Says goodbye, if anyone was told, and is done. */
  stop(): void {
    if (this.stopped) return;
    this.hush();
    this.seats = NOWHERE;
    if (this.told && this.up && !this.refused) this.say();
    this.stopped = true;
    this.expiry?.();
    this.expiry = null;
    this.book.clear();
  }

  /** At the soonest of what is asked for; never less than MIN_GAP_MS after the last. */
  private sayIn(ms: number, answer: boolean = false): void {
    if (!this.up || this.refused) return;
    const now: number = this.world.clock.now();
    const at: number = Math.max(now + ms, this.saidAt + MIN_GAP_MS);
    if (answer) this.answeredAt = now;
    if (this.due !== null && this.due.at <= at) return;
    this.hush();
    if (at <= now) { this.say(); return; }
    this.due = { at, cancel: this.world.clock.after(at - now, (): void => { this.due = null; this.say(); }) };
  }

  private hush(): void {
    this.due?.cancel();
    this.due = null;
  }

  private say(): void {
    const now: number = this.world.clock.now();
    const beatMs: number = beatFor(this.book.people);
    const seats: Seat[] = [...this.seats].slice(0, MAX_SEATS).map(([install, since]: [string, number]): Seat => ({ install, forMs: now - since }));
    const { asks } = this;
    this.asks = false;
    this.told = seats.length > 0;
    this.saidAt = now;
    this.world.send(writeMessage({ source: this.world.source, asks: asks && seats.length > 0, beatMs, seats }), (): void => this.no());
    if (seats.length > 0) this.sayIn(beatMs);
  }

  /** The server refused: this person may not see the place, or not any more, so they know of nobody in it. */
  private no(): void {
    if (this.stopped) return;
    this.hush();
    this.refused = true;
    this.told = false;
    this.book.clear();
    this.changed();
  }

  private changed(): void {
    this.watch();
    this.world.changed();
  }

  private watch(): void {
    this.expiry?.();
    const next: number | null = this.book.next();
    this.expiry = next === null ? null : this.world.clock.after(Math.max(0, next - this.world.clock.now()), (): void => { this.expiry = null; this.book.expire(this.world.clock.now()); this.changed(); });
  }
}
