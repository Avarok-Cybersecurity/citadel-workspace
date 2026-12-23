/**
 * A microphone or camera that could not be had: what is said, and when Retry is offered.
 *
 * `retryable` was set on every failure and read by nothing, so the person whose microphone
 * another app held was told to try again and given nothing to press.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';
import { CAPTURE_FAILED_TITLE, retryFor, sayCaptureFailure } from '../capture-failure-toast';
import { planOf } from '@/lib/recovery-route/plan-of';
import { classifyCaptureError, type CaptureFailure } from '@/lib/call/media-capture';

const busy: CaptureFailure = classifyCaptureError(new DOMException('Could not start audio source', 'NotReadableError'));

describe('a device another app holds', () => {
  it('is said as that, for a device that cannot be read and for a capture that was aborted', () => {
    for (const name of ['NotReadableError', 'AbortError']) {
      const failure: CaptureFailure = classifyCaptureError(new DOMException('', name));
      expect(failure.kind).toBe('device-in-use');
      expect(failure.retryable).toBe(true);
      expect(failure.message).toBe('Another app is using your microphone or camera, so this call could not have it. Close that app, then try again.');
    }
  });

  it('is offered Retry, which places the call again', async () => {
    const show: Mock = vi.fn();
    const placeAgain: Mock = vi.fn().mockResolvedValue(undefined);
    sayCaptureFailure(busy, retryFor(busy, placeAgain, false), show);
    expect(show).toHaveBeenCalledTimes(1);
    const [shown, text] = show.mock.calls[0] as [{ surface: string; binding: { retry: () => Promise<void> } }, { title: string; description: string }];
    expect(shown.surface).toBe('call.capture-failed');
    expect(planOf('call.capture-failed').primary.kind).toBe('retry');
    expect(text).toEqual({ title: CAPTURE_FAILED_TITLE, description: busy.message });
    await shown.binding.retry();
    expect(placeAgain).toHaveBeenCalledTimes(1);
  });
});

describe('Retry is not offered', () => {
  const placeAgain = async (): Promise<void> => undefined;

  it('for a failure a second try cannot get past', () => {
    const none: CaptureFailure = classifyCaptureError(new DOMException('', 'NotFoundError'));
    expect(retryFor(none, placeAgain, false)).toBeNull();
  });

  it('when the call went ahead on what was captured: placing it again would be a second call', () => {
    expect(retryFor(busy, placeAgain, true)).toBeNull();
  });

  it('for a call this person did not place: it is said, with nothing to press but its close', () => {
    expect(retryFor(busy, null, false)).toBeNull();
    const show: Mock = vi.fn();
    sayCaptureFailure(busy, null, show);
    const [shown, text] = show.mock.calls[0] as [{ surface: string }, { description: string }];
    expect(shown.surface).toBe('call.capture-not-had');
    expect(planOf('call.capture-not-had').primary.kind).toBe('acknowledge');
    expect(text.description).toBe(busy.message);
  });
});
