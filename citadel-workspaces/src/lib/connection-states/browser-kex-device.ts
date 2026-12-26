/** The browser-kex probe (browser-kex.ts) as this page runs it: Cloudflare's trace on this origin. */
import { debugLog } from '@/lib/debug-config';
import { browserKex, probeOnce } from './browser-kex';

/** Reads the trace once per page, when the connection dialog first opens. */
export const probeBrowserKex: () => Promise<void> = probeOnce(
  {
    readTrace: async (): Promise<string | null> => {
      const response: Response = await fetch('/cdn-cgi/trace', { cache: 'no-store' });
      return response.ok ? response.text() : null;
    },
    // Not an error log: an unread trace leaves the state unknown, which changes no dialog.
    report: (what: string, error: unknown): void => debugLog('BrowserKex', what, error),
  },
  browserKex,
);
