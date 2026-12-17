/**
 * The screen-share label names the sharer once the roster knows them.
 *
 * Seen on the dev build: the callee's stage read "Peer 513ES1 is sharing". The
 * share's name is the participant's, frozen when the call signal arrived --
 * before a freshly loaded page had its registration roster -- so the handle
 * `peerDisplayName` gives an unknown peer stayed on the stage for the whole
 * share. The participant tile already re-asks the roster (use-roster-name);
 * the share label and the "one screen at a time" reason did not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { CallHeaderStrip } from '../CallHeaderStrip';
import { CallDock } from '../CallDock';
import { CallContext } from '@/lib/call/call-context';
import { callContext } from '@/test-utils/call-fixtures';
import { eventEmitter } from '@/lib/event-emitter';
import { peerDisplayName } from '@/lib/peer-display';
import type { CallState } from '@/lib/call/call-state';

const ALICE: bigint = 14768729968876999829n;

// The roster is a network-backed singleton; the rule under test is only
// "ask it again when it changes", so the test decides what it holds.
const roster: { registered: Array<{ cid: bigint; username: string; fullName: string }> } = { registered: [] };
vi.mock('@/lib/p2p-registration-service', () => ({
  p2pRegistrationService: {
    getPeers: (): unknown => ({ registeredPeers: roster.registered, allPeers: [] }),
  },
}));
// jsdom has no getDisplayMedia; without this the share control's reason would
// be "This browser cannot share a screen" and the sharer's name never shown.
vi.mock('@/lib/call/screen-capability', () => ({ canShareScreen: (): boolean => true }));

// jsdom implements no media playback; the share view calls play() on mount.
HTMLMediaElement.prototype.play = (): Promise<void> => Promise.resolve();

/** jsdom has no MediaStream; the stage only passes it to a <video>. */
const STREAM: MediaStream = { getVideoTracks: (): MediaStreamTrack[] => [], getTracks: (): MediaStreamTrack[] => [] } as unknown as MediaStream;

function sharingCall(username: string): CallState {
  return {
    callId: 'c1', status: 'active', selfSpeaking: false, home: { kind: 'direct' }, outgoing: false, caller: ALICE,
    selfMedia: { audio: true, video: false, screen: false },
    participants: new Map([[ALICE, { cid: ALICE, username, status: 'active', media: { audio: true, video: false, screen: true }, speaking: false }]]),
    reason: null,
  };
}

/** The share on the stage, and the share control in the header that holds the call's controls. */
function renderStage(username: string): void {
  const call: CallState = sharingCall(username);
  render(
    <CallContext.Provider value={callContext({ call, remoteScreenStreams: new Map([[ALICE, STREAM]]) })}>
      <CallHeaderStrip call={call} title="alice" path={null} />
      <CallDock call={call} />
    </CallContext.Provider>,
  );
}

describe("a peer's screen share", () => {
  beforeEach((): void => { roster.registered = []; });

  it('replaces a placeholder sharer name with the one the roster learns', () => {
    const placeholder: string = peerDisplayName({ cid: ALICE });
    renderStage(placeholder);
    expect(screen.getByText(`${placeholder} is sharing`)).toBeInTheDocument();

    roster.registered = [{ cid: ALICE, username: 'alice0924', fullName: '' }];
    act((): void => { eventEmitter.emit('p2p:peers-updated', {}); });

    expect(screen.getByText('alice0924 is sharing')).toBeInTheDocument();
    expect(screen.queryByText(`${placeholder} is sharing`)).toBeNull();
    expect(screen.getByTestId('call-toggle-screen')).toHaveAccessibleDescription('alice0924 is sharing. One screen at a time.');
  });

  it('keeps a real name it was given', () => {
    // Positive control: the roster does not outrank a name that is already one.
    roster.registered = [{ cid: ALICE, username: 'someone-else', fullName: '' }];
    renderStage('alice0924');
    act((): void => { eventEmitter.emit('p2p:peers-updated', {}); });
    expect(screen.getByText('alice0924 is sharing')).toBeInTheDocument();
  });
});
