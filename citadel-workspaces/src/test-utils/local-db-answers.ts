/**
 * Answers the LocalDB requests the peer-registration store sends through
 * `websocketService.sendMessage`, as the agent would, on the next tick.
 *
 * The store reads an account's key before its first write to it
 * (peer-registration-store/read-before-write.ts). A test whose socket fake
 * accepts that read and never answers it waits out the 5s LocalDB timeout, so
 * fakes call this from `sendMessage` instead.
 *
 * - `empty`: an agent with nothing stored. Reads report "Key not found", which
 *   counts as read, and writes succeed.
 * - `unreadable`: reads fail the way a timeout does, so every write stays
 *   refused. For tests about what happens when storage cannot be used.
 */
import { eventEmitter } from '@/lib/event-emitter';

export type LocalDBAgent = 'empty' | 'unreadable';

/** Returns whether `message` was a LocalDB request (and so has been answered). */
export function answerLocalDB(message: Record<string, unknown>, agent: LocalDBAgent): boolean {
  const reply = (answer: Record<string, unknown>): void => {
    setTimeout((): void => { eventEmitter.emit('websocket-message', answer); }, 0);
  };
  if ('LocalDBGetKV' in message) {
    const { request_id } = message.LocalDBGetKV as { request_id: string };
    reply({ LocalDBGetKVFailure: { request_id, message: agent === 'empty' ? 'Key not found' : 'LocalDB request timed out' } });
    return true;
  }
  if ('LocalDBSetKV' in message) {
    const { request_id } = message.LocalDBSetKV as { request_id: string };
    reply({ LocalDBSetKVSuccess: { request_id } });
    return true;
  }
  return false;
}
