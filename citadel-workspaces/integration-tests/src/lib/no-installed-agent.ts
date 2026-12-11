/**
 * A browser on a computer with no installed agent, on a stack that runs one.
 *
 * The stack's agent answers at the page's own `/ws`, and every other spec needs it, so it cannot be
 * stopped. In this browser a WebSocket to it fails as it does where nothing listens, which is all
 * the page has to go on (loopback-probe.ts); it then runs the agent it carries. That agent dials
 * the workspace from its own worker, whose sockets are untouched.
 *
 * It dials only a server whose certificate it can verify, so the dev server's plain listener is put
 * behind TLS for the run, with a certificate this browser alone is told to trust.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserContext } from 'playwright';

/** The dev server's listener for browsers (docker-compose.yml, WORKSPACE_WEB_BIND). */
const WEB_PORT: number = 12350;
/** The one workspace socket the dev page's policy allows (docker-compose.yml, DEV_WORKSPACE_SOCKET). */
const TLS_PORT: number = 12351;
const HOST: string = 'localhost';
const CERTIFICATES: string = new URL('../../../scripts/lib/test-certificate.mjs', import.meta.url).href;
const TLS_EDGE: string = fileURLToPath(new URL(
  '../../../../citadel-internal-service/citadel-internal-service-wasm-agent/e2e/tls-edge.mjs', import.meta.url));

interface TestCertificate { cert: string; key: string; spki: string }
interface CertificateModule { makeTestCertificate: (dir: string, host: string) => TestCertificate }

export interface VerifiedServer {
  /** The workspace address to sign up at. */
  server: string;
  /** What makes Chromium trust this run's certificate, and no other. */
  browserArgs: string[];
  stop: () => void;
}

export async function verifiedServer(): Promise<VerifiedServer> {
  const { makeTestCertificate }: CertificateModule = await import(CERTIFICATES) as CertificateModule;
  const dir: string = mkdtempSync(join(tmpdir(), 'workspace-tls-'));
  const { cert, key, spki }: TestCertificate = makeTestCertificate(dir, HOST);
  const edge: ChildProcess = spawn(process.execPath, [TLS_EDGE, String(TLS_PORT), String(WEB_PORT), cert, key], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended: Promise<never> = once(edge, 'exit').then(([code]: unknown[]): never => {
    throw new Error(`the TLS edge on ${TLS_PORT} ended: ${String(code)}`);
  });
  ended.catch((): void => undefined);
  process.once('exit', (): void => { edge.kill(); });
  if (edge.stdout === null) throw new Error('the TLS edge has no output to wait for');
  await Promise.race([once(edge.stdout, 'data'), ended]);
  return {
    server: `wss://${HOST}:${TLS_PORT}/`,
    browserArgs: [`--ignore-certificate-errors-spki-list=${spki}`],
    stop: (): void => { edge.kill(); rmSync(dir, { recursive: true, force: true }); },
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
