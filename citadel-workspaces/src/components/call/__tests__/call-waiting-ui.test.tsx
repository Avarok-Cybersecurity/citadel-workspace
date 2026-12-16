/**
 * The waiting states: who is being called, how to stop calling them, and the
 * bridge between accepting and the first frame. These are the moments the
 * user decides whether the feature works.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallHeaderStrip } from '../CallHeaderStrip';
import { CallDock } from '../CallDock';
import { CallContext } from '@/lib/call/call-context';
import { callContext } from '@/test-utils/call-fixtures';
import { IncomingCallCard } from '../IncomingCallCard';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import type { CallMediaKinds } from '@/types/p2p-commands';

const AUDIO_ONLY: CallMediaKinds = { audio: true, video: false, screen: false };

function participant(overrides: Partial<CallParticipant> = {}): CallParticipant {
  return {
    cid: 2n,
    username: 'Bob Kade',
    status: 'invited',
    media: AUDIO_ONLY,
    speaking: false,
    ...overrides,
  };
}

function callState(overrides: Partial<CallState> = {}): CallState {
  return {
    callId: 'c1',
    status: 'ringing-out',
    home: { kind: 'direct' },
    outgoing: true,
    caller: null,
    selfMedia: AUDIO_ONLY,
    selfSpeaking: false,
    participants: new Map([[2n, participant()]]),
    reason: null,
    ...overrides,
  };
}

/** Ringing and connecting are the header's since collapsed mode (CallHeaderStrip). */
function renderStrip(call: CallState, leave: Mock = vi.fn()): ReturnType<typeof render> {
  return render(
    <CallContext.Provider value={callContext({ call, leave })}>
      <CallHeaderStrip call={call} title="Bob Kade" path={null} />
    </CallContext.Provider>,
  );
}

describe('the header while ringing out', () => {
  it('shows who is being called, by name and avatar initials', () => {
    renderStrip(callState());

    expect(screen.getByTestId('call-title')).toHaveTextContent('Bob Kade');
    expect(screen.getByText('BK')).toBeInTheDocument();
    expect(screen.getByTestId('call-ringing')).toHaveTextContent('Calling…');
  });

  it('offers a Cancel that hangs up', async () => {
    const leave: Mock = vi.fn();
    renderStrip(callState(), leave);

    await userEvent.click(screen.getByTestId('call-cancel'));

    expect(leave).toHaveBeenCalled();
  });

  it('announces politely rather than as an alert', async () => {
    renderStrip(callState());

    expect(await screen.findByText('Calling Bob Kade')).toHaveAttribute('aria-live', 'polite');
  });

  it('draws no media stage while nobody has answered an audio call', () => {
    render(
      <CallContext.Provider value={callContext({ call: callState() })}>
        <CallDock call={callState()} />
      </CallContext.Provider>,
    );
    expect(screen.queryByTestId('call-participants')).not.toBeInTheDocument();
  });
});

describe('the header while connecting', () => {
  it('shows a connecting indicator between accept and the first frame', () => {
    renderStrip(callState({ status: 'connecting', participants: new Map([[2n, participant({ status: 'connecting' })]]) }));

    expect(screen.getByTestId('call-connecting')).toHaveTextContent('Connecting…');
  });

  it('drops the indicator once the call is active', () => {
    renderStrip(callState({ status: 'active', participants: new Map([[2n, participant({ status: 'active' })]]) }));

    expect(screen.queryByTestId('call-connecting')).not.toBeInTheDocument();
  });
});

describe('IncomingCallCard ringing treatment', () => {
  it('animates only under motion-safe', () => {
    const { container } = render(
      <IncomingCallCard callerName="Alice Chen" media={AUDIO_ONLY} onAccept={vi.fn()} onDecline={vi.fn()} />,
    );

    expect(container.querySelectorAll('.motion-safe\\:animate-ring-pulse').length).toBeGreaterThan(0);
    expect(container.querySelector('[class*="animate-"]:not([class*="motion-safe"])')).toBeNull();
  });
});
