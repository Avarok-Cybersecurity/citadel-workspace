/**
 * What the person is told before taking the accounts over from a stale copy (claim-guard.ts).
 * Apart from the rule, so the words load with the dialog that says them. Pure.
 */
import type { BrowserCopy } from './claim-guard';

const UNITS: ReadonlyArray<readonly [number, string]> = [[86_400_000, 'day'], [3_600_000, 'hour'], [60_000, 'minute']];

/** "3 weeks" is not attempted: days are exact enough, and never wrong. */
export function ageInWords(ms: number): string {
  for (const [size, name] of UNITS) {
    const count: number = Math.floor(ms / size);
    if (count >= 1) return `${count} ${name}${count === 1 ? '' : 's'}`;
  }
  return 'under a minute';
}

/** What the person is told as the browser's agent goes on from an old copy by itself (old-copy-said.ts). */
export function oldCopyRuns(lapsedAgoMs: number): string {
  return `The Citadel Agent isn’t running, so Citadel now runs in this browser with a copy of your accounts from ${ageInWords(lapsedAgoMs)} ago. Newer contacts and messages may be missing.`;
}

/** What the person is told beside the take-over button (AGENT_SETUP_COPY.recoverAgent.useBrowser); null when there is nothing to warn of. */
export function staleCopyWarning(copy: BrowserCopy): string | null {
  if (copy.kind === 'given') return `This browser’s copy of your accounts is from ${ageInWords(copy.lapsedAgoMs)} ago. Contacts and messages added since then are missing from it. If the Citadel Agent comes back, this copy replaces its accounts, and contacts added since then can be lost.`;
  if (copy.kind !== 'stale') return null;
  return `This browser’s copy of your accounts was last brought up to date ${ageInWords(copy.lapsedAgoMs)} ago. Contacts and messages from the Citadel Agent since then are not in it, and could be replaced by it.`;
}
