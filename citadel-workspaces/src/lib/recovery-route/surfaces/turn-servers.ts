/**
 * Ways out of Settings → Network's TURN server failures.
 *
 * A WorkspaceTurn request the workspace server refused, by its WorkspaceTurnRefusal kind
 * (lib/turn-servers/refusal.ts): a save the form can fix (the credentials typed are emptied after
 * every save attempt, being write-only, so the way out is to type them again; the control focuses
 * the emptied field); a list or change refused on our side, or not answered, tried again; the
 * limit or a server someone else deleted, shown by reading the list again; a missing permission,
 * asked of the admins.
 *
 * Test connection, which this device's agent runs: the agent in a page cannot open TURN sockets
 * (install the desktop agent); one started without workspace relays needs updating; a session
 * the agent no longer holds needs a reload; and credentials the server did not hand over, or an
 * agent that did not answer, can be tried again. A failure on our side also offers the report.
 */
import type { DeclaredPlan } from '../route';

export const TURN_SERVER_SURFACES = {
  'turn-server.save-refused': { cause: 'ours', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
  'turn-server.refused': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-server.no-answer': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-server.limit': { cause: 'policy', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-server.not-found': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-server.permission': { cause: 'policy', presentation: 'inline', primary: { kind: 'ask-admin', request: 'permission' }, alternatives: [] },
  'turn-test.unsupported': { cause: 'environment', presentation: 'inline', primary: { kind: 'install-agent', reason: 'missing' }, alternatives: [] },
  'turn-test.not-configured': { cause: 'environment', presentation: 'inline', primary: { kind: 'install-agent', reason: 'outdated' }, alternatives: [{ kind: 'retry' }] },
  'turn-test.session': { cause: 'environment', presentation: 'inline', primary: { kind: 'reload' }, alternatives: [] },
  'turn-test.no-credentials': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'turn-test.no-answer': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
