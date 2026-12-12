/** The real `OpenerPort` (popup-channel.ts): this window's opener and its message events. */
import type { InboundMessage, OpenerPort } from './popup-channel';

export function browserOpener(win: Window): OpenerPort {
  return {
    opener: win.opener,
    post: (message: unknown, targetOrigin: string): void => {
      (win.opener as Window).postMessage(message, targetOrigin);
    },
    listen: (handler: (message: InboundMessage) => void): (() => void) => {
      const onMessage = (event: MessageEvent<unknown>): void => handler({ origin: event.origin, source: event.source, data: event.data });
      win.addEventListener('message', onMessage);
      return (): void => win.removeEventListener('message', onMessage);
    },
  };
}
