/**
 * Ways out of adding a device by QR code (lib/device-pairing). A pairing that stopped starts
 * again on both screens; one the account's policy or its one live session forbids says what to
 * change, and is acknowledged. A step of ours that failed (the code drawn, the sign-in finished)
 * is tried again in place; a handover that ended with the root still here starts again.
 */
import type { DeclaredPlan } from '../route';

export const DEVICES_SURFACES = {
  'devices.pairing.stopped': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'devices.pairing.not-allowed': { cause: 'policy', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  'devices.code.failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'devices.sign-in.failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'devices.handover.failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
