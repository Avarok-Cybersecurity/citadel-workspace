/**
 * The call health port for tests that are not about it.
 *
 * Rationale for a shared stand-in rather than a default in production: a manager must be given
 * its health port (CallManagerOptions.health), and these tests assert signalling, liveness or
 * sessions, where what a heartbeat's media report says changes nothing. It reports nothing sent
 * or received and ignores what peers report.
 */
import type { CallHealthPort, DeclinedInvite } from '../call-manager-internals';
import type { IncompatibleInvite } from '../media-wire-mismatch';

export const NO_CALL_HEALTH: CallHealthPort = {
  reportFor: () => ({ sent: { audio: 0, video: 0 }, received: { audio: 0, video: 0 }, playback: 'none' }),
  lastFrameAt: () => null,
  reported: (): void => undefined,
  sessionOpened: (): void => undefined,
  sendRefused: (): void => undefined,
};

/**
 * Nobody to tell about a call declined as busy: CallManagerOptions.onDeclinedWhileBusy is required,
 * and these tests are not about the notice (a-ghost-call-does-not-make-me-busy.test.ts is).
 */
export const NO_BUSY_NOTICE: (declined: DeclinedInvite) => void = (): void => undefined;

/** Nobody to tell about an invite in another wire version (a-version-mismatch-is-said.test.ts is). */
export const NO_INCOMPATIBLE_NOTICE: (invite: IncompatibleInvite) => void = (): void => undefined;
