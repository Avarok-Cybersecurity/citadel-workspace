/**
 * A control that will not work must say why.
 *
 * Two of the five in-call controls spend real time unavailable: the camera
 * until the call connects, and the screen share for as long as somebody else is
 * sharing. Both were plain `disabled` buttons carrying the title "Screen share
 * off" -- which describes the state the user can already see and not the reason
 * they cannot change it.
 *
 * `disabled` also takes the button out of the tab order and stops it firing
 * mouse events, so the `title` tooltip never appears and a keyboard user cannot
 * reach the control to be told anything at all. The remedy is `aria-disabled`
 * with the click suppressed: the control stays reachable and hoverable, and it
 * announces the reason.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { CallState } from '@/lib/call/call-state';
import userEvent from '@testing-library/user-event';
import { CallControls } from '../CallControls';
import { CallHeaderStrip } from '../CallHeaderStrip';
import { CallContext } from '@/lib/call/call-context';
import { aCall, callContext, callPerson } from '@/test-utils/call-fixtures';

const MEDIA: { audio: boolean; video: boolean; screen: boolean } = {
  audio: true,
  video: false,
  screen: false,
};

function renderControls(
  overrides: Partial<React.ComponentProps<typeof CallControls>> = {},
): { onToggleScreenShare: Mock; onToggleCamera: Mock } {
  const onToggleScreenShare: Mock = vi.fn();
  const onToggleCamera: Mock = vi.fn();
  render(
    <CallControls
      media={MEDIA}
      canToggleVideo
      canToggleMic
      onToggleMic={vi.fn()}
      onToggleCamera={onToggleCamera}
      onToggleScreenShare={onToggleScreenShare}
      canShareScreen
      onLeave={vi.fn()}
      {...overrides}
    />,
  );
  return { onToggleScreenShare, onToggleCamera };
}

describe('an in-call control that cannot be used', () => {
  it('says who is holding the screen instead of just dimming', async () => {
    const { onToggleScreenShare } = renderControls({
      canShareScreen: false,
      shareBlockedReason: 'Ada is sharing — one screen at a time',
    });

    const button: HTMLElement = screen.getByTestId('call-toggle-screen');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Ada is sharing — one screen at a time');
    expect(button).toHaveAttribute('title', 'Ada is sharing — one screen at a time');

    // Reachable, so the reason can actually be read -- and inert, so reaching
    // it cannot start a share that is not allowed.
    expect(button).not.toHaveAttribute('disabled');
    await userEvent.click(button);
    expect(onToggleScreenShare).not.toHaveBeenCalled();
  });

  it('says the camera is waiting on the call rather than nothing', async () => {
    const { onToggleCamera } = renderControls({
      canToggleVideo: false,
      videoBlockedReason: 'Available once the call connects',
    });

    const button: HTMLElement = screen.getByTestId('call-toggle-camera');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription('Available once the call connects');
    await userEvent.click(button);
    expect(onToggleCamera).not.toHaveBeenCalled();
  });

  it('leaves a usable control alone', async () => {
    const { onToggleScreenShare } = renderControls();

    const button: HTMLElement = screen.getByTestId('call-toggle-screen');
    expect(button).not.toHaveAttribute('aria-disabled', 'true');
    expect(button.getAttribute('aria-label')).toBe('Screen share');
    // The description of a usable control is its state, not a reason it cannot
    // be used -- the `title` carries it, which is what a description is for.
    expect(button).toHaveAccessibleDescription('Screen share off');
    await userEvent.click(button);
    expect(onToggleScreenShare).toHaveBeenCalledTimes(1);
  });

  it('always lets a sharer stop their own share, whatever else is happening', async () => {
    const { onToggleScreenShare } = renderControls({
      media: { ...MEDIA, screen: true },
      canShareScreen: false,
      shareBlockedReason: 'Ada is sharing — one screen at a time',
    });

    const button: HTMLElement = screen.getByTestId('call-toggle-screen');
    expect(button).not.toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(button);
    expect(onToggleScreenShare).toHaveBeenCalledTimes(1);
  });
});

/**
 * And the reason has to reach the button from the real header, or the prop above
 * is a control that operates on nothing: a string nobody passes, tested against
 * a component nobody renders that way.
 */
describe('the header naming who holds the screen', () => {
  it('tells this tab who is sharing, by name', (): void => {
    const remote: MediaStream = { getTracks: (): unknown[] => [] } as unknown as MediaStream;
    const call: CallState = aCall({}, [callPerson(2n, { username: 'Ada Byron', media: { audio: true, video: false, screen: true } })]);
    render(
      <CallContext.Provider value={callContext({ call, remoteScreenStreams: new Map<bigint, MediaStream>([[2n, remote]]) })}>
        <CallHeaderStrip call={call} title="Ada Byron" path={null} />
      </CallContext.Provider>,
    );

    const button: HTMLElement = screen.getByTestId('call-toggle-screen');
    expect(button).toHaveAccessibleDescription(/Ada Byron is sharing/);
    expect(button).toHaveAttribute('aria-disabled', 'true');
  });
});
