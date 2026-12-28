/**
 * The tab's own wiring of the silence watch: which transport it watches, what counts as heard, and
 * that giving up is a lost socket. The timers are faked; the bus is the page's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InternalServiceRequest } from 'citadel-internal-service-wasm-client';
import { eventEmitter } from '@/lib/event-emitter';
import { INSTALLED_AGENT_SILENCE } from '@/lib/mobile-onboarding/installed-agent-silence';
import type { TransportReadiness } from '@/lib/mobile-onboarding/transport-readiness';
import { leaveASilentAgent } from '../leave-a-silent-agent';
import { LEADER_WIRE_EVENT } from '../leader-inbound-handler';

const LONG: number = INSTALLED_AGENT_SILENCE.tickMs * 12;

describe('a tab whose installed agent hangs', () => {
  let state: TransportReadiness;
  let changed: () => void;
  let lost: number;
  let reason: string | null;
  let off: () => void;
  let sent: InternalServiceRequest[];
  let leads: boolean;
  let dials: number;

  beforeEach(() => {
    vi.useFakeTimers();
    [state, lost, reason, sent, leads, dials] = [{ kind: 'selecting' }, 0, null, [], true, 0];
    off = eventEmitter.on('websocket-disconnected', (p: { reason: string }) => { lost += 1; reason = p.reason; });
    leaveASilentAgent({
      readiness: { get: () => state, subscribe: (l) => { changed = l; return (): void => undefined; } },
      client: () => ({ sendDirectToInternalService: async (r: InternalServiceRequest): Promise<void> => { sent.push(r); } }) as never,
      leads: () => leads,
      dial: async () => { dials += 1; return 'silent'; },
    });
  });
  afterEach(() => { state = { kind: 'selecting' }; changed(); off(); vi.useRealTimers(); });

  it('loses its socket once, after asking', async () => {
    state = { kind: 'ready', mode: 'loopback' };
    changed();
    await vi.advanceTimersByTimeAsync(LONG);
    expect(lost).toBe(1);
    // As every lost socket: what stops its polling reads it.
    expect(reason).toBe('agent-silent');
    expect(sent.map((r) => Object.keys(r)[0])).toEqual(['GetSessions']);
  });

  it('keeps it while anything arrives', async () => {
    state = { kind: 'ready', mode: 'loopback' };
    changed();
    for (let ms: number = 0; ms < LONG * 2; ms += 10_000) {
      await vi.advanceTimersByTimeAsync(10_000);
      eventEmitter.emit(LEADER_WIRE_EVENT, { GetSessionsResponse: {} });
    }
    expect(lost).toBe(0);
  });

  it('is not watched on the browser’s own agent', async () => {
    state = { kind: 'ready', mode: 'worker' };
    changed();
    await vi.advanceTimersByTimeAsync(LONG);
    expect([lost, sent.length]).toEqual([0, 0]);
  });

  it('is left to the leading tab, which alone hears the agent', async () => {
    leads = false;
    state = { kind: 'ready', mode: 'loopback' };
    changed();
    await vi.advanceTimersByTimeAsync(LONG);
    expect([lost, dials]).toEqual([0, 0]);

    leads = true;
    await vi.advanceTimersByTimeAsync(LONG);
    expect(lost).toBe(1);
  });
});
