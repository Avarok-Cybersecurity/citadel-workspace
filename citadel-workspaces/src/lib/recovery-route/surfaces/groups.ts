/** Ways out of group failures that a group's own screen shows. */
import type { DeclaredPlan } from '../route';

export const GROUP_SURFACES = {
  /**
   * The server did not confirm the answer to an invitation, mostly because the group's owner is
   * offline. The other answer, and removing the invitation, are the card's own buttons beside it.
   */
  'group.invite-unanswered': { cause: 'peer', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
