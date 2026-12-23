/**
 * Two ends on different media wire versions cannot call each other, and both people are told
 * who has to update Citadel. A version mismatch used to read as "bob's browser cannot take
 * calls" to the caller, and as nothing at all to the person called.
 */
import { describe, it, expect, vi } from 'vitest';
import { CallManager } from '../call-manager';
import { MEDIA_WIRE_VERSION } from '../call-constants';
import { callOutcomeMessage, callOutcomePeerName } from '../call-outcome-message';
import type { CallTransport } from '../call-transport';
import type { CallState } from '../call-state';
import { DIRECT_CALL } from '../call-state';
import type { IncompatibleInvite } from '../media-wire-mismatch';
import { incompatibleInviteMessage } from '../media-wire-mismatch';
import type { CallSignalPayload } from '@/types/p2p-commands';
import type { CallMediaKinds } from '@/types/call-signals';
import { NO_BUSY_NOTICE, NO_CALL_HEALTH } from './no-call-health';

const BOB: bigint = 2n;
const AUDIO: CallMediaKinds = { audio: true, video: false, screen: false };

function end(): { manager: CallManager; sent: CallSignalPayload[]; notices: IncompatibleInvite[] } {
  const sent: CallSignalPayload[] = [];
  const notices: IncompatibleInvite[] = [];
  const transport: CallTransport = {
    openSession: vi.fn().mockResolvedValue(undefined),
    closeSession: vi.fn().mockResolvedValue(undefined),
    sendFrame: vi.fn(),
    sendSignal: vi.fn(async (_cid: bigint, signal: CallSignalPayload): Promise<void> => { sent.push(signal); }),
  } as unknown as CallTransport;
  const manager: CallManager = new CallManager({
    health: NO_CALL_HEALTH, onDeclinedWhileBusy: NO_BUSY_NOTICE,
    onIncompatibleInvite: (invite: IncompatibleInvite): void => { notices.push(invite); },
    transport,
    selfCid: 1n,
    capabilities: { audio: ['opus'], video: [] },
    now: () => 0,
    schedule: () => () => undefined,
    onStateChanged: () => undefined,
    resolvePeerName: (cid: bigint) => `peer-${cid}`,
    onKeyframeRequested: () => undefined,
  });
  return { manager, sent, notices };
}

function told(state: CallState | null): string | null {
  if (!state) throw new Error('the call has no state');
  return callOutcomeMessage(state.reason, callOutcomePeerName(state));
}

function invite(version: number): CallSignalPayload {
  return { kind: 'CallInvite', call_id: 'c9', media: AUDIO, codecs: { audio: ['opus'], video: [] }, media_wire_version: version };
}

describe('a caller whose callee is on another media wire version', () => {
  it('is told the callee must update when the callee is older', async () => {
    const { manager } = end();
    await manager.start('c1', [{ cid: BOB, username: 'bob0924' }], AUDIO, DIRECT_CALL, null);
    const callId: string = manager.getState()?.callId ?? '';
    // An older page declines without a version: it predates the field.
    await manager.handleSignal(BOB, 'bob0924', { kind: 'CallDecline', call_id: callId, reason: 'unsupported' });

    expect(told(manager.getState())).toBe('bob0924 needs to update Citadel before you can call each other.');
  });

  it('is told to update when the callee is newer', async () => {
    const { manager } = end();
    await manager.start('c1', [{ cid: BOB, username: 'bob0924' }], AUDIO, DIRECT_CALL, null);
    const callId: string = manager.getState()?.callId ?? '';
    await manager.handleSignal(BOB, 'bob0924', {
      kind: 'CallDecline', call_id: callId, reason: 'unsupported', media_wire_version: MEDIA_WIRE_VERSION + 1,
    });

    expect(told(manager.getState())).toBe('Update Citadel to call bob0924: they are on a newer version.');
  });
});

describe('a callee invited on another media wire version', () => {
  it('declines with its own version and says who called and who must update', async () => {
    const { manager, sent, notices } = end();
    await manager.handleSignal(BOB, 'bob0924', invite(MEDIA_WIRE_VERSION - 1));

    expect(manager.getState()).toBeNull();
    expect(sent).toEqual([
      { kind: 'CallDecline', call_id: 'c9', reason: 'unsupported', media_wire_version: MEDIA_WIRE_VERSION },
    ]);
    expect(notices).toEqual([{ caller: { cid: BOB, username: 'bob0924' }, mismatch: 'peer-needs-update' }]);
    expect(incompatibleInviteMessage(notices[0])).toBe(
      'bob0924 tried to call you. bob0924 needs to update Citadel before you can call each other.',
    );
  });

  it('rings, with nothing to say, when the versions match', async () => {
    const { manager, sent, notices } = end();
    await manager.handleSignal(BOB, 'bob0924', invite(MEDIA_WIRE_VERSION));

    expect(manager.getState()?.status).toBe('ringing-in');
    expect(sent.filter((s: CallSignalPayload): boolean => s.kind === 'CallDecline')).toEqual([]);
    expect(notices).toEqual([]);
  });
});
