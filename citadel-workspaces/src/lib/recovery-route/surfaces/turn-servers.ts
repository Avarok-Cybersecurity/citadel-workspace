/**
 * Ways out of Settings → Network's TURN server failures.
 *
 * A save the server refused: the credentials typed are emptied after every save attempt (they are
 * write-only), so the way out is to type them again and save; the control focuses the emptied field.
 *
 * Test connection, which this device's agent runs: the agent in a page cannot open TURN sockets
 * (install the desktop agent); one started without workspace relays needs updating; a session
 * the agent no longer holds needs a reload; and credentials the server did not hand over, or an
 * agent that did not answer, can be tried again. A failure on our side also offers the report.
 */
import type { DeclaredPlan } from '../route';

export const TURN_SERVER_SURFACES = {
  'turn-server.save-refused': { cause: 'ours', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
  'turn-test.unsupported': { cause: 'environment', presentation: 'inline', primary: { kind: 'install-agent', reason: 'missing' }, alternatives: [] },
  'turn-test.not-configured': { cause: 'environment', presentation: 'inline', primary: { kind: 'install-agent', reason: 'outdated' }, alternatives: [{ kind: 'retry' }] },
  'turn-test.session': { cause: 'environment', presentation: 'inline', primary: { kind: 'reload' }, alternatives: [] },
  'turn-test.no-credentials': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-test.no-answer': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
