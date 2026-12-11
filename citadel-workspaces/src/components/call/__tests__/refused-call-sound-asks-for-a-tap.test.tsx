/**
 * A browser may refuse to play sound until the person touches the page. The refusal was swallowed:
 * the call looked healthy and was silent, with nothing to say that a tap would fix it.
 */
import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { act, fireEvent, render, type RenderResult } from '@testing-library/react';

const { toast } = vi.hoisted(() => ({ toast: Object.assign(vi.fn(), { dismiss: vi.fn() }) }));
vi.mock('sonner', () => ({ toast }));

import { CallAudioHost } from '../CallAudioHost';
import { registerCallStage, soundAwaitsTap } from '../call-stage-presence';
import { CallContext, type CallContextValue } from '@/lib/call/call-context';

const PEER: bigint = 42n;

function host(): RenderResult {
  const value: CallContextValue = { remoteAudioStreams: new Map([[PEER, {} as MediaStream]]) } as unknown as CallContextValue;
  return render(<CallContext.Provider value={value}><CallAudioHost /></CallContext.Provider>);
}

describe('remote call sound the browser refuses to start', () => {
  let play: Mock;

  beforeEach(() => {
    toast.mockClear();
    toast.dismiss.mockClear();
    play = vi.fn();
    Object.defineProperty(HTMLMediaElement.prototype, 'play', { configurable: true, value: play });
    Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', { configurable: true, writable: true, value: null });
  });
  afterEach(() => vi.restoreAllMocks());

  it('says a tap is needed, and plays on that tap', async () => {
    play.mockRejectedValueOnce(new DOMException('', 'NotAllowedError')).mockResolvedValue(undefined);
    host();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    expect(toast.mock.calls[0][0]).toBe('Tap anywhere to hear the call');

    await act(async () => { fireEvent.pointerUp(document.body); });
    expect(play).toHaveBeenCalledTimes(2);
    expect(toast.dismiss).toHaveBeenCalledTimes(1);
  });

  it('leaves the words to the call\'s own surface while that is on screen', async () => {
    play.mockRejectedValueOnce(new DOMException('', 'NotAllowedError')).mockResolvedValue(undefined);
    const leave: () => void = registerCallStage();
    host();
    await vi.waitFor(() => expect(soundAwaitsTap.get()).toBe(true));
    expect(toast).not.toHaveBeenCalled();
    await act(async () => { fireEvent.pointerUp(document.body); });
    expect(soundAwaitsTap.get()).toBe(false);
    leave();
  });

  it('asks nothing when sound plays, and stops asking when the call ends', async () => {
    play.mockResolvedValue(undefined);
    host().unmount();
    await act(async () => {});
    expect(toast).not.toHaveBeenCalled();

    play.mockRejectedValue(new DOMException('', 'NotAllowedError'));
    const refused: RenderResult = host();
    await vi.waitFor(() => expect(toast).toHaveBeenCalled());
    refused.unmount();
    expect(toast.dismiss).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(document.body);
    expect(play).toHaveBeenCalledTimes(2);
  });
});
