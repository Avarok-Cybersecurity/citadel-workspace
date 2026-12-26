/**
 * Every transport a call can be given passes an open's intent on.
 *
 * The call manager does not hold the socket transport: the call runtime wraps it in one that
 * counts frames for the health readout (`CallHealth.counting`). That wrapper passed an open on
 * with the peer alone. With the intent optional in the interface nothing objected, and in the
 * browser every media open threw reading `takeOver` of undefined: the call could not start. No
 * unit test saw it, because each test hands the manager a transport directly.
 *
 * The intent is now required in the interface, which makes the compiler hold every wrapper to
 * it; this holds the one wrapper there is by what it does. Control: forwarding `peer` alone in
 * `counting` fails the first case (and no longer compiles).
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CallHealth } from '../../call-health';
import type { CallTransport, OpenIntent } from '../../call-transport';

/** Read as a property so no particular constructor shape is assumed of the health's inputs. */
function countingOver(inner: CallTransport): CallTransport {
  const health: CallHealth = Object.create(CallHealth.prototype) as CallHealth;
  Object.defineProperty(health, 'stats', { value: { frameSent: (): void => undefined } });
  return health.counting(inner);
}

describe('the transport that counts frames for the health readout', () => {
  it('opens a session with the intent it was given', async () => {
    const openSession: Mock = vi.fn().mockResolvedValue(undefined);
    const inner: CallTransport = { openSession, closeSession: vi.fn(), sendFrame: vi.fn(), sendSignal: vi.fn() };
    const intent: OpenIntent = { takeOver: true, callId: 'c1' };
    await countingOver(inner).openSession(7n, intent);
    expect(openSession).toHaveBeenCalledWith(7n, intent);
  });

  it('passes a re-open that takes nothing over as that', async () => {
    const openSession: Mock = vi.fn().mockResolvedValue(undefined);
    const inner: CallTransport = { openSession, closeSession: vi.fn(), sendFrame: vi.fn(), sendSignal: vi.fn() };
    await countingOver(inner).openSession(7n, { takeOver: false, callId: null });
    expect(openSession).toHaveBeenCalledWith(7n, { takeOver: false, callId: null });
  });
});
