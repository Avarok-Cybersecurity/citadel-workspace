/**
 * Tell the person the agent lost a message that was waiting to go.
 *
 * `lib/p2p/send-failure.ts` emits `p2p:send-failed` for one thing only: the agent's own word,
 * answering no request, that a queued message could not be kept (kernel/ilm/set_aside.rs). The
 * agent cannot say which message, so there is no bubble to mark, and saying nothing would lose it
 * in silence. The words are the agent's.
 *
 * Nothing else comes here. This hook once announced every send failure as "Message not sent",
 * and most were frames nobody wrote: heartbeats of a call, receipts, typing marks. A message a
 * person wrote shows its own state, on the message (components/p2p/bubbles/BubbleFooter.tsx).
 *
 * The subscription lives in a hook rather than in `send-failure.ts` because that module decides
 * what is said and how often, and must not also decide how to draw.
 */
import { useEffect } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { toast } from '@/hooks/use-toast';

interface SendFailedEvent {
  cid?: bigint;
  reason: string;
}

export function useSendFailureToasts(): void {
  useEffect((): (() => void) => {
    const unsubscribe: () => void = eventEmitter.on(
      'p2p:send-failed',
      (event: SendFailedEvent): void => {
        toast({
          title: 'Not delivered',
          description: event.reason,
          variant: 'destructive',
        });
      },
    );
    return unsubscribe;
  }, []);
}
