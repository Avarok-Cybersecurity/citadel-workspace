/** The agent's answers about an account's devices, for new-phrase-risk.ts, over a sign-in flow's own `send`. */
import { accountDevices } from '@/lib/device-pairing/account-devices';
import { eventEmitter } from '@/lib/event-emitter';
import type { Send } from '@/lib/sign-in/key-answer';
import type { DevicesAsked } from './new-phrase-risk';

/** The agent answers these from what it holds, asking the server at most once. */
const ANSWER_WITHIN_MS: number = 10_000;

export function devicesAskedOver(send: Send, cid: bigint): DevicesAsked {
  return accountDevices({
    port: { send, listen: (handler: (message: unknown) => void): (() => void) => eventEmitter.on('websocket-message', handler) },
    timeoutMs: ANSWER_WITHIN_MS,
    kindOf: (): 'refused' => 'refused',
  }, cid);
}
