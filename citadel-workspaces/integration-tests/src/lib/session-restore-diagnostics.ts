import type { Page } from 'playwright';
import { formatConsoleLine } from './console-line.js';

/**
 * What a failed in-page-agent restore leaves behind, printed when a spec fails.
 *
 * `the-in-page-agent-brings-its-session-back` failed 2 of 3 attempts on the release branch (run
 * 50410979642): after a crash in another tab, Carol's send was blocked for seven minutes by an error
 * toast that never went away, and the log held nothing that said which one or why. forwardConsole
 * keeps errors and warnings only, and the agent reports a restore at INFO (`[Kept sessions] {cid}:
 * signed in again with its resume credential`, or `... gave up ...`), so the one line that answers
 * "did the agent bring this session back" never reached the log.
 *
 * Every level is kept here, but only lines about the agent and its sessions: the app's own chatter
 * at INFO would bury them.
 */
export const RESTORE_KEYWORDS: readonly string[] = [
  '[Kept sessions]',
  '[Resume]',
  'reattach',
  'resume',
  '[in-page agent]',
  '[Agent',
  'session-refused',
];

/** Lines the agent emits on a restore, kept here so the filter is tested against what it prints. */
export const RESTORE_LINE_SAMPLES: readonly string[] = [
  'INFO citadel: [Kept sessions] 2 to sign in again',
  'WARN citadel: [Kept sessions] 13979290812372418245: gave up (Refused, Some(7)) after resume refused',
];

const KEPT_PER_PAGE: number = 200;

export function isRestoreLine(text: string): boolean {
  const lower: string = text.toLowerCase();
  return RESTORE_KEYWORDS.some((k: string): boolean => lower.includes(k.toLowerCase()));
}

export interface RestoreRecorder {
  /** Prints, per page, every toast on screen and the restore lines it logged. */
  print(): Promise<void>;
}

/** Starts keeping restore lines for each page (a tab added later is passed to `add`). */
export function recordRestore(pages: ReadonlyArray<readonly [string, Page]>): RestoreRecorder & { add(label: string, page: Page): void } {
  const kept: Map<string, { page: Page; lines: string[] }> = new Map();
  const add = (label: string, page: Page): void => {
    const lines: string[] = [];
    kept.set(label, { page, lines });
    page.on('console', (msg): void => {
      const text: string = msg.text();
      if (!isRestoreLine(text)) return;
      lines.push(`[${msg.type()}] ${formatConsoleLine(text)}`);
      if (lines.length > KEPT_PER_PAGE) lines.shift();
    });
  };
  for (const [label, page] of pages) add(label, page);
  return {
    add,
    async print(): Promise<void> {
      for (const [label, { page, lines }] of kept) {
        const toasts: string[] = page.isClosed()
          ? ['(page closed)']
          : await page.locator('[data-sonner-toast]').allInnerTexts().catch((e: unknown): string[] => [`(could not read: ${String(e)})`]);
        console.log(`  [RESTORE:${label}] toasts on screen: ${toasts.length === 0 ? 'none' : toasts.map((t: string): string => JSON.stringify(formatConsoleLine(t))).join(' | ')}`);
        console.log(`  [RESTORE:${label}] ${lines.length} restore line(s)${lines.length === KEPT_PER_PAGE ? ' (the last ones)' : ''}:`);
        for (const line of lines) console.log(`  [RESTORE:${label}]   ${line}`);
      }
    },
  };
}
