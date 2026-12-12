/**
 * A browser on a computer with no installed agent, on a stack that runs one.
 *
 * The stack's agent answers at the page's own `/ws`, and every other spec needs it, so it cannot be
 * stopped. In this browser a WebSocket to it fails as it does where nothing listens, which is all
 * the page has to go on (loopback-probe.ts); it then runs the agent it carries. That agent dials
 * the workspace from its own worker, whose sockets are untouched.
 *
 * It dials only a server whose certificate it can verify, so the dev server's plain listener is put
 * behind TLS for the run (in-page-agent.ts's edge), with a certificate this browser alone is told to
 * trust.
 */
import type { BrowserContext } from 'playwright';
import { startTlsEdge, WEB_SERVER, type TlsEdge } from './in-page-agent.js';

export interface VerifiedServer {
  /** The workspace address to sign up at. */
  server: string;
  /** What makes Chromium trust this run's certificate, and no other. */
  browserArgs: string[];
  stop: () => void;
}

export async function verifiedServer(): Promise<VerifiedServer> {
  const edge: TlsEdge = await startTlsEdge();
  return {
    server: WEB_SERVER,
    browserArgs: [`--ignore-certificate-errors-spki-list=${edge.spki}`],
    stop: (): void => { edge.close(); },
  };
}

export async function withoutInstalledAgent(context: BrowserContext): Promise<void> {
  await context.addInitScript((): void => {
    const Dialled: typeof WebSocket = window.WebSocket;
    window.WebSocket = new Proxy(Dialled, {
      construct(target: typeof WebSocket, args: [string | URL, (string | string[])?]): WebSocket {
        const url: URL = new URL(args[0], window.location.href);
        // Port 9 (discard): nothing listens, so the browser itself reports the refusal.
        return url.pathname === '/ws' ? new target('ws://127.0.0.1:9/') : new target(...args);
      },
    });
  });
}
