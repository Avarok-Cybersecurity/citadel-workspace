import { useSyncExternalStore } from 'react';
import { useOnlineStatus } from '@/hooks/use-online-status';
import { useServerShutdown } from '@/hooks/use-server-shutdown';
import { useUpdateSurface } from '@/components/update/use-update-surface';
import { outage } from '@/lib/reconnect/outage';
import { retryProgress, shownRetry, type RetryState, type ShownRetryProgress } from '@/lib/reconnect/retry-progress';
import { serverLinkState } from '@/lib/reconnect/server-link';
import { reconnectingMessage, reconnectingTo } from '@/lib/reconnect/server-reconnect';
import { topNotice, type LinkNotice, type TopNotice } from '@/lib/reconnect/top-notice';

/** What is known of the session's server link while it is down, the most specific word first. */
function linkNotice(retries: RetryState, server: string | null, shutdown: string | null): LinkNotice | null {
  // The agent's numbered retry of the session's own link says more than "Reconnecting to …".
  const retry: ShownRetryProgress | null = shownRetry(retries);
  if (serverLinkState(false, retries) === 'down' && retry !== null) return { kind: 'retry', progress: retry };
  if (server !== null) return { kind: 'server', cause: 'reconnecting', message: reconnectingMessage(server) };
  // A planned restart, announced by the server itself.
  if (shutdown !== null) return { kind: 'server', cause: 'restarting', message: shutdown };
  return retry === null ? null : { kind: 'retry', progress: retry };
}

/** The one notice above the page (lib/reconnect/top-notice.ts), from its stores. */
export function useTopNotice(): TopNotice {
  const { isOnline, justReconnected } = useOnlineStatus();
  const shutdown: string | null = useServerShutdown();
  // Until the wait becomes the whole page (lib/reconnect/outage.ts), which then says it alone.
  const escalated: boolean = useSyncExternalStore(outage.subscribe, outage.get) !== null;
  const server: string | null = useSyncExternalStore(reconnectingTo.subscribe, reconnectingTo.get);
  const retries: RetryState = useSyncExternalStore(retryProgress.subscribe, retryProgress.get);
  const link: LinkNotice | null = escalated ? null : linkNotice(retries, server, shutdown);
  return topNotice({ online: isOnline, justReconnected, update: useUpdateSurface(), link });
}
