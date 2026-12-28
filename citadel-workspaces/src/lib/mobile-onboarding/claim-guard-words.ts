/**
 * What the person is told before taking the accounts over from a stale copy (claim-guard.ts).
 * Apart from the rule, so the words load with the dialog that says them. Pure.
 */
import type { BrowserCopy } from './claim-guard';
import { ageInWords } from './old-copy-words';

/** What the person is told beside the take-over button (AGENT_SETUP_COPY.recoverAgent.useBrowser); null when there is nothing to warn of. */
export function staleCopyWarning(copy: BrowserCopy): string | null {
  if (copy.kind === 'given') return `This browser’s copy of your accounts is from ${ageInWords(copy.lapsedAgoMs)} ago. Contacts and messages added since then are missing from it. If the Citadel Agent comes back, this copy replaces its accounts, and contacts added since then can be lost.`;
  if (copy.kind !== 'stale') return null;
  return `This browser’s copy of your accounts was last brought up to date ${ageInWords(copy.lapsedAgoMs)} ago. Contacts and messages from the Citadel Agent since then are not in it, and could be replaced by it.`;
}
