/**
 * Does an installed agent answer on loopback? Asked once at start-up (transport-choice.ts) and
 * then quietly in the background while the page runs the in-page agent (installed-agent-watch.ts).
 *
 * The browser's own gate comes first (loopback-permission.ts). Where Chrome's local network
 * permission is denied nothing is dialled: the result says the browser is in the way. Where it
 * has yet to be asked, the dial itself is the request (Chrome raises the prompt for it); the page
 * does not wait on the person's answer, since the bound below passes first and the background
 * watch finds the agent once it is allowed.
 *
 * One WebSocket is opened and closed: open is an agent answering; an error, a close or the bound
 * passing first is silence.
 */
import { readLoopbackAccess, type LoopbackAccessReading } from '@/lib/loopback-permission';
import type { LoopbackProbe } from './transport-choice';

/**
 * The part of a WebSocket the probe uses; a browser `WebSocket` satisfies it. The probe sets
 * the handlers and never reads an event, so they accept any (`never`) event type.
 */
type ProbeHandler = ((event: never) => void) | null;
export interface ProbeSocket {
  onopen: ProbeHandler;
  onerror: ProbeHandler;
  onclose: ProbeHandler;
  close(): void;
}

export interface LoopbackProbeDeps {
  readonly permissions: Permissions | undefined;
  readonly url: string;
  readonly openSocket: (url: string) => ProbeSocket;
  readonly timeoutMs: number;
}

export async function probeLoopbackAgent(deps: LoopbackProbeDeps): Promise<Exclude<LoopbackProbe, 'not-probed'>> {
  if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs <= 0) {
    throw new Error(`the loopback probe needs a positive, finite timeoutMs (got ${deps.timeoutMs})`);
  }
  const access: LoopbackAccessReading = await readLoopbackAccess(deps.permissions);
  if (access.state === 'denied') return 'blocked-by-browser';

  return new Promise((resolve) => {
    let socket: ProbeSocket | null = null;
    const settle = (result: 'answers' | 'silent'): void => {
      clearTimeout(timer);
      const s: ProbeSocket | null = socket;
      socket = null;
      if (s === null) return;
      // Silenced, not detached: closing a socket still connecting raises an error event of its own.
      const ignore = (): void => undefined;
      s.onopen = s.onerror = s.onclose = ignore;
      try { s.close(); } catch { /* already closed: nothing to release */ }
      resolve(result);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => settle('silent'), deps.timeoutMs);
    try {
      socket = deps.openSocket(deps.url);
    } catch {
      // The constructor itself refused (a malformed URL, a blocked scheme): nothing answers.
      clearTimeout(timer);
      resolve('silent');
      return;
    }
    socket.onopen = (): void => settle('answers');
    socket.onerror = (): void => settle('silent');
    socket.onclose = (): void => settle('silent');
  });
}
