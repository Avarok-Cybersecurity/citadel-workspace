/** Ways out when a published page's request did nothing (lib/publishing/refusal.ts says which). */
import type { DeclaredPlan } from '../route';

export const PUBLISHING_SURFACES = {
  'publishing.retry': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  /** Reads the page again: someone else changed it, or no answer said whether this change was made. */
  'publishing.reload': { cause: 'environment', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
  'publishing.fix': { cause: 'user', presentation: 'inline', primary: { kind: 'fix-input' }, alternatives: [] },
  'publishing.permission': { cause: 'policy', presentation: 'inline', primary: { kind: 'ask-admin', request: 'permission' }, alternatives: [] },
  /** Nothing here can change it: the sentence says so. */
  'publishing.known': { cause: 'policy', presentation: 'inline', primary: { kind: 'acknowledge', why: 'final-outcome' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
