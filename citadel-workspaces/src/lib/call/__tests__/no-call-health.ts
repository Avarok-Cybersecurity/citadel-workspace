/**
 * The call health port for tests that are not about it.
 *
 * Rationale for a shared stand-in rather than a default in production: a manager must be given
 * its health port (CallManagerOptions.health), and these tests assert signalling, liveness or
 * sessions, where what a heartbeat's media report says changes nothing. It reports nothing sent
 * or received and ignores what peers report.
 */
import type { CallHealthPort } from '../call-manager-internals';

export const NO_CALL_HEALTH: CallHealthPort = {
  reportFor: () => ({ sent: { audio: 0, video: 0 }, received: { audio: 0, video: 0 }, playback: 'none' }),
  reported: (): void => undefined,
};
