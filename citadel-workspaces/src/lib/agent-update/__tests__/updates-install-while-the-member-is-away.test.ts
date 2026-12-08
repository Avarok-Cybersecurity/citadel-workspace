/**
 * "Automatically install updates while you are away" (use-idle-install.ts): every open window
 * reports its last input and what it is busy with (window-activity.ts); the agent is asked to
 * install once no window is busy and none was used for the quiet time (idle-install.ts).
 *
 * TEST FAKE: the window's ports (clock, input, channel, timer) are in-memory: they are its only I/O.
 */
import { describe, expect, it } from 'vitest';
import { heldBack, idleVerdict, installNow, type IdleVerdict, type UpdaterNow, type WindowReport } from '../idle-install';
import { startWindowActivity, type ActivityPorts, type Said, type WindowActivity } from '../window-activity';

const QUIET: number = 15 * 60_000;
const STALE: number = 90_000;
const at = (lastInputMs: number, reportedMs: number, busy: WindowReport['busy'] = []): WindowReport => ({ lastInputMs, busy, reportedMs });
const NOW: number = 10_000_000;

describe('whether the member is away', () => {
  it('is away once no window was used for the quiet time', () => {
    expect(idleVerdict([at(NOW - QUIET, NOW)], NOW, QUIET, STALE)).toEqual({ idle: true });
    expect(idleVerdict([at(NOW - QUIET + 1, NOW)], NOW, QUIET, STALE)).toEqual({ idle: false, why: 'the app was used recently' });
  });

  it('is not away while any window is in a call, a transfer, a draft or an unsaved edit', () => {
    for (const [busy, why] of [['call', /call/], ['transfer', /uploaded or downloaded/], ['draft', /not sent/], ['unsaved', /not saved/]] as const) {
      const v: IdleVerdict = idleVerdict([at(0, NOW), at(0, NOW, [busy])], NOW, QUIET, STALE);
      expect(v.idle).toBe(false);
      if (!v.idle) expect(v.why).toMatch(why);
    }
  });

  it('leaves out a window that stopped reporting, and is never away with none', () => {
    expect(idleVerdict([at(0, NOW), at(NOW, NOW - STALE - 1, ['call'])], NOW, QUIET, STALE)).toEqual({ idle: true });
    expect(idleVerdict([], NOW, QUIET, STALE)).toEqual({ idle: false, why: 'no window has reported in' });
  });
});

describe('asking the agent to install', () => {
  const ready: UpdaterNow = { autoInstall: true, ready: '1.4.0', lastError: null, asked: new Set() };
  it('asks for the ready version once the member is away', () => {
    expect(installNow(ready, { idle: true })).toBe('1.4.0');
    expect(installNow(ready, { idle: false, why: 'x' })).toBeNull();
  });
  it('never with the setting off, nothing ready, a failed install, or the version asked already', () => {
    expect(installNow({ ...ready, autoInstall: false }, { idle: true })).toBeNull();
    expect(installNow({ ...ready, ready: null }, { idle: true })).toBeNull();
    expect(installNow({ ...ready, lastError: 'checksum' }, { idle: true })).toBeNull();
    expect(installNow({ ...ready, asked: new Set(['1.4.0']) }, { idle: true })).toBeNull();
  });
});

describe('saying why an install waits', () => {
  const ready: UpdaterNow = { autoInstall: true, ready: '1.4.0', lastError: null, asked: new Set() };
  it('names the version and what holds it back while the member is not away', () => {
    expect(heldBack(ready, { idle: false, why: 'a call or screen share is in progress' }))
      .toBe('Version 1.4.0 will install once you are away: a call or screen share is in progress.');
  });
  it('says nothing once it may install, or with the setting off, nothing ready, a failure or an install asked for', () => {
    const busy: IdleVerdict = { idle: false, why: 'x' };
    expect(heldBack(ready, { idle: true })).toBeNull();
    expect(heldBack({ ...ready, autoInstall: false }, busy)).toBeNull();
    expect(heldBack({ ...ready, ready: null }, busy)).toBeNull();
    expect(heldBack({ ...ready, lastError: 'checksum' }, busy)).toBeNull();
    expect(heldBack({ ...ready, asked: new Set(['1.4.0']) }, busy)).toBeNull();
  });
});

function fakeWindow(start: number): { ports: ActivityPorts; input: () => void; tick: () => void; hear: (s: Said) => void; clock: { now: number }; posted: Said[]; busy: { now: WindowReport['busy'] } } {
  const clock: { now: number } = { now: start };
  const busy: { now: WindowReport['busy'] } = { now: [] };
  const posted: Said[] = [];
  let onInput: () => void = () => undefined;
  let heard: (s: Said) => void = () => undefined;
  let timer: () => void = () => undefined;
  const ports: ActivityPorts = {
    now: () => clock.now,
    onInput: (run) => { onInput = run; return (): void => { onInput = (): undefined => undefined; }; },
    busyNow: () => [...busy.now],
    post: (s) => { posted.push(s); },
    listen: (h) => { heard = h; return (): void => { heard = (): undefined => undefined; }; },
    every: (_ms, run) => { timer = run; return (): void => { timer = (): undefined => undefined; }; },
  };
  return { ports, input: () => onInput(), tick: () => timer(), hear: (s) => heard(s), clock, posted, busy };
}

describe('a window reports in', () => {
  it('says its own input and business, and hears every other window but itself', () => {
    const w: ReturnType<typeof fakeWindow> = fakeWindow(1_000);
    const activity: WindowActivity = startWindowActivity(w.ports, 'me', 30_000);
    expect(w.posted).toEqual([{ from: 'me', lastInputMs: 1_000, busy: [], reportedMs: 1_000 }]);
    w.clock.now = 5_000; w.input(); w.busy.now = ['draft']; w.tick();
    expect(w.posted.at(-1)).toEqual({ from: 'me', lastInputMs: 5_000, busy: ['draft'], reportedMs: 5_000 });
    w.hear({ from: 'other', lastInputMs: 4_000, busy: ['call'], reportedMs: 4_500 });
    w.hear({ from: 'me', lastInputMs: 0, busy: [], reportedMs: 0 });
    expect(activity.reports()).toEqual([{ from: 'me', lastInputMs: 5_000, busy: ['draft'], reportedMs: 5_000 }, { from: 'other', lastInputMs: 4_000, busy: ['call'], reportedMs: 4_500 }]);
    activity.stop();
    w.clock.now = 9_000; w.input(); w.tick();
    expect(w.posted).toHaveLength(2);
  });
});
