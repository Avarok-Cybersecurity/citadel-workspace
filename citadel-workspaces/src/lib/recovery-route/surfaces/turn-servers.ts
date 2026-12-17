/**
 * Ways out of a workspace TURN server the server did not save. The credentials typed are emptied
 * after every save attempt (they are write-only), so the way out is to type them again and save:
 * the control focuses the emptied credential field. A failure on our side also offers the report.
 */
import type { DeclaredPlan } from '../route';

export const TURN_SERVER_SURFACES = {
  'turn-server.save-refused': { cause: 'ours', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
