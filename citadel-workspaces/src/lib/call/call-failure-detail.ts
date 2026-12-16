/**
 * What to show a person when a call could not start.
 *
 * `CallState.reason` for a `failed` call is whatever the media transport threw,
 * and that went straight into an alert. CI caught what that looks like:
 *
 *   The call could not start
 *   no UDP channel for peer 2181040939592097811 within 5s; it may still be
 *   negotiating (retry shortly), or the peer connection was established with
 *   UdpMode disabled
 *
 * A nineteen-digit CID, an internal mode name, and a parenthetical addressed to
 * whoever wrote the retry policy — in a `role="alert"`, which a screen reader
 * reads out in full. There is nothing in it a user can act on, and the one
 * thing they CAN do about it — wait a moment and call again — is buried in a
 * clause that reads like an aside to somebody else.
 *
 * Unrecognised text is passed through unchanged. A generic "something went
 * wrong" would be worse than the raw string: at least the raw string can be
 * searched for. The raw text is kept alongside the translation either way, so
 * nothing is lost to whoever is debugging.
 */

import { isPeerOutdated, peerOutdatedDetail } from './peer-outdated';
import { LOST_ON_TAKEOVER } from './lost-on-takeover';

export interface CallFailureDetail {
  /** What the user is told. */
  detail: string;
  /** What the transport actually said, for the DOM and for support. */
  raw: string;
  /** Whether this build recognised the failure. */
  recognised: boolean;
}

/**
 * The media channel did not arrive in time. The service's own message says this
 * "may still be negotiating (retry shortly)", which is the actionable half.
 * Matched first: its text also names "UdpMode disabled", as one possibility.
 */
const MEDIA_CHANNEL_LATE: RegExp = /no UDP channel for peer/i;

/**
 * A link that cannot carry a call and will not recover by itself: what an agent
 * before 2026-12-16 answers when the link has no UDP channel ("reconnect to the
 * peer to place a call"). It never clears on its own, so saying it "often
 * clears" sent people round the same failure; what does clear it is the link
 * being made again, which restarting the agent or reloading the page does.
 */
const LINK_CANNOT_CARRY_CALLS: RegExp =
  /no usable UDP path|withdrew its UDP channel offer|UDP path to this peer has ended|UdpMode disabled/i;

/** A re-dial for a media channel would cut a file transfer, so the agent waits for it. */
const TRANSFER_MOVING: RegExp = /finishing a file transfer with this person/i;

/** A current agent re-dialled the link for a media channel, and none came. */
const MEDIA_CHANNEL_FAILED: RegExp = /media channel to this device could not be set up/i;

/** The peer's client answered but could not agree on a codec. */
const NO_CODEC: RegExp = /no (?:shared |common )?codec|codec mismatch/i;

/** The heading over a failed call: one cut off mid-call did start. */
export function failedCallTitle(reason: string | null): string {
  return reason === LOST_ON_TAKEOVER ? 'The call was cut off' : 'The call could not start';
}

/** `peerName` is who the call was with, null when the call does not say. */
export function callFailureDetail(reason: string | null, peerName: string | null): CallFailureDetail {
  const raw: string = reason ?? '';

  if (isPeerOutdated(reason)) {
    return { detail: peerOutdatedDetail(reason, peerName), raw, recognised: true };
  }

  if (TRANSFER_MOVING.test(raw)) {
    return {
      detail:
        `A file transfer with ${peerName ?? 'this person'} is still in progress. ` +
        'Try the call again when it completes.',
      raw,
      recognised: true,
    };
  }

  if (MEDIA_CHANNEL_FAILED.test(raw)) {
    return {
      detail:
        'A media connection could not be set up, even after reconnecting. A firewall or VPN ' +
        'on either side may be blocking it. Try again later, or from another network.',
      raw,
      recognised: true,
    };
  }

  if (!MEDIA_CHANNEL_LATE.test(raw) && LINK_CANNOT_CARRY_CALLS.test(raw)) {
    return {
      detail:
        'The connection to this person cannot carry a call as it is, and this will not clear ' +
        'on its own. Restart the Citadel Agent (or reload Citadel, if it runs in this browser) ' +
        'to reconnect, then call again.',
      raw,
      recognised: true,
    };
  }

  if (MEDIA_CHANNEL_LATE.test(raw)) {
    return {
      detail:
        'A direct media connection could not be opened. This often clears on its own. ' +
        'Try the call again in a moment. If it keeps happening, a firewall or VPN may be ' +
        'blocking direct connections.',
      raw,
      recognised: true,
    };
  }

  if (NO_CODEC.test(raw)) {
    return {
      detail: 'The two browsers could not agree on an audio or video format for this call.',
      raw,
      recognised: true,
    };
  }

  return {
    detail: raw === '' ? 'Something went wrong setting up the call.' : raw,
    raw,
    recognised: false,
  };
}
