/** Ways out when a new claim code was refused (components/create-workspace/ClaimCodeReissue.tsx). */
import type { DeclaredPlan } from '../route';

export const CLAIM_CODE_SURFACES = {
  /** Claimed, too late, or no longer this browser's to ask: the sentence says where to go instead. */
  'claim-code.reissue.over': { cause: 'policy', presentation: 'inline', primary: { kind: 'acknowledge', why: 'final-outcome' }, alternatives: [] },
  /** Interrupted, or asked too often: the same request can still work. */
  'claim-code.reissue.failed': { cause: 'ours', presentation: 'inline', primary: { kind: 'retry' }, alternatives: [] },
} as const satisfies Record<string, DeclaredPlan>;
