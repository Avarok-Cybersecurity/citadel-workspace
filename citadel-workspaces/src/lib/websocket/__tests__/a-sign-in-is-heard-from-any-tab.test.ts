/** What makes the browser's copy of the accounts current at once: an account signed in to, by any tab. */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import { LEADER_WIRE_EVENT } from '../leader-inbound-handler';
import { watchSignIns } from '../page-mirror-steps';

describe('a sign-in answered on the leader\'s wire', () => {
  it.each([['ConnectSuccess', 1], ['RegisterSuccess', 1], ['SessionAttached', 1], ['ConnectFailure', 0], ['MessageNotification', 0]])('%s is heard %d time(s), until the page stops listening', (kind: string, heard: number) => {
    const signedIn: Mock<() => void> = vi.fn<() => void>();
    const stop: () => void = watchSignIns(signedIn);
    eventEmitter.emit(LEADER_WIRE_EVENT, { [kind]: { cid: 1n } });
    expect(signedIn).toHaveBeenCalledTimes(heard);
    stop();
    eventEmitter.emit(LEADER_WIRE_EVENT, { [kind]: { cid: 1n } });
    expect(signedIn).toHaveBeenCalledTimes(heard);
  });
});
