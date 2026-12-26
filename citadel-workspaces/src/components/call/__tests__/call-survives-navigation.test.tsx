/**
 * A call must not be silently abandoned when the user navigates away from it.
 *
 * The only `<audio>` element lived inside `ParticipantTile`, which mounts only
 * in the conversation the call belongs to. Opening another chat, the file
 * manager or the directory unmounted every tile — so the peer's audio stopped
 * instantly while the microphone kept transmitting, and nothing on screen said
 * the user was still in a call or offered a way out. Deaf, still audible, no
 * hang-up.
 *
 * Both halves are asserted here: the audio element is owned above the router,
 * and a control to leave appears exactly when the call's own surface is not.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, type Mock } from 'vitest';
import { render, screen, act, cleanup, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { CallAudioHost } from '../CallAudioHost';
import { OngoingCallBar } from '../OngoingCallBar';
import { registerCallStage } from '../call-stage-presence';
import { CallContext , type CallContextValue } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';

const PEER: bigint = 42n;

function callState(status: CallState['status'], peerStatus: string = 'active'): CallState {
  return {
    callId: 'c1',
    status,
    home: { kind: 'direct' },
    selfMedia: { audio: true, video: false, screen: false },
    selfSpeaking: false,
    participants: new Map([
      // 'active', not 'joined'. `ParticipantStatus` has no 'joined' and
      // nothing in the app produces one -- the `as unknown as CallState` below
      // let a status that cannot exist sit in this fixture, so the test was
      // asserting against a state the app can never be in.
      [PEER, { cid: PEER, username: 'bob', status: peerStatus, media: { audio: true, video: false, screen: false }, speaking: false }],
    ]),
  } as unknown as CallState;
}

function harness(overrides: Partial<CallContextValue>): { value: CallContextValue; leave: Mock; } {
  const leave: Mock = vi.fn((): Promise<void> => Promise.resolve());
  const value: CallContextValue = {
    call: callState('active'),
    localStream: null,
    remoteStreams: new Map(),
    remoteAudioStreams: new Map(),
    remoteScreenStreams: new Map(),
    screenStream: null,
    qualities: new Map(),
    captureFailure: null,
    capability: { supported: true },
    leave,
    ...overrides,
  } as unknown as CallContextValue;
  return { value, leave };
}

beforeEach(() => {
  // jsdom has no media pipeline; play() must not reject into the render path.
  Object.defineProperty(HTMLMediaElement.prototype, 'play', {
    configurable: true,
    value: () => Promise.resolve(),
  });
});

describe('CallAudioHost', () => {
  it('renders one audio element per remote stream, independent of any tile', () => {
    const stream: MediaStream = new (class {} as unknown as typeof MediaStream)();
    const { value } = harness({ remoteAudioStreams: new Map([[PEER, stream]]) });

    const { container } = render(
      <CallContext.Provider value={value}>
        <CallAudioHost />
      </CallContext.Provider>,
    );

    // Queried from the DOM rather than by role: the element is aria-hidden on
    // purpose — it is a speaker, not something to announce.
    expect(container.querySelectorAll('audio')).toHaveLength(1);
  });

  it('renders nothing when there is no remote audio', () => {
    const { value } = harness({});
    const { container } = render(
      <CallContext.Provider value={value}>
        <CallAudioHost />
      </CallContext.Provider>,
    );
    expect(container.querySelectorAll('audio')).toHaveLength(0);
  });
});

describe('OngoingCallBar', () => {
  function renderBar(value: CallContextValue): RenderResult {
    // The provider App mounts above the router: returning to the call asks
    // before discarding an open document edit.
    return render(
      <ConfirmDialogProvider>
        <MemoryRouter>
          <CallContext.Provider value={value}>
            <OngoingCallBar placement="shell" />
          </CallContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>,
    );
  }

  // The strip is loaded lazily, the first time a call runs away from its header. Loaded once here,
  // so every test below renders it synchronously, and "nothing is drawn" means the bar stood down,
  // not that its module had yet to arrive.
  beforeAll(async (): Promise<void> => {
    // Transformed first, outside any wait: under a loaded worker that alone can outlast findBy's second.
    await import('../OngoingCallStrip');
    renderBar(harness({}).value);
    await screen.findByTestId('ongoing-call-bar');
    cleanup();
  });

  it('offers a way to leave when the call surface is not on screen', async () => {
    const { value, leave } = harness({});
    renderBar(value);

    const button: HTMLElement = screen.getByRole('button', { name: /leave call/i });
    await userEvent.click(button);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('names who the call is with', () => {
    const { value } = harness({});
    renderBar(value);
    expect(screen.getByText(/in call with bob/i)).toBeInTheDocument();
  });

  it('says it is still calling while the other side is only being rung', () => {
    // `invited` means bob's phone is ringing and he may never pick up. The bar
    // filtered on "not left and not declined", which is the right test for
    // whether to keep the call alive and the wrong one for a claim about who
    // is on it -- so it announced "In call with bob" to the whole app,
    // including a screen reader, before bob had done anything.
    const { value } = harness({ call: callState('connecting', 'invited') });
    renderBar(value);

    expect(screen.getByText(/calling bob/i)).toBeInTheDocument();
    expect(screen.queryByText(/in call with bob/i)).toBeNull();
  });

  it('stands down while the call surface IS on screen', () => {
    const { value } = harness({});
    let release: () => void = () => undefined;
    act(() => {
      release = registerCallStage();
    });

    renderBar(value);
    expect(screen.queryByRole('button', { name: /leave call/i })).toBeNull();

    act(() => release());
  });

  it('shows nothing when there is no call', () => {
    const { value } = harness({ call: null });
    renderBar(value);
    expect(screen.queryByRole('button', { name: /leave call/i })).toBeNull();
  });

  it('shows nothing for an incoming call, which has its own card', () => {
    const { value } = harness({ call: callState('ringing-in') });
    renderBar(value);
    expect(screen.queryByRole('button', { name: /leave call/i })).toBeNull();
  });

  it('sits in the page as a row above it, never floating over the composer', () => {
    const { value } = harness({});
    renderBar(value);
    const bar: HTMLElement = screen.getByTestId('ongoing-call-bar');
    expect(bar).toHaveAttribute('data-notice');
    expect(bar.className).not.toMatch(/\b(fixed|absolute)\b/);
  });

  it('draws one strip: the app-level copy stands down while the shell hosts its own', () => {
    const { value } = harness({});
    render(
      <ConfirmDialogProvider>
        <MemoryRouter>
          <CallContext.Provider value={value}>
            <OngoingCallBar placement="page" />
            <OngoingCallBar placement="shell" />
          </CallContext.Provider>
        </MemoryRouter>
      </ConfirmDialogProvider>,
    );
    expect(screen.getAllByTestId('ongoing-call-bar')).toHaveLength(1);
  });
});
