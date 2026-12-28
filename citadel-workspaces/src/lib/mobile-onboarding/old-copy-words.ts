/**
 * How old this browser's copy of the accounts is, in words, and what is said as its agent goes on
 * from an old one. It is said while the page connects, so it is there from the start and needs
 * nothing more to load; what the dialog says loads with the dialog (claim-guard-words.ts). Pure.
 */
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
