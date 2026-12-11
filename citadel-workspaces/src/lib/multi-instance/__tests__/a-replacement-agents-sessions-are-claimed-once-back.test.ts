/**
 * An in-page agent that died is replaced within a tenth of a second, and the replacement signs its
 * kept sessions in after that. The one claim made as the connection opened was answered "not
 * found", taken as final, and the page stayed refused until it was reloaded.
 *
 * The real installer and the real reading of the agent's refusals; `claim` answers as the agent does.
 */
import { describe, it, expect } from 'vitest';
import { installFollowerSessionClaims } from '../follower-session-claims';
import { isGoneFromTheAgent, isOwnedByALiveConnection } from '@/lib/sessions/claim-session';

interface World { claims: bigint[]; waits: number[]; gone: bigint[]; failures: bigint[]; replaceAgent: () => Promise<void> }

function world(opts: { inPage: boolean; signedInAfter: number; duringWait?: (emit: (event: string) => void) => void }): World {
  const handlers: Map<string, (payload: unknown) => void> = new Map();
  const w: World = { claims: [], waits: [], gone: [], failures: [], replaceAgent: async (): Promise<void> => undefined };
  const emit = (event: string): void => handlers.get(event)?.(undefined);
  const claimer: { settle: () => Promise<void> } = installFollowerSessionClaims({
    on: (event: string, handler: (payload: unknown) => void): void => { handlers.set(event, handler); },
    isLeader: (): boolean => true,
    selfInstanceId: (): string => 'me',
    instances: () => [{ instanceId: 'me', cid: 1n }],
    claim: async (cid: bigint): Promise<unknown> => {
      w.claims.push(cid);
      if (w.claims.length <= opts.signedInAfter) throw new Error(`Session ${cid} not found`);
      return {};
    },
    isOwnedByALiveConnection,
    isGoneFromTheAgent,
    reportFailure: (cid: bigint): void => { w.failures.push(cid); },
    comesBack: (): boolean => opts.inPage,
    // Test policy: four attempts are enough to tell a retry from a give-up.
    comeBackRetry: { maxAttempts: 4, baseDelayMs: 250, maxDelayMs: 4000 },
    wait: async (ms: number): Promise<void> => { w.waits.push(ms); opts.duringWait?.(emit); },
    noteGone: (cid: bigint): void => { w.gone.push(cid); },
    requestReports: (): void => undefined,
    unregister: (): void => undefined,
    reportWindowMs: 5000,
    schedule: (): void => undefined,
  });
  w.replaceAgent = async (): Promise<void> => {
    emit('websocket-disconnected');
    emit('on-ws-connection-success');
    await claimer.settle();
  };
  return w;
}

describe('a session the replacement in-page agent is still signing in', () => {
  it('is claimed again until it is there', async () => {
    const w: World = world({ inPage: true, signedInAfter: 2 });
    await w.replaceAgent();
    expect(w.claims).toEqual([1n, 1n, 1n]);
    expect(w.waits).toEqual([250, 500]);
    expect([...w.gone, ...w.failures]).toEqual([]);
  });

  it('is given up after the last attempt, as gone', async () => {
    const w: World = world({ inPage: true, signedInAfter: Infinity });
    await w.replaceAgent();
    expect(w.claims).toHaveLength(4);
    expect(w.gone).toEqual([1n]);
  });

  it('is not claimed for a connection that has gone meanwhile', async () => {
    const w: World = world({ inPage: true, signedInAfter: Infinity, duringWait: (emit): void => emit('websocket-disconnected') });
    await w.replaceAgent();
    expect(w.claims).toEqual([1n]);
    expect(w.gone).toEqual([]);
  });

  it('is still final from an installed agent', async () => {
    const w: World = world({ inPage: false, signedInAfter: Infinity });
    await w.replaceAgent();
    expect(w.claims).toEqual([1n]);
    expect(w.gone).toEqual([1n]);
  });
});
