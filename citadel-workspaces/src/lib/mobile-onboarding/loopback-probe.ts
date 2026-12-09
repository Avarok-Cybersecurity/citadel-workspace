/**
 * Does an installed agent answer on loopback? Asked once at start-up (transport-choice.ts) and
 * then quietly in the background while the page runs the in-page agent (installed-agent-watch.ts).
 *
 * The dial is the answer, and the browser's gate (loopback-permission.ts) only names why a dial
 * failed. A `denied` reading is no reason not to dial: a page served from loopback reaches
 * loopback with no permission at all, and Chrome reads `denied` there after any grantPermissions
 * call (measured on Chrome 147: denied, and the socket opened). Where it has yet to be asked, the
 * dial itself is the request (Chrome raises the prompt for it); the page does not wait on the
 * person's answer, since the bound below passes first and the background watch finds the agent
 * once it is allowed.
 *
 * One WebSocket is opened and closed: open is an agent answering; an error, a close or the bound
 * passing first is silence, or the browser in the way when its permission reads denied.
 */
import { readLoopbackAccess, type LoopbackAccessReading, type LoopbackDialLedger } from '@/lib/loopback-permission';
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
  /** Told of each dial and the permission it was made under: a grant decides on it (loopback-permission.ts). */
  readonly dials: LoopbackDialLedger;
}

export async function probeLoopbackAgent(deps: LoopbackProbeDeps): Promise<Exclude<LoopbackProbe, 'not-probed'>> {
  if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs <= 0) {
    throw new Error(`the loopback probe needs a positive, finite timeoutMs (got ${deps.timeoutMs})`);
  }
  const access: LoopbackAccessReading = await readLoopbackAccess(deps.permissions);
  const unanswered: 'silent' | 'blocked-by-browser' = access.state === 'denied' ? 'blocked-by-browser' : 'silent';

  return new Promise((resolve) => {
    let socket: ProbeSocket | null = null;
    const settle = (result: 'answers' | 'unanswered'): void => {
      clearTimeout(timer);
      const s: ProbeSocket | null = socket;
      socket = null;
      if (s === null) return;
      // Silenced, not detached: closing a socket still connecting raises an error event of its own.
      const ignore = (): void => undefined;
      s.onopen = s.onerror = s.onclose = ignore;
      try { s.close(); } catch { /* already closed: nothing to release */ }
      resolve(result === 'answers' ? 'answers' : unanswered);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => settle('unanswered'), deps.timeoutMs);
    try {
      deps.dials.dialled(access.state);
      socket = deps.openSocket(deps.url);
    } catch {
      // The constructor itself refused (a malformed URL, a blocked scheme): nothing answers.
      clearTimeout(timer);
      resolve(unanswered);
      return;
    }
    socket.onopen = (): void => settle('answers');
    socket.onerror = (): void => settle('unanswered');
    socket.onclose = (): void => settle('unanswered');
  });
}
