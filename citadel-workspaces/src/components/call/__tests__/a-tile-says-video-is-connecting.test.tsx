/**
 * A peer's stream exists from their first video frame, before a keyframe has decoded, so the
 * tile switched to a <video> with nothing to paint: a bare coloured tile ("it's just purple").
 * Until the element has a frame, the tile shows the person and says the video is connecting.
 */
import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { ParticipantTile } from '../ParticipantTile';
import type { CallParticipant } from '@/lib/call/call-state';

// The roster is a network-backed singleton the tile asks for names; these
// tests are about the picture, so it holds nobody.
vi.mock('@/lib/p2p-registration-service', () => ({
  p2pRegistrationService: { getPeers: (): unknown => ({ registeredPeers: [], allPeers: [] }) },
}));

const stream: MediaStream = {} as MediaStream;
const BOB: CallParticipant = { cid: 42n, username: 'bob', status: 'active', media: { audio: true, video: true, screen: false }, speaking: false };

describe("a remote tile before the peer's first frame", () => {
  it('says the video is connecting, with the person, instead of an empty tile', () => {
    render(<ParticipantTile participant={BOB} stream={stream} isSelf={false} />);
    expect(screen.getByTestId('participant-video-connecting')).toHaveTextContent('Connecting video…');
    expect(screen.getByRole('status')).toHaveTextContent('Connecting video…');
    // The element is mounted underneath, so it can receive the frame that ends the state.
    expect(screen.getByLabelText('bob video')).toBeInTheDocument();
  });

  it('shows the picture once the element has a frame', () => {
    render(<ParticipantTile participant={BOB} stream={stream} isSelf={false} />);
    fireEvent(screen.getByLabelText('bob video'), new Event('loadeddata'));
    expect(screen.queryByTestId('participant-video-connecting')).toBeNull();
  });

  it('says nothing of connecting while the camera is off', () => {
    render(<ParticipantTile participant={{ ...BOB, media: { audio: true, video: false, screen: false } }} stream={stream} isSelf={false} />);
    expect(screen.queryByTestId('participant-video-connecting')).toBeNull();
  });

  it('never labels your own preview', () => {
    render(<ParticipantTile participant={BOB} stream={stream} isSelf={true} />);
    expect(screen.queryByTestId('participant-video-connecting')).toBeNull();
  });
});
