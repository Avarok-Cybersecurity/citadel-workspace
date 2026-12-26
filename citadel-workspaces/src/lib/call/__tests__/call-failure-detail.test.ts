/**
 * The alert a user reads when a call fails must be addressed to them.
 *
 * CI's screen-share run failed with this on screen, in a `role="alert"`:
 *
 *   no UDP channel for peer 2181040939592097811 within 5s; it may still be
 *   negotiating (retry shortly), or the peer connection was established with
 *   UdpMode disabled
 */
import { describe, it, expect } from 'vitest';
import { callFailureDetail, type CallFailureDetail } from '../call-failure-detail';

const UDP: string =
  'no UDP channel for peer 2181040939592097811 within 5s; it may still be negotiating ' +
  '(retry shortly), or the peer connection was established with UdpMode disabled';

describe('what a failed call says', () => {
  it('does not put a CID or an internal mode name in front of the user', () => {
    const shown: CallFailureDetail = callFailureDetail(UDP, null);

    expect(shown.detail).not.toContain('2181040939592097811');
    expect(shown.detail).not.toMatch(/UdpMode/i);
    expect(shown.detail).not.toMatch(/\d{10,}/);
  });

  it('says the one thing the user can do, which the raw text buries in an aside', () => {
    expect(callFailureDetail(UDP, null).detail).toMatch(/try the call again/i);
  });

  it('keeps the raw text, so nothing is lost to whoever is debugging', () => {
    expect(callFailureDetail(UDP, null).raw).toBe(UDP);
  });

  it('passes an unrecognised failure through unchanged', () => {
    // The negative control, and the point of PCND here: a generic sentence
    // would be worse than the raw string, because the raw string can at least
    // be searched for. If this build does not know the failure, it says so by
    // showing it.
    const odd: string = 'the flux capacitor declined';
    const shown: CallFailureDetail = callFailureDetail(odd, null);

    expect(shown.detail).toBe(odd);
    expect(shown.recognised).toBe(false);
  });

  it('has something to say when the transport said nothing at all', () => {
    expect(callFailureDetail(null, null).detail).toBe('Something went wrong setting up the call.');
    expect(callFailureDetail(null, null).recognised).toBe(false);
  });

  it('recognises a codec failure separately, which needs a different answer', () => {
    const shown: CallFailureDetail = callFailureDetail('no shared codec between peers', null);

    expect(shown.recognised).toBe(true);
    expect(shown.detail).toMatch(/audio or video format/i);
    expect(shown.detail).not.toMatch(/try the call again/i);
  });

  // The field report (2026-12-16): an agent answered this four times and the
  // alert said it "often clears on its own". It never does.
  const STUCK: string =
    'this peer connection has no usable UDP path, either because it was established with ' +
    'UdpMode disabled or because the UDP channel ended; reconnect to the peer to place a call';

  it('does not promise that a link which cannot carry calls clears on its own', () => {
    const shown: CallFailureDetail = callFailureDetail(STUCK, null);

    expect(shown.recognised).toBe(true);
    expect(shown.detail).not.toMatch(/clears on its own\./i);
    expect(shown.detail).toMatch(/will not clear on its own/i);
    expect(shown.detail).toMatch(/restart the citadel agent/i);
    expect(shown.detail).not.toMatch(/UdpMode|reconnect to the peer/i);
  });

  it('still calls a late channel transient, though its text names UdpMode too', () => {
    // The negative control for the order of the checks: the late-channel text
    // contains "UdpMode disabled", which alone would read as the stuck case.
    expect(callFailureDetail(UDP, null).detail).toMatch(/often clears on its own/i);
  });

  it('says a re-dial that brought no media channel is a network matter', () => {
    const failed: string =
      'a media channel to this device could not be set up, even after reconnecting to it; a ' +
      'firewall or VPN on either side may be blocking it. Try again later, or from another network';
    const shown: CallFailureDetail = callFailureDetail(failed, null);

    expect(shown.recognised).toBe(true);
    expect(shown.detail).toMatch(/even after reconnecting/i);
    expect(shown.detail).not.toMatch(/clears on its own/i);
  });

  it('says a call waits for a file transfer, by name, without blaming the network', () => {
    const moving: string =
      'finishing a file transfer with this person; try the call again when it completes';

    expect(callFailureDetail(moving, 'Sam').detail).toBe(
      'A file transfer with Sam is still in progress. Try the call again when it completes.',
    );
    expect(callFailureDetail(moving, null).detail).toMatch(/with this person is still in progress/);
    expect(callFailureDetail(moving, null).detail).not.toMatch(/firewall|VPN|clears on its own/i);
  });
});
