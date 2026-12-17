/**
 * The layout half of collapsed mode: an audio call is its header alone; a camera or a shared screen
 * opens the media stage below the same header; the stage closes a grace period after the last
 * one turns off; and at every point the header is the only place with a mic and an End.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext, type CallContextValue } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import { COLLAPSE_GRACE_MS } from '@/lib/call/call-layout-mode';
import { aCall, callContext, callPerson, VIDEO } from '@/test-utils/call-fixtures';
import { CallHeaderStrip } from '../CallHeaderStrip';
import { CallDock } from '../CallDock';
import { videoHiddenFor } from '../use-call-layout';

function Surface({ call, value }: { call: CallState; value: CallContextValue }): JSX.Element {
  return (
    <CallContext.Provider value={{ ...value, call }}>
      <CallHeaderStrip call={call} title="Design lead" path={null} />
      <CallDock call={call} />
    </CallContext.Provider>
  );
}

function surface(call: CallState, value: CallContextValue = callContext()): RenderResult & { show: (next: CallState) => void } {
  const result: RenderResult = render(<Surface call={call} value={value} />);
  return { ...result, show: (next: CallState): void => result.rerender(<Surface call={next} value={value} />) };
}

const withTheirCamera: CallState = aCall({}, [callPerson(2n, { media: VIDEO })]);

afterEach((): void => {
  vi.useRealTimers();
  videoHiddenFor.set(null);
});

describe('collapsed and expanded', () => {
  it('draws no stage for an audio-only call', () => {
    surface(aCall());
    expect(screen.getByTestId('call-stage')).toBeInTheDocument();
    expect(screen.queryByTestId('call-media')).toBeNull();
    expect(screen.queryByTestId('participant-tile-self')).toBeNull();
  });

  it('expands when their camera comes on, without anyone asking', () => {
    const { show } = surface(aCall());
    show(withTheirCamera);
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
    expect(screen.getByTestId('participant-tile-2')).toBeInTheDocument();
  });

  it('expands for a shared screen too', () => {
    surface(aCall({ selfMedia: { audio: true, video: false, screen: true } }));
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
  });

  it('collapses only after the grace period once the last camera is off', () => {
    vi.useFakeTimers();
    const { show } = surface(withTheirCamera);
    show(aCall());
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
    act((): void => { vi.advanceTimersByTime(COLLAPSE_GRACE_MS - 50); });
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
    act((): void => { vi.advanceTimersByTime(100); });
    expect(screen.queryByTestId('call-media')).toBeNull();
  });

  it('keeps exactly one mic and one End on screen, collapsed or expanded', () => {
    const { show } = surface(aCall());
    expect(screen.getAllByTestId('call-toggle-mic')).toHaveLength(1);
    expect(screen.getAllByTestId('call-leave')).toHaveLength(1);
    show(withTheirCamera);
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
    expect(screen.getAllByTestId('call-toggle-mic')).toHaveLength(1);
    expect(screen.getAllByTestId('call-leave')).toHaveLength(1);
    expect(screen.getByTestId('call-media')).not.toContainElement(screen.getByTestId('call-leave'));
  });

  it('lets the person hide the video, and offers it back from the header', async () => {
    surface(withTheirCamera);
    await userEvent.click(screen.getByTestId('call-collapse'));
    expect(screen.queryByTestId('call-media')).toBeNull();
    await userEvent.click(screen.getByTestId('call-expand'));
    expect(screen.getByTestId('call-media')).toBeInTheDocument();
  });

  it('always shows a failure, whatever the media', () => {
    surface(aCall({ status: 'failed', reason: 'this peer connected without UDP' }));
    expect(screen.getByTestId('call-error')).toBeInTheDocument();
    expect(screen.getByTestId('call-leave')).toBeEnabled();
  });

  it('draws no stage for a call still ringing in, though the caller’s camera is on', () => {
    surface(aCall({ status: 'ringing-in', outgoing: false, caller: 2n }, [callPerson(2n, { status: 'invited', media: VIDEO })]));
    expect(screen.queryByTestId('call-media')).toBeNull();
  });
});
