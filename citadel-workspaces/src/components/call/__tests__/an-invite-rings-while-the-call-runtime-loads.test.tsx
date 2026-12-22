/**
 * An incoming call rings even when its invite arrives before the call runtime has loaded, and the
 * runtime is fetched ahead of any call once a session is signed in.
 *
 * The manager's module loads on demand, off the landing path. An invite that arrives while it is
 * still on its way must wait for it and ring, not be dropped; and it should seldom have to wait,
 * because the modules are fetched when the browser is idle.
 *
 * Real: the provider, its inbound handler, the runtime, the CallManager and its reducer. Stood in
 * for: the module load (held open by the test, which is the condition under test), the transport
 * (the socket) and the codec probe (WebCodecs, which jsdom lacks).
 */
import { describe, it, expect, vi, beforeEach, type Mock } from 'vitest';
import { render, renderHook, screen, act, cleanup, waitFor } from '@testing-library/react';

const gate: { open: () => void; loads: number } = vi.hoisted(() => ({ open: (): void => undefined, loads: 0 }));
vi.mock('@/lib/call/codec-support', () => ({
  probeMediaCapabilities: (): Promise<{ supported: boolean }> => Promise.resolve({ supported: true }),
  localCapabilities: (): Promise<{ audio: string[]; video: string[] }> => Promise.resolve({ audio: ['opus'], video: [] }),
}));
vi.mock('@/lib/call/websocket-call-transport', () => ({
  WebSocketCallTransport: class {
    openSession(): Promise<void> { return Promise.resolve(); }
    closeSession(): Promise<void> { return Promise.resolve(); }
    sendSignal(): Promise<void> { return Promise.resolve(); }
    sendFrame(): void {}
  },
}));
vi.mock('@/lib/roster-peer-name', () => ({ rosterPeerName: (): string => 'bob' }));
vi.mock('../call-runtime-modules', async (original) => {
  const actual: typeof import('../call-runtime-modules') = await original();
  return {
    ...actual,
    // The real modules, handed over only when the test opens the gate: a download still under way.
    loadCallRuntime: (): Promise<unknown> => {
      gate.loads += 1;
      return new Promise<void>((resolve: () => void): void => { const earlier: () => void = gate.open; gate.open = (): void => { earlier(); resolve(); }; })
        .then((): Promise<unknown> => actual.loadCallRuntime());
    },
    // Idle never comes in this file's first half: the invite must not depend on the warm-up.
    whenIdle: (): (() => void) => (): void => undefined,
  };
});

import { CallProvider } from '../CallProvider';
import { useCall } from '@/lib/call/call-context';
import { eventEmitter } from '@/lib/event-emitter';
import { MEDIA_WIRE_VERSION } from '@/lib/call/call-constants';
import { useWarmCallRuntime, type WhenIdle } from '../call-runtime-modules';
import type { CallSignalPayload } from '@/types/p2p-commands';

function CallProbe(): JSX.Element {
  const { call } = useCall();
  return <span data-testid="call">{call === null ? 'no call' : `${call.status} from ${[...call.participants.values()][0]?.username ?? '?'}`}</span>;
}

const invite = (callId: string): CallSignalPayload => ({
  kind: 'CallInvite', call_id: callId, media: { audio: true, video: false, screen: false },
  codecs: { audio: ['opus'], video: [] }, media_wire_version: MEDIA_WIRE_VERSION,
} as CallSignalPayload);

beforeEach(() => {
  cleanup();
  gate.open = (): void => undefined;
  gate.loads = 0;
});

describe('an invite that arrives while the call runtime is still loading', () => {
  it('waits for it and rings', async () => {
    render(<CallProvider selfCid={11n} senderConfig={{} as never}><CallProbe /></CallProvider>);
    await act(async () => {});
    expect(gate.loads, 'nothing has asked for the runtime yet').toBe(0);

    act(() => { eventEmitter.emit('call:signal', { peerCid: 7n, payload: invite('c1') }); });
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 30)); });
    expect(gate.loads).toBe(1);
    expect(screen.getByTestId('call')).toHaveTextContent('no call');

    await act(async () => { gate.open(); });
    await waitFor(() => expect(screen.getByTestId('call')).toHaveTextContent('ringing-in from bob'));
  });

  it('is rung once when the caller\'s invite is repeated during the load', async () => {
    render(<CallProvider selfCid={11n} senderConfig={{} as never}><CallProbe /></CallProvider>);
    await act(async () => {});
    act(() => {
      eventEmitter.emit('call:signal', { peerCid: 7n, payload: invite('c1') });
      eventEmitter.emit('call:signal', { peerCid: 7n, payload: invite('c1') });
    });
    await act(async () => { await new Promise<void>((r) => setTimeout(r, 30)); });
    expect(gate.loads, 'one load, shared by both').toBe(1);
    await act(async () => { gate.open(); });
    await waitFor(() => expect(screen.getByTestId('call')).toHaveTextContent('ringing-in from bob'));
  });
});

describe('the call runtime, ahead of a call', () => {
  const idleQueue = (): { idle: WhenIdle; run: () => void; cancelled: Mock } => {
    const tasks: Array<() => void> = [];
    const cancelled: Mock = vi.fn();
    return { idle: (task: () => void): (() => void) => { tasks.push(task); return cancelled; }, run: (): void => tasks.splice(0).forEach((task) => task()), cancelled };
  };

  it('is fetched when the browser is idle, once a session is signed in', () => {
    const { idle, run } = idleQueue();
    const load: Mock = vi.fn().mockResolvedValue(undefined);
    const { rerender } = renderHook(({ cid }: { cid: bigint | null }) => useWarmCallRuntime(cid, idle, load), { initialProps: { cid: null as bigint | null } });
    run();
    expect(load, 'signed out: nothing to be called on').not.toHaveBeenCalled();

    rerender({ cid: 11n });
    expect(load, 'not before the browser is idle').not.toHaveBeenCalled();
    run();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('is not fetched again for the same session, and a fetch that fails breaks nothing', async () => {
    const { idle, run, cancelled } = idleQueue();
    const load: Mock = vi.fn().mockRejectedValue(new Error('offline'));
    const { rerender, unmount } = renderHook(({ cid }: { cid: bigint | null }) => useWarmCallRuntime(cid, idle, load), { initialProps: { cid: 11n as bigint | null } });
    rerender({ cid: 11n });
    run();
    await Promise.resolve();
    expect(load).toHaveBeenCalledTimes(1);
    unmount();
    expect(cancelled).toHaveBeenCalled();
  });
});
