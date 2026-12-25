/**
 * Ways out of the device's push notifications control (components/settings/PushNotificationsSection).
 * A step that failed -- reading this device's state, or turning push on or off -- failed on the way
 * to the server or the browser's push service, so it is tried again in place. The control itself
 * not loading is a missing chunk: reloading fetches it again.
 *
 * The notification designer (components/settings/WakeDisplaySection): rules kept here that cannot
 * be read are fixed by saving new ones, from the defaults; a change this browser's storage refused
 * is saved again; one person too many is fixed by removing another's rule.
 *
 * Not failures, and drawn as plain guidance instead: a browser that cannot receive push, an iPhone
 * not yet on the Home Screen, notifications blocked in the browser, a server that sends none. Each
 * says what would change it; nothing in this page can.
 */
import type { DeclaredPlan } from '../route';

export const PUSH_SURFACES = {
  'push.step-failed': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'push.control-unloaded': { cause: 'ours', presentation: 'inline', primary: { kind: 'reload' }, alternatives: [] },
  'push.display-unreadable': { cause: 'environment', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
  'push.display-not-saved': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'push.display-too-many': { cause: 'user', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
