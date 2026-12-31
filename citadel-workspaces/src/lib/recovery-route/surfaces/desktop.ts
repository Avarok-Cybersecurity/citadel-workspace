/** Ways out of what the desktop refuses. */
import type { DeclaredPlan } from '../route';

export const DESKTOP_SURFACES = {
  /**
   * A theme file the format's check refused (lib/desktop/looks/theme-format.ts): the notice lists
   * every reason, and the way on is another file, or the same one corrected, from the same picker.
   */
  'desktop.theme-refused': { cause: 'user', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  /** A file chosen as a desktop's background that is no picture, or too large a one: another is chosen from the same picker. */
  'desktop.picture-refused': { cause: 'user', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
