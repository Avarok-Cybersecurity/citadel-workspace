/**
 * "Allow…" is answered once an administrator has typed a password; every other VPN request is
 * answered from what the agent holds. Real: the request and its clock; stood in: the socket.
 */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { VpnAction } from 'citadel-internal-service-wasm-client';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { actVpn } from '../requests';

beforeEach((): void => { vi.useFakeTimers(); });
afterEach((): void => { vi.useRealTimers(); });

/** Whether an unanswered `action` has been given up after `ms`. */
async function givenUp(action: VpnAction, ms: number): Promise<boolean> {
  registerConversationSender(async (): Promise<void> => undefined);
  let over: boolean = false;
  actVpn(1n, action).catch((): void => { over = true; });
  await vi.advanceTimersByTimeAsync(ms);
  return over;
}

it('the prompt has five minutes, any other action ten seconds', async () => {
  expect(await givenUp('PrepareHelper', 299_000)).toBe(false);
  expect(await givenUp('PrepareHelper', 301_000)).toBe(true);
  expect(await givenUp('Resume', 9_000)).toBe(false);
  expect(await givenUp('Resume', 11_000)).toBe(true);
});
