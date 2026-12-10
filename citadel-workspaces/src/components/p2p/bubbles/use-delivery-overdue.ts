import type { PaneMessage } from '@/lib/chat/transport/chat-transport';
import { overdueAt } from '@/lib/chat/transport/delivery-wait';
import { useClockPast } from '@/hooks/use-clock-past';
import { isDirect } from './MessageStatusDetails';

/** True once a direct message is still `sent` past its receipt's due time (delivery-wait.ts). */
export function useDeliveryOverdue(message: PaneMessage): boolean {
  return useClockPast(isDirect(message) ? overdueAt(message.status, message.timestamp) : null);
}
