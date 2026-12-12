/**
 * The page's half of a push wake. The service worker (public/push-sw.js) shows a generic
 * notification; clicking it either posts `{type: WAKE_MESSAGE_TYPE, notice}` to an open app
 * window or opens the app at `/?wake=push&notice=…`. Either way the page hands the notice to a
 * `MailboxWakePort`, whose job is the multipath messenger's wake path: take what the notice points
 * at, then ack it (citadel-multipath `Messenger::on_notice` / `fetch_mailbox`).
 *
 * The decisions here are pure; the window, the address bar and the agent are ports.
 */

/** public/push-sw.js posts and links with these; its test holds the two files equal. */
export const WAKE_MESSAGE_TYPE: 'citadel-push-wake' = 'citadel-push-wake';
export const WAKE_PARAM: 'wake' = 'wake';
export const WAKE_PARAM_VALUE: 'push' = 'push';
const NOTICE_PARAM: 'notice' = 'notice';
/** A sealed notice fits one Web Push message (4 KB); base64url of that, with room. */
const MAX_NOTICE_CHARS: number = 6000;
const BASE64URL: RegExp = /^[A-Za-z0-9_-]+$/;

/** A wake: the notice the push carried (opaque bytes), or null when it carried none. */
export interface WakeRequest {
  notice: Uint8Array | null;
}

/**
 * What a wake asks the agent to do. A wake carries no message, so the production port brings the
 * selected session online: its agent takes the wake from the mailbox and lets it go as it opens,
 * and the sender's queue delivers the message itself. An invitation to a group comes the same way:
 * the server mails it at sign-in and the inviter's queue says what the group is (invite-details.ts).
 */
export interface MailboxWakePort {
  fetchWaiting(request: WakeRequest): Promise<void>;
}

function noticeBytes(text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_NOTICE_CHARS || !BASE64URL.test(text)) return null;
  try {
    const binary: string = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(binary, (c: string): number => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The wake a service worker message asks for, or null when the message is something else. */
export function wakeFromMessage(data: unknown): WakeRequest | null {
  if (data === null || typeof data !== 'object') return null;
  const record: Record<string, unknown> = data as Record<string, unknown>;
  if (record.type !== WAKE_MESSAGE_TYPE) return null;
  return { notice: noticeBytes(record.notice) };
}

/**
 * The wake the address asks for, and the address without the wake's keys (so a reload or a
 * shared link does not wake again). `search` is `location.search`, with or without its `?`.
 */
export function wakeFromSearch(search: string): { wake: WakeRequest | null; rest: string } {
  const params: URLSearchParams = new URLSearchParams(search);
  if (params.get(WAKE_PARAM) !== WAKE_PARAM_VALUE) return { wake: null, rest: search };
  const notice: Uint8Array | null = noticeBytes(params.get(NOTICE_PARAM));
  params.delete(WAKE_PARAM);
  params.delete(NOTICE_PARAM);
  const rest: string = params.toString();
  return { wake: { notice }, rest: rest === '' ? '' : `?${rest}` };
}

export interface PushWakeWindow {
  /** `location.pathname`, `location.search` and `location.hash` at boot. */
  address: { pathname: string; search: string; hash: string };
  replaceUrl(url: string): void;
  /** `navigator.serviceWorker.addEventListener('message', …)`; null where there is no service worker. */
  onWorkerMessage: ((listener: (data: unknown) => void) => () => void) | null;
}

/**
 * Wakes once now if the address asks to, and on every wake message from the worker. Wakes are
 * serialised: one already running absorbs the next rather than racing it. Returns the unsubscribe.
 */
export function installPushWake(win: PushWakeWindow, port: MailboxWakePort, report: (error: unknown) => void): () => void {
  let running: Promise<void> | null = null;
  let again: WakeRequest | null = null;
  const wake = (request: WakeRequest): void => {
    if (running !== null) {
      again = request;
      return;
    }
    running = port.fetchWaiting(request).catch(report).finally((): void => {
      running = null;
      const next: WakeRequest | null = again;
      again = null;
      if (next !== null) wake(next);
    });
  };
  const { wake: fromAddress, rest } = wakeFromSearch(win.address.search);
  if (fromAddress !== null) {
    win.replaceUrl(`${win.address.pathname}${rest}${win.address.hash}`);
    wake(fromAddress);
  }
  if (win.onWorkerMessage === null) return (): void => {};
  return win.onWorkerMessage((data: unknown): void => {
    const request: WakeRequest | null = wakeFromMessage(data);
    if (request !== null) wake(request);
  });
}
