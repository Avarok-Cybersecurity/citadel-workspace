/**
 * Ways out when a file the agent saved is not opened (components/layout/sidebar/SavedFileActions).
 * A program or script is shown in its folder instead: the dialog's Reveal in folder sits beside the
 * sentence, so OK only dismisses it. A file gone, changed, or not the agent's has nothing to retry:
 * the sentence says what to do (download it again). A launch or a hand-off that failed is tried again.
 */
import type { DeclaredPlan } from '../route';

export const SAVED_FILE_SURFACES = {
  'saved-file.program': { cause: 'user', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  'saved-file.unavailable': { cause: 'environment', presentation: 'inline', primary: { kind: 'acknowledge', why: 'informational' }, alternatives: [] },
  'saved-file.not-opened': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
