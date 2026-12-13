/**
 * The text "Copy a problem report" puts on the clipboard when the app could not start
 * (dom-fallback.ts): the build, the error redacted, the console ring and how this window reached the
 * agent (connection-trace.ts: events and codes only). Pure; main.tsx gives it the page's reads.
 */
import type { ConnectionEvent } from './connection-trace';
import { redactText } from './redact';
import type { RingLine } from './ring';

export const BOOT_FAILED_SURFACE: string = 'app.boot-failed';

export interface BootReportReads {
  readonly build: number;
  readonly console: readonly RingLine[];
  readonly connection: readonly ConnectionEvent[];
}

export function bootReportText(error: unknown, reads: BootReportReads): string {
  const said: string = error instanceof Error ? `${error.message}\n${error.stack ?? ''}` : String(error);
  return JSON.stringify({ surface: BOOT_FAILED_SURFACE, build: reads.build, error: redactText(said), console: reads.console, connection: reads.connection }, null, 2);
}
