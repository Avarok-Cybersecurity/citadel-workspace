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
 * One WebSocket is opened and closed: a socket that opens is an agent answering; an error, a close or the bound
 * passing first is silence, or the browser in the way when its permission reads denied.
 *
 * The exception is one that then closes with `NOT_YOUR_AGENT` before a word: an agent that is not
 * this person's (agent-refusal.ts). So an open socket is heard out until its first message, whatever
 * it says, or the bound: every agent greets first, and reading that greeting here would make an
 * agent whose words this page does not know look like none, and start a second one beside it.
 *
 * Two refusals are told apart from silence, both read from the browser rather than its name:
 * - `not-allowed-here`: the error arrives while the socket still reads CONNECTING. That is the
 *   browser refusing the dial before any network, which is what WebKit does to `ws://127.0.0.1`
 *   from an https page (mixed content; measured in Playwright WebKit: error at ~1 ms, readyState
 *   0, and no close ever). A failed connection is CLOSED before its error fires (WebSockets
 *   §"fail the WebSocket connection"; measured in Chromium, Firefox and in WebKit's own wss).
 * - `permission-not-asked`: the permission reads `prompt` and the caller wants the person told
 *   first (`whilePrompting: 'wait-to-be-asked'`), so nothing is dialled and no prompt is raised.
 */
import { readLoopbackAccess, type LoopbackAccessReading, type LoopbackDialLedger } from '@/lib/loopback-permission';
import { NOT_YOUR_AGENT } from './agent-refusal';
import type { LoopbackProbe } from './transport-choice';
import { isLoopbackHost } from '@/lib/websocket-service/resolve-url';

/**
 * The part of a WebSocket the probe uses; a browser `WebSocket` satisfies it. The probe sets
 * the handlers, each naming the part of its event it reads, so they accept any (`never`) event type.
 */
type ProbeHandler = ((event: never) => void) | null;
export interface ProbeSocket {
  onopen: ProbeHandler;
  onerror: ProbeHandler;
  onclose: ProbeHandler;
  onmessage: ProbeHandler;
  /** 0 is CONNECTING: an error read while still connecting is the browser refusing the dial. */
  readonly readyState: number;
  close(): void;
}

export interface LoopbackProbeDeps {
  readonly permissions: Permissions | undefined;
  readonly url: string;
  readonly openSocket: (url: string) => ProbeSocket;
  readonly timeoutMs: number;
  /** Told of each dial and the permission it was made under: a grant decides on it (loopback-permission.ts). */
  readonly dials: LoopbackDialLedger;
  /**
   * Where the permission reads `prompt`: dial (the dial raises the browser's prompt), or not yet,
   * because the person has not been told why it will ask (the agent pill asks, on a press).
   */
  readonly whilePrompting: 'dial' | 'wait-to-be-asked';
}

/**
 * What `whilePrompting` means for a page at `pageHost`. A page served from loopback (the dev and
 * self-hosted stacks, through their same-origin /ws proxy) reaches loopback with no permission, so
 * there is nothing for the person to be asked first and it always dials.
 */
export function promptingFor(pageHost: string, whilePrompting: LoopbackProbeDeps['whilePrompting']): LoopbackProbeDeps['whilePrompting'] {
  return isLoopbackHost(pageHost) ? 'dial' : whilePrompting;
}

export type LoopbackAttempt = Exclude<LoopbackProbe, 'not-probed'>;
const CONNECTING: number = 0;

export async function probeLoopbackAgent(deps: LoopbackProbeDeps): Promise<LoopbackAttempt> {
  if (!Number.isFinite(deps.timeoutMs) || deps.timeoutMs <= 0) {
    throw new Error(`the loopback probe needs a positive, finite timeoutMs (got ${deps.timeoutMs})`);
  }
  const access: LoopbackAccessReading = await readLoopbackAccess(deps.permissions);
  if (access.state === 'prompt' && deps.whilePrompting === 'wait-to-be-asked') return 'permission-not-asked';
  const unanswered: 'silent' | 'blocked-by-browser' = access.state === 'denied' ? 'blocked-by-browser' : 'silent';

  return new Promise((resolve) => {
    let socket: ProbeSocket | null = null;
    let opened: boolean = false;
    const settle = (result: LoopbackAttempt | 'unanswered'): void => {
      clearTimeout(timer);
      const s: ProbeSocket | null = socket;
      socket = null;
      if (s === null) return;
      // Silenced, not detached: closing a socket still connecting raises an error event of its own.
      const ignore = (): void => undefined;
      s.onopen = s.onerror = s.onclose = s.onmessage = ignore;
      try { s.close(); } catch { /* already closed: nothing to release */ }
      resolve(result === 'unanswered' ? unanswered : result);
    };
    const timer: ReturnType<typeof setTimeout> = setTimeout(() => settle(opened ? 'answers' : 'unanswered'), deps.timeoutMs);
    try {
      deps.dials.dialled(access.state);
      socket = deps.openSocket(deps.url);
    } catch {
      // The constructor itself refused (a malformed URL, a blocked scheme): nothing answers.
      clearTimeout(timer);
      resolve(unanswered);
      return;
    }
    socket.onopen = (): void => { opened = true; };
    socket.onmessage = (): void => settle('answers');
    const dialled: ProbeSocket = socket;
    // Denied outranks it: the permission already says the browser is what is in the way.
    socket.onerror = (): void => settle(opened ? 'answers' : dialled.readyState === CONNECTING && unanswered === 'silent' ? 'not-allowed-here' : 'unanswered');
    socket.onclose = (event: { readonly code: number }): void => {
      if (!opened) settle('unanswered');
      else settle(event.code === NOT_YOUR_AGENT ? 'not-yours' : 'answers');
    };
  });
}
