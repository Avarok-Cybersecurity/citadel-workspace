/** Who may see which apps are open on a desktop: a place's own to begin with, never a private one, and as the person left it. */
import { describe, expect, it } from 'vitest';
import { desksReducer, type Desks, type DesksAction } from '../desks';
import { EMPTY_STRIP, sharedPlace, type Strip, type StripDesk } from '../strip';
import { readStrip } from '../strip-codec';

const run = (from: Desks, ...actions: DesksAction[]): Desks => actions.reduce((s: Desks, a: DesksAction): Desks => desksReducer(s, a, { w: 1200, h: 700 }), from);
const START: Desks = run({ strip: EMPTY_STRIP, on: new Map(), keys: new Map() }, { kind: 'opened-from', page: { id: 'ops', name: 'Operations' } });
const shares = (d: Desks): Record<string, StripDesk['share']> => Object.fromEntries(d.strip.desks.map((s: StripDesk) => [s.id, s.share]));
const kept = (strip: Strip): unknown => structuredClone(strip);

describe('sharing a desktop', () => {
  it('starts on for a place and off for a private one, which cannot be shared', () => {
    const two: Desks = run(START, { kind: 'new', side: 'right', temporary: false });
    expect(shares(two)).toEqual({ ops: 'read', 'private:1': 'off' });
    expect(run(two, { kind: 'share', desk: 'private:1', as: 'read' })).toBe(two);
    expect(sharedPlace({ ...two.strip.desks[1], share: 'read' })).toBeNull();
  });
  it('is off when turned off, and still is when that desktop is closed and started again', () => {
    const off: Desks = run(START, { kind: 'share', desk: 'ops', as: 'off' });
    expect(sharedPlace(off.strip.desks[0])).toBeNull();
    const again: Desks = run(off, { kind: 'enter', place: { id: 'room', name: 'Room' } }, { kind: 'close', desk: 'ops' }, { kind: 'enter', place: { id: 'ops', name: 'Operations' } });
    expect(shares(again)).toEqual({ room: 'read', ops: 'off' });
    expect(shares(run(again, { kind: 'share', desk: 'ops', as: 'read' }, { kind: 'close', desk: 'ops' }, { kind: 'enter', place: { id: 'ops', name: 'Operations' } }))).toEqual({ room: 'read', ops: 'read' });
  });
  it('is kept, and a desktop kept before there was a choice stays unseen', () => {
    const { strip } = run(START, { kind: 'share', desk: 'ops', as: 'off' });
    expect(readStrip(kept(strip))).toEqual(strip);
    const old: Record<string, unknown> = { desks: [{ id: 'ops', name: 'Operations', place: 'ops', base: 'ops', temporary: false }], current: 'ops', page: 'ops', next: 1 };
    expect(readStrip(old).desks[0].share).toBe('off');
  });
  it('a kept record that shares a private desktop, or in a way there is not, is not read', () => {
    const { strip } = START;
    const as = (over: object): unknown => ({ ...strip, desks: [{ ...strip.desks[0], ...over }] });
    expect(() => readStrip(as({ share: 'everyone' }))).toThrow();
    expect(() => readStrip(as({ place: null, share: 'read' }))).toThrow();
  });
});
