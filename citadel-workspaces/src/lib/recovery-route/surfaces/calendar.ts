/**
 * Ways out of a Calendar panel whose data could not be read (RECOVERY-DESIGN.md §1 item 9): the
 * panel says what and why, and reads it again on Try again, instead of ending there. An engine
 * that did not load cannot be read again in place, so that one reloads. The guide's last step, or
 * the file it reads, is simply tried again.
 */
import type { DeclaredPlan } from '../route';

export const CALENDAR_SURFACES = {
  'calendar.unreadable': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'calendar.engine-failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'reload' }, alternatives: [] },
  // The guide's last step (saving what it made) or its file (reading it) did not finish: do it again.
  'calendar.guide-unfinished': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  // A chat member's "Add the Calendar to this chat" was refused or not answered: add it again (or choose in Apps).
  'calendar.chat-not-added': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  // Removing the Calendar from a chat was refused or failed: remove it again, with the same choice about its events.
  'calendar.chat-not-removed': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
