/**
 * What one client says to the others in a place: which of its shared windows its person is in, by
 * the install each runs and for how long. There is no name in it, no title, path or app, and
 * nothing about who is speaking: that is the server's stamp (`from_cid`), and what a message said of
 * itself would not be believed.
 *
 * Read as strictly as it is written. What does not read is nobody's.
 */
import { decodeCbor, encodeCbor, isCborMap, type Decoded } from '@/lib/citadel-apps/host/cbor';
import { PEOPLE_MARK, PEOPLE_VERSION, isPeopleMessage } from './mark';
import { BEAT_ALONE_MS, BEAT_MIN_MS } from './pace';

/** One window, as everyone who can open the place knows it: by the install it runs. */
export interface Seat { readonly install: string; /** Since they opened it. */ readonly forMs: number }
export interface PeopleMessage {
  /** Which of the person's pages this is: random, new with every page, and no use for anything else. */
  readonly source: string;
  /** Who else is here? */
  readonly asks: boolean;
  /** Said again within this long, unless they went. */
  readonly beatMs: number;
  /** None: they left. */
  readonly seats: readonly Seat[];
}

export const MAX_SEATS: number = 32;
const MAX_ID: number = 64;
const MAX_AGE_S: number = 30 * 24 * 3_600;
/** All a message can be: MAX_SEATS ids at their longest, and less than the server relays. */
export const MAX_MESSAGE_BYTES: number = 3_072;

const seconds = (ms: number): number => Math.min(MAX_AGE_S, Math.max(0, Math.round(ms / 1_000)));

export function writeMessage(message: PeopleMessage): Uint8Array {
  const seats: [string, number][] = message.seats.slice(0, MAX_SEATS).map((s: Seat): [string, number] => [s.install, seconds(s.forMs)]);
  const body: Uint8Array = encodeCbor({ s: message.source, a: message.asks, b: seconds(message.beatMs), w: seats });
  const out: Uint8Array = new Uint8Array(PEOPLE_MARK.length + body.byteLength);
  out.set(PEOPLE_MARK);
  out.set(body, PEOPLE_MARK.length);
  return out;
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID;
const isCount = (value: unknown, most: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= most;

function readSeats(value: unknown): readonly Seat[] | null {
  if (!Array.isArray(value) || value.length > MAX_SEATS) return null;
  const seats: Seat[] = [];
  for (const one of value as unknown[]) {
    if (!Array.isArray(one) || one.length !== 2 || !isId(one[0]) || !isCount(one[1], MAX_AGE_S)) return null;
    seats.push({ install: one[0], forMs: one[1] * 1_000 });
  }
  return new Set(seats.map((s: Seat): string => s.install)).size === seats.length ? seats : null;
}

/** Null for bytes that are no message of this version. */
export function readMessage(payload: Uint8Array): PeopleMessage | null {
  if (payload.byteLength > MAX_MESSAGE_BYTES || !isPeopleMessage(payload) || payload[PEOPLE_MARK.length - 1] !== PEOPLE_VERSION) return null;
  const read: Decoded = decodeCbor(payload.slice(PEOPLE_MARK.length));
  if (!read.ok || !isCborMap(read.value)) return null;
  const { s: source, a: asks, b: beat, w } = read.value;
  const seats: readonly Seat[] | null = readSeats(w);
  if (!isId(source) || typeof asks !== 'boolean' || !isCount(beat, BEAT_ALONE_MS / 1_000) || beat * 1_000 < BEAT_MIN_MS || seats === null) return null;
  return { source, asks, beatMs: beat * 1_000, seats };
}
