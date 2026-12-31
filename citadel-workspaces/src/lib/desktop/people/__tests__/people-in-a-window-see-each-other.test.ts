/** Two clients and more against each other, over the server's relay as it is: who sees whom, and for how long. */
import { beforeEach, describe, expect, it } from 'vitest';
import type { SharedWindow } from '../seats';
import type { WindowPeople, WindowPerson } from '../window-people';
import { Clock, Relay, type Sent, type Page } from './relay';

const ROOM: string = 'room';
const NAMES: ReadonlyMap<bigint, string> = new Map([[1n, 'alice'], [2n, 'bob'], [3n, 'cleo']]);
let clock: Clock;
let relay: Relay;
beforeEach((): void => { clock = new Clock(); relay = new Relay(clock); relay.allow(ROOM, 1n, 2n, 3n); });

const on = (people: WindowPeople, ...installs: string[]): void => people.update({ windows: installs, shared: installs.map((install: string): SharedWindow => ({ key: install, place: ROOM, install, here: true })), present: true });
const seen = (people: WindowPeople, key: string): string[] => people.of(key).get().map((p: WindowPerson): string => p.name);

describe('people in one window', () => {
  it('see each other, by the names each has for the other, and nobody sees themselves', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban');
    expect(seen(a.people, 'kanban')).toEqual([]);
    on(b.people, 'kanban');
    expect(seen(a.people, 'kanban')).toEqual(['bob']);
    clock.forward(2_000);
    expect(seen(b.people, 'kanban')).toEqual(['alice']);
  });

  it('are in the window they have open and in no other', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban', 'calendar'); on(b.people, 'calendar');
    clock.forward(2_000);
    expect(seen(a.people, 'kanban')).toEqual([]);
    expect(seen(a.people, 'calendar')).toEqual(['bob']);
  });

  it('are gone within a second of closing it', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban'); on(b.people, 'kanban');
    on(b.people);
    clock.forward(1_000);
    expect(seen(a.people, 'kanban')).toEqual([]);
  });

  it('are gone at once when their page goes, and within twenty seconds when it goes without a word', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES); const c: Page = relay.page(3n, NAMES);
    [a, b, c].forEach((p): void => on(p.people, 'kanban'));
    clock.forward(3_000);
    expect(seen(a.people, 'kanban')).toEqual(['bob', 'cleo']);
    b.people.stop();
    expect(seen(a.people, 'kanban')).toEqual(['cleo']);
    relay.cut(c.session, false);
    clock.forward(20_000);
    expect(seen(a.people, 'kanban')).toEqual([]);
  });

  it('stay for as long as they are there', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban'); on(b.people, 'kanban');
    for (let s: number = 0; s < 600; s += 1) { clock.forward(1_000); expect(seen(a.people, 'kanban')).toEqual(['bob']); if (s > 1) expect(seen(b.people, 'kanban')).toEqual(['alice']); }
  });

  it('are one face on several pages, and gone with the last of them', () => {
    const a: Page = relay.page(1n, NAMES); const b1: Page = relay.page(2n, NAMES); const b2: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban'); on(b1.people, 'kanban'); on(b2.people, 'kanban');
    clock.forward(2_000);
    expect(seen(a.people, 'kanban')).toEqual(['bob']);
    expect(seen(b1.people, 'kanban')).toEqual(['alice']);
    b1.people.stop();
    expect(seen(a.people, 'kanban')).toEqual(['bob']);
    b2.people.stop();
    expect(seen(a.people, 'kanban')).toEqual([]);
  });

  it('keep their places when somebody comes, who stands at the end', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES); const c: Page = relay.page(3n, NAMES);
    on(a.people, 'kanban'); on(c.people, 'kanban');
    clock.forward(5_000);
    on(b.people, 'kanban');
    clock.forward(60_000);
    expect(seen(a.people, 'kanban')).toEqual(['cleo', 'bob']);
    expect(seen(b.people, 'kanban')).toEqual(['alice', 'cleo']);
  });

  it('find each other again after the link was down, and those who left meanwhile are gone in seconds', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES); const c: Page = relay.page(3n, NAMES);
    [a, b, c].forEach((p): void => on(p.people, 'kanban'));
    clock.forward(3_000);
    relay.cut(a.session, false);
    b.people.stop();
    clock.forward(2_000);
    relay.cut(a.session, true);
    clock.forward(7_000);
    expect(seen(a.people, 'kanban')).toEqual(['cleo']);
  });
});

describe('who may not see the place', () => {
  it('hears nothing of who is in it, and is told so once', () => {
    relay.allow(ROOM, 1n);
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban'); on(b.people, 'kanban');
    clock.forward(120_000);
    expect(seen(b.people, 'kanban')).toEqual([]);
    expect(seen(a.people, 'kanban')).toEqual([]);
    expect(relay.sent.every((s: Sent): boolean => s.from === 1n)).toBe(true);
  });

  it('who loses the right is gone for the others within twenty seconds, and knows of nobody', () => {
    const a: Page = relay.page(1n, NAMES); const b: Page = relay.page(2n, NAMES);
    on(a.people, 'kanban'); on(b.people, 'kanban');
    clock.forward(3_000);
    relay.allow(ROOM, 1n, 3n);
    clock.forward(20_000);
    expect(seen(a.people, 'kanban')).toEqual([]);
    expect(seen(b.people, 'kanban')).toEqual([]);
  });
});

describe('what it costs', () => {
  const perMinute = (n: number): { sent: number; most: number } => {
    const cids: bigint[] = Array.from({ length: n }, (_, i: number): bigint => BigInt(i + 1));
    relay.allow(ROOM, ...cids);
    cids.forEach((cid: bigint): void => { on(relay.page(cid).people, 'kanban'); clock.forward(300); });
    clock.forward(30_000);
    relay.sent.length = 0;
    clock.forward(60_000);
    return { sent: relay.sent.length, most: Math.max(...relay.sent.map((s: Sent): number => s.payload.byteLength)) };
  };
  it('ten people say 75 small things a minute between them', () => {
    const { sent, most } = perMinute(10);
    expect(sent).toBeGreaterThanOrEqual(60);
    expect(sent).toBeLessThanOrEqual(80);
    expect(most).toBeLessThan(100);
  });
  it('forty people say no more than twice that', () => { expect(perMinute(40).sent).toBeLessThanOrEqual(150); });
  it('somebody alone says one a minute', () => { expect(perMinute(1).sent).toBeLessThanOrEqual(1); });
  it('forty who come at once are each answered, and nobody passes the server’s limits', () => {
    const cids: bigint[] = Array.from({ length: 40 }, (_, i: number): bigint => BigInt(i + 1));
    relay.allow(ROOM, ...cids);
    const pages: WindowPeople[] = cids.map((cid: bigint): WindowPeople => relay.page(cid).people);
    pages.forEach((p: WindowPeople): void => on(p, 'kanban'));
    clock.forward(12_000);
    pages.forEach((p: WindowPeople): void => expect(p.of('kanban').get()).toHaveLength(39));
    expect(relay.sent.length).toBeLessThan(40 * 6);
  });
});
