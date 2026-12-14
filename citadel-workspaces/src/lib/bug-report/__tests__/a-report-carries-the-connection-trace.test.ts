/**
 * The connection trace (connection-trace.ts): what this window did to reach the agent, held for a
 * bug report so the next "can't reach the agent" arrives with evidence instead of needing DevTools.
 * Kinds and short tokens only: never a message, a name, an address or an id beyond the window's own
 * random one. It survives a reload of the window (the incident it exists for spans one).
 *
 * TEST FAKE: the clock and the store are in-memory; they are the trace's only I/O.
 */
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConnectionTrace, closeCode, errorName, failureClass, type ConnectionEvent, type TracePorts } from '../connection-trace';
import { fitted, reportBytes, withoutItem, withoutSection, MAX_REPORT_BYTES, type BugReport } from '../report-model';

/** The control plane's own shape check, run as it is (plain JS, so typed here at the boundary). */
type ReadReport = (value: unknown) => { readonly refusal?: string };
let readReport: ReadReport;
beforeAll(async () => {
  const shape: string = resolve(__dirname, '../../../../../deploy/tenant-worker/control/bug-report-shape.mjs');
  ({ readReport } = (await import(/* @vite-ignore */ shape)) as { readReport: ReadReport });
});

type MemoryStore = TracePorts & { saved: readonly ConnectionEvent[] | null; t: number };

function store(initial: unknown = null): MemoryStore {
  const s: MemoryStore = {
    saved: null, t: 1_000,
    now: (): number => s.t,
    load: (): unknown => initial,
    save: (events: readonly ConnectionEvent[]): void => { s.saved = events; },
  };
  return s;
}

describe('the connection trace', () => {
  it('holds each event with its time and this window\'s id, and saves it for a reload', () => {
    const ports: MemoryStore = store();
    const trace: ConnectionTrace = new ConnectionTrace(10, 'a1b2c3d4', ports);
    trace.record('transport', 'loopback-websocket');
    ports.t = 2_000;
    trace.record('socket-down', '1006');
    expect(trace.snapshot()).toEqual([
      { at: 1_000, window: 'a1b2c3d4', kind: 'transport', detail: 'loopback-websocket' },
      { at: 2_000, window: 'a1b2c3d4', kind: 'socket-down', detail: '1006' },
    ]);
    expect(ports.saved).toEqual(trace.snapshot());
  });

  it('starts from what this window saved before its reload, and drops anything malformed there', () => {
    const before: ConnectionEvent = { at: 5, window: 'a1b2c3d4', kind: 'page', detail: 'load:reload:controlled' };
    const trace: ConnectionTrace = new ConnectionTrace(10, 'a1b2c3d4', store([before, { at: 6, kind: 'page', detail: 'x' }, 'junk', { ...before, detail: 'has spaces in it' }]));
    expect(trace.snapshot()).toEqual([before]);
    expect(new ConnectionTrace(10, 'a1b2c3d4', store('not a list')).snapshot()).toEqual([]);
  });

  it('adds a polled observation only when it changes', () => {
    const trace: ConnectionTrace = new ConnectionTrace(10, 'a1b2c3d4', store());
    for (const seen of ['silent', 'silent', 'answers', 'answers', 'silent']) trace.recordChange('probe', seen);
    trace.record('socket-up', 'ok');
    trace.recordChange('probe', 'silent');
    expect(trace.snapshot().map((e: ConnectionEvent) => `${e.kind} ${e.detail}`)).toEqual(['probe silent', 'probe answers', 'probe silent', 'socket-up ok']);
  });

  it('keeps only the newest events', () => {
    const trace: ConnectionTrace = new ConnectionTrace(3, 'a1b2c3d4', store());
    for (const d of ['1', '2', '3', '4']) trace.record('socket-up', d);
    expect(trace.snapshot().map((e: ConnectionEvent) => e.detail)).toEqual(['2', '3', '4']);
  });

  it('never holds free text: a detail that is not a short token is replaced', () => {
    const trace: ConnectionTrace = new ConnectionTrace(5, 'a1b2c3d4', store());
    trace.record('socket-failed', 'Failed to connect to wss://bob.example/ as bob@example.org');
    expect(trace.snapshot()[0]?.detail).toBe('unrecognised');
  });

  it('refuses a limit or a window id it cannot hold', () => {
    expect(() => new ConnectionTrace(0, 'a1b2c3d4', store())).toThrow();
    expect(() => new ConnectionTrace(5, 'not-hex!', store())).toThrow();
  });
});

describe('what a failure or a close says, as tokens', () => {
  it('names the failure from a fixed list and never echoes its text', () => {
    expect(failureClass('Failed to initialize WASM client: WebSocket connection failed: 1006')).toBe('ws-failed');
    expect(failureClass('Failed to initialize WASM client: something else at /Users/bob')).toBe('wasm-init');
    expect(failureClass('This tab runs a superseded build and may not open a socket')).toBe('stale-tab');
    expect(failureClass('AgentLeaseHeldError: the lease is held')).toBe('lease-held');
    expect(failureClass('bob@example.org said no')).toBe('other');
  });

  it('names an error by its class, never its message', () => {
    class AgentLeaseHeldError extends Error { override name: string = 'AgentLeaseHeldError'; }
    expect(errorName(new AgentLeaseHeldError('held by bob@example.org'))).toBe('AgentLeaseHeldError');
    expect(errorName('a string thrown')).toBe('unknown');
  });

  it('keeps a WebSocket close code and nothing else of the reason', () => {
    expect(closeCode('closed with code 1006 by wss://x.example')).toBe('1006');
    expect(closeCode('Connection reset')).toBe('no-code');
  });
});

describe('the trace in a report', () => {
  const event = (i: number): ConnectionEvent => ({ at: i, window: 'a1b2c3d4', kind: 'socket-up', detail: String(i) });
  const base: BugReport = { format: 1, surface: 's', note: '', contact: null, context: [], console: [], crumbs: [], trail: [], connection: [event(1), event(2)] };

  it('is a section the person can remove an event of, or all of', () => {
    expect(withoutItem(base, 'connection', 0).connection).toEqual([event(2)]);
    expect(withoutSection(base, 'connection').connection).toEqual([]);
  });

  it('is trimmed last, oldest first, when the report is over the cap', () => {
    const big: BugReport = { ...base, connection: Array.from({ length: 3000 }, (_: unknown, i: number) => event(i)) };
    const fit: BugReport = fitted(big);
    expect(reportBytes(fit)).toBeLessThanOrEqual(MAX_REPORT_BYTES);
    expect(fit.connection.at(-1)?.detail).toBe('2999');
  });

  it('is accepted by the control plane, which refuses a malformed one and still takes a report without it', () => {
    expect(readReport(base).refusal).toBeUndefined();
    const { connection: _omitted, ...older } = base;
    expect(readReport(older).refusal).toBeUndefined();
    expect(readReport({ ...base, connection: [{ ...event(1), detail: 'free text here' }] }).refusal).toBe('connection');
    expect(readReport({ ...base, connection: [{ ...event(1), name: 'bob' }] }).refusal).toBe('connection');
    expect(readReport({ ...base, connection: [{ ...event(1), window: 'bob' }] }).refusal).toBe('connection');
  });
});
