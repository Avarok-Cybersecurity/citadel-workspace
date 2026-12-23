/**
 * A desktop agent a spec can quit and start again: a real agent process, run by the command in
 * DESKTOP_AGENT_COMMAND (a shell command that runs it in the foreground; the page reaches it through
 * its own `/ws`). Quitting it is SIGTERM, as the menu bar's Quit; nothing is mocked.
 *
 * Never the person's own agent: 127.0.0.1:12345 and local.avarok.net, where an installed agent
 * answers a hosted page, are refused to every page of the context (blockThePersonsAgent).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { connect } from 'node:net';
import type { BrowserContext } from '@playwright/test';

export interface DesktopAgent {
  start(): Promise<void>;
  quit(): Promise<void>;
}

/** Whether this run was given an agent to quit. The Docker stack's agent is not one: a spec cannot stop it. */
export const desktopAgentGiven: boolean = (process.env.DESKTOP_AGENT_COMMAND ?? '').trim() !== '' && process.env.DESKTOP_AGENT_PORT !== undefined;

/** Required, with no default (PCND): a spec that cannot quit an agent tests nothing here. */
function commandFromEnvironment(): { command: string; port: number } {
  const command: string | undefined = process.env.DESKTOP_AGENT_COMMAND;
  const port: number = Number(process.env.DESKTOP_AGENT_PORT);
  if (command === undefined || command.trim() === '' || !Number.isInteger(port) || port <= 0) {
    throw new Error('DESKTOP_AGENT_COMMAND (runs an agent in the foreground) and DESKTOP_AGENT_PORT (where it listens) are required');
  }
  if (port === 12345) throw new Error('12345 is where the person\'s own agent listens: give the test agent another port');
  return { command, port };
}

const listening = (port: number): Promise<boolean> => new Promise<boolean>((resolve) => {
  const socket = connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); resolve(true); });
  socket.once('error', () => resolve(false));
});

async function until(what: string, check: () => Promise<boolean>, withinMs: number): Promise<void> {
  const deadline: number = Date.now() + withinMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`${what} within ${withinMs} ms`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Test bound (PCND): a debug agent on a loaded machine starts in seconds. */
const START_WITHIN_MS: number = 60_000;
const QUIT_WITHIN_MS: number = 15_000;

export function desktopAgent(): DesktopAgent {
  const { command, port } = commandFromEnvironment();
  let running: ChildProcess | null = null;
  return {
    start: async (): Promise<void> => {
      if (running !== null) throw new Error('the desktop agent is already running');
      if (await listening(port)) throw new Error(`something already listens on ${port}`);
      running = spawn('/bin/sh', ['-c', `exec ${command}`], { stdio: 'inherit' });
      await until(`the desktop agent listens on ${port}`, () => listening(port), START_WITHIN_MS);
    },
    quit: async (): Promise<void> => {
      const agent: ChildProcess | null = running;
      if (agent === null) return;
      running = null;
      const exited: Promise<void> = new Promise<void>((resolve) => { agent.once('exit', () => resolve()); });
      agent.kill('SIGTERM');
      await exited;
      await until(`the desktop agent stops listening on ${port}`, async () => !(await listening(port)), QUIT_WITHIN_MS);
    },
  };
}

const THEIRS: string = String.raw`^(?:wss?|https?):\/\/(?:127\.0\.0\.1:12345|localhost:12345|local\.avarok\.net(?::\d+)?)(?:\/|$)`;

/** Refuses a socket to `pattern` at its constructor, as a browser refusing the dial does. */
function refuseSocketsTo(pattern: string): void {
  const theirs: RegExp = new RegExp(pattern);
  const Native: typeof WebSocket = window.WebSocket;
  window.WebSocket = class extends Native {
    constructor(url: string | URL, protocols?: string | string[]) {
      if (theirs.test(String(url))) throw new DOMException(`the test refuses ${String(url)}: the person's own agent`, 'SecurityError');
      super(url, protocols);
    }
  };
}

/**
 * The person's own agent, wherever a page could reach it, refused to every page of `context`.
 *
 * Not with `routeWebSocket`: any route in a context puts Playwright's WebSocket shim in its pages,
 * under which EVERY failed socket errors while still CONNECTING (measured, Chromium: readyState 0
 * with a route on an unrelated URL, 3 without). The page reads exactly that as the browser refusing
 * loopback (loopback-probe.ts `not-allowed-here`), so a quit agent would look like a blocked one.
 */
export async function blockThePersonsAgent(context: BrowserContext): Promise<void> {
  await context.route(new RegExp(THEIRS), (route) => route.abort('connectionrefused'));
  await context.addInitScript(refuseSocketsTo, THEIRS);
}
