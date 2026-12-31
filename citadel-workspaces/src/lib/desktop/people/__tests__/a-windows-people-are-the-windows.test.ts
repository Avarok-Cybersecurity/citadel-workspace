/** The list of people belongs to the window: what is in it, and which desktop is before the person, change nothing about it. */
import { beforeEach, expect, it } from 'vitest';
import type { PeopleNow, PeopleStore, WindowPerson } from '../window-people';
import { PeopleBook } from '../book';
import type { PeopleMessage } from '../message';
import { Clock, Relay, type Page } from './relay';

let clock: Clock; let relay: Relay;
beforeEach((): void => { clock = new Clock(); relay = new Relay(clock); relay.allow('room', 1n, 2n); });
const now = (over: Partial<PeopleNow> = {}, here: boolean = true): PeopleNow => ({ windows: ['w'], shared: [{ key: 'w', place: 'room', install: 'i', here }], present: true, ...over });

it('is the same store with the same people when the window is put away or another desktop gone to', () => {
  const a: Page = relay.page(1n); const b: Page = relay.page(2n);
  const store: PeopleStore = a.people.of('w');
  a.people.update(now()); b.people.update(now());
  clock.forward(3_000);
  const list: readonly WindowPerson[] = store.get();
  expect(list).toHaveLength(1);
  a.people.update(now({}, false));
  clock.forward(60_000);
  expect(a.people.of('w')).toBe(store);
  expect(store.get()).toBe(list);
  expect(b.people.of('w').get()).toEqual([]);
});

it('is told of a change once, and of nothing when nothing changed', () => {
  const a: Page = relay.page(1n); const b: Page = relay.page(2n);
  let told: number = 0;
  a.people.of('w').subscribe((): void => { told += 1; });
  a.people.update(now()); b.people.update(now());
  clock.forward(120_000);
  expect(told).toBe(1);
  b.people.stop();
  expect(told).toBe(2);
});

it('goes with the window, and empties when they sign out', () => {
  const a: Page = relay.page(1n); const b: Page = relay.page(2n);
  a.people.update(now()); b.people.update(now());
  const store: PeopleStore = a.people.of('w');
  a.people.join(null);
  expect(store.get()).toEqual([]);
  a.people.update({ windows: [], shared: [], present: true });
  expect(a.people.of('w')).not.toBe(store);
});

it('lists people before bots, each as they came', () => {
  relay.allow('room', 1n, 2n, 3n, 4n);
  relay.bots.add(2n);
  const [a, bot, first, second] = [1n, 2n, 3n, 4n].map((cid: bigint) => relay.page(cid));
  for (const p of [a, bot, first, second]) { p.people.update(now()); clock.forward(2_000); }
  expect(a.people.of('w').get().map((p): bigint => p.cid)).toEqual([3n, 4n, 2n]);
});

it('never has the person themself in it, even were their own words to come back', () => {
  const book: PeopleBook = new PeopleBook(1n);
  const message: PeopleMessage = { source: 'p', asks: false, beatMs: 8_000, seats: [{ install: 'i', forMs: 0 }] };
  book.heard(1n, message, 0); book.heard(2n, message, 0);
  expect(book.in('i').map((p): bigint => p.cid)).toEqual([2n]);
});
