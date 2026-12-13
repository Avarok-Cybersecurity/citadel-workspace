/**
 * When a sender's link cannot carry video, the sender stops it and says so
 * through its media state. Its tile, at both ends, shows the person and says
 * why the picture stopped, instead of a frozen last frame.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ParticipantTile } from '../ParticipantTile';
import type { CallParticipant } from '@/lib/call/call-state';

const BOB: bigint = 42n;

// The roster is a network-backed singleton the tile asks for names; these
// tests are about the picture, so it holds nobody.
vi.mock('@/lib/p2p-registration-service', () => ({
  p2pRegistrationService: { getPeers: (): unknown => ({ registeredPeers: [], allPeers: [] }) },
}));

const stream: MediaStream = {} as MediaStream;

function bob(pausedForLink: boolean): CallParticipant {
  return { cid: BOB, username: 'bob', status: 'active', media: { audio: true, video: true, screen: false, pausedForLink }, speaking: false };
}

describe('a tile whose video is paused for the link', () => {
  it('says so in place of the picture', () => {
    render(<ParticipantTile participant={bob(true)} stream={stream} isSelf={false} />);
    expect(screen.getByTestId('participant-video-paused')).toHaveTextContent('Video paused: weak connection');
    expect(screen.queryByLabelText('bob video')).toBeNull();
  });

  it('shows the picture again once it resumes', () => {
    render(<ParticipantTile participant={bob(false)} stream={stream} isSelf={false} />);
    expect(screen.queryByTestId('participant-video-paused')).toBeNull();
    expect(screen.getByLabelText('bob video')).toBeInTheDocument();
  });

  it('says nothing of the link when the camera is simply off', () => {
    const off: CallParticipant = { ...bob(true), media: { audio: true, video: false, screen: false, pausedForLink: true } };
    render(<ParticipantTile participant={off} stream={stream} isSelf={false} />);
    expect(screen.queryByTestId('participant-video-paused')).toBeNull();
  });
});
