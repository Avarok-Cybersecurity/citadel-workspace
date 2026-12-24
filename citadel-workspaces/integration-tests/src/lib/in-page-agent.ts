/**
 * A browser with no installed agent: the page runs its own, in a worker.
 *
 * The stack's installed agent answers on the page's own `/ws`, and the page probes that before it
 * starts its own (resolve-agent-transport.ts), so `/ws` is refused here, as on a computer without
 * one.
 *
 * The in-page agent signs in over the server's browser listener, and only over TLS, so a TLS edge
 * stands in front of the stack's plain one, as an operator's does (docker-compose.yml).
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer, type Server, type TLSSocket } from 'node:tls';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { chromium } from 'playwright';
import { createAccount } from './account.js';
import { chromiumLaunchEnv } from './chromium-env.js';
import { config, isCI, isHeaded } from './config.js';
import { forwardConsole } from './forward-console.js';
import { makeTestCertificate, type TestCertificate } from '../../../scripts/lib/test-certificate.mjs';
import { openContext } from './test-context.js';

/** docker-compose.yml: the server's WORKSPACE_WEB_BIND, and the one socket the dev page may dial. */
const WEB_PORT: number = Number(process.env.WORKSPACE_WEB_PORT ?? 12350);
const TLS_PORT: number = Number(process.env.WORKSPACE_TLS_PORT ?? 12351);
export const WEB_SERVER: string = `wss://localhost:${TLS_PORT}/`;

export interface TlsEdge {
  /** The certificate key Chromium is told to trust. */
  spki: string;
  close(): void;
}

export async function startTlsEdge(): Promise<TlsEdge> {
  const dir: string = mkdtempSync(join(tmpdir(), 'tls-edge-'));
  const certificate: TestCertificate = makeTestCertificate(dir, 'localhost');
  const open: Set<Socket> = new Set<Socket>();
  const server: Server = createServer({ cert: readFileSync(certificate.cert), key: readFileSync(certificate.key) }, (secure: TLSSocket): void => {
    const plain: Socket = connect(WEB_PORT, '127.0.0.1');
    const pair: Socket[] = [secure, plain];
    for (const socket of pair) {
      open.add(socket);
      // Either end failing ends both: the agent reads the closed link and dials again.
      socket.on('error', (): void => { for (const s of pair) s.destroy(); });
      socket.on('close', (): void => { for (const s of pair) { s.destroy(); open.delete(s); } });
    }
    secure.pipe(plain).pipe(secure);
  });
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(TLS_PORT, '127.0.0.1', resolve); });
  return {
    spki: certificate.spki,
    close: (): void => { server.close(); for (const s of open) s.destroy(); rmSync(dir, { recursive: true, force: true }); },
  };
}

export interface InPageUser {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  username: string;
}

/** `stopped`: alive, but its thread never runs again, as a phone leaves a background page's worker. */
type AgentWorker = Worker & { stopped: boolean };
interface AgentWorkersWindow extends Window { agentWorkers: AgentWorker[] }

/** Keeps every agent worker the page starts, so a test can end one as a crash does, or stop it. */
function keepAgentWorkers(): void {
  const started: AgentWorker[] = [];
  (window as unknown as AgentWorkersWindow).agentWorkers = started;
  const Native: typeof Worker = window.Worker;
  window.Worker = class extends Native {
    stopped: boolean = false;
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      // First to listen, so a stopped worker's messages reach nobody.
      this.addEventListener('message', (event: MessageEvent): void => { if (this.stopped) event.stopImmediatePropagation(); });
      if (String(url).includes('in-page-agent')) started.push(this);
    }
    postMessage(message: unknown, transfer: unknown): void {
      if (!this.stopped) super.postMessage(message, transfer as Transferable[]);
    }
  };
}

export const agentsStarted = (page: Page): Promise<number> =>
  page.evaluate((): number => (window as unknown as AgentWorkersWindow).agentWorkers.length);

/** The running agent ends with an error, as it does when its WebAssembly traps. */
export const crashAgent = (page: Page): Promise<void> => page.evaluate((): void => {
  const agent: Worker | undefined = (window as unknown as AgentWorkersWindow).agentWorkers.at(-1);
  if (agent === undefined) throw new Error('this page runs no in-page agent');
  agent.terminate();
  agent.dispatchEvent(new ErrorEvent('error', { message: 'ended by the test' }));
});

/** The running agent stops without a word: no error, no answer. */
export const stopAgent = (page: Page): Promise<void> => page.evaluate((): void => {
  const agent: AgentWorker | undefined = (window as unknown as AgentWorkersWindow).agentWorkers.at(-1);
  if (agent === undefined) throw new Error('this page runs no in-page agent');
  agent.stopped = true;
});

/** Tells the page it went to the background, or came back: a headless browser's tabs are always in front. */
export const setInFront = (page: Page, inFront: boolean): Promise<void> => page.evaluate((front: boolean): void => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: (): string => (front ? 'visible' : 'hidden') });
  Object.defineProperty(document, 'hidden', { configurable: true, get: (): boolean => !front });
  document.dispatchEvent(new Event('visibilitychange'));
}, inFront);

/** Signs up in a new tab. The first tab of a browser leads and runs the agent; a later one sends through it. */
async function signUpInTab(browser: Browser, context: BrowserContext, label: string): Promise<InPageUser> {
  const page: Page = await context.newPage();
  forwardConsole(page, label);
  const username: string = `pw_${label}_${Date.now()}`;
  if (!(await createAccount(page, username, { server: WEB_SERVER, password: config.DEFAULT_PASSWORD }))) {
    throw new Error(`Could not register ${username} on ${WEB_SERVER}`);
  }
  return { browser, context, page, username };
}

/** Another account in another tab of the same browser. */
export const signUpBeside = (leader: InPageUser, label: string): Promise<InPageUser> => signUpInTab(leader.browser, leader.context, label);

export async function signUpWithInPageAgent(label: string, edge: TlsEdge): Promise<InPageUser> {
  const browser: Browser = await chromium.launch({ env: chromiumLaunchEnv(process.env), headless: !isHeaded, args: [`--ignore-certificate-errors-spki-list=${edge.spki}`, ...(isCI ? ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] : [])] });
  try {
    const context: BrowserContext = await openContext(browser);
    await context.routeWebSocket(/\/ws$/, (ws): void => { void ws.close(); });
    await context.addInitScript(keepAgentWorkers);
    return await signUpInTab(browser, context, label);
  } catch (error) {
    await browser.close();
    throw error;
  }
}
