// @vitest-environment node
/** The WebTransport probe: ready is an answer; failure, a throw or the bound is not; the gate is read first. */
import { describe, expect, it } from 'vitest';
import { probeWebTransportAgent, type ProbeSession, type WtProbeDeps } from '../wt-probe';
import { createLoopbackDialLedger, type LoopbackAccess } from '@/lib/loopback-permission';

const H: string = 'a'.repeat(64);

function permissions(state: LoopbackAccess | 'absent'): Permissions | undefined {
  if (state === 'absent') return undefined;
  return { query: async (): Promise<PermissionStatus> => ({ state } as PermissionStatus) } as unknown as Permissions;
}

function deps(session: () => ProbeSession, over: Partial<WtProbeDeps> = {}): WtProbeDeps & { closed: () => number; opened: () => number } {
  let closed: number = 0;
  let opened: number = 0;
  return {
    permissions: undefined, url: 'https://127.0.0.1:1/citadel-agent/v1', hashes: [H], timeoutMs: 50, dials: createLoopbackDialLedger(), whilePrompting: 'dial',
    open: (): ProbeSession => { opened += 1; const s: ProbeSession = session(); return { ready: s.ready, close: (): void => { closed += 1; } }; },
    ...over,
    closed: (): number => closed,
    opened: (): number => opened,
  };
}

const ready = (): ProbeSession => ({ ready: Promise.resolve(), close: (): void => undefined });
const fails = (): ProbeSession => ({ ready: Promise.reject(new Error('handshake failed')), close: (): void => undefined });
const hangs = (): ProbeSession => ({ ready: new Promise(() => undefined), close: (): void => undefined });

describe('the WebTransport probe', () => {
  it('answers when the session becomes ready, and closes it', async () => {
    const d: ReturnType<typeof deps> = deps(ready);
    expect(await probeWebTransportAgent(d)).toBe('answers');
    expect(d.closed()).toBe(1);
  });

  it('is silent on a failed handshake, a throwing constructor, or the bound', async () => {
    expect(await probeWebTransportAgent(deps(fails))).toBe('silent');
    expect(await probeWebTransportAgent(deps((): ProbeSession => { throw new Error('CSP'); }))).toBe('silent');
    const late: ReturnType<typeof deps> = deps(hangs);
    expect(await probeWebTransportAgent(late)).toBe('silent');
    expect(late.closed()).toBe(1);
  });

  it('names the browser when its permission reads denied', async () => {
    expect(await probeWebTransportAgent(deps(fails, { permissions: permissions('denied') }))).toBe('blocked-by-browser');
  });

  it('dials nothing while the permission reads prompt and the person has not been told', async () => {
    const d: ReturnType<typeof deps> = deps(ready, { permissions: permissions('prompt'), whilePrompting: 'wait-to-be-asked' });
    expect(await probeWebTransportAgent(d)).toBe('permission-not-asked');
    expect(d.opened()).toBe(0);
  });

  it('dials nothing with no hash to pin', async () => {
    const d: ReturnType<typeof deps> = deps(ready, { hashes: [] });
    expect(await probeWebTransportAgent(d)).toBe('silent');
    expect(d.opened()).toBe(0);
  });

  it('refuses a bound that is not a positive finite number', async () => {
    await expect(probeWebTransportAgent(deps(ready, { timeoutMs: 0 }))).rejects.toThrow(/timeoutMs/);
  });
});
