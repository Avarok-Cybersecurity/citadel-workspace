/**
 * `OpenUpgradeCheckout` sends the plan the admin chose and resolves with what the SERVER answered
 * for this session; a refusal (a member without EditWorkspaceConfig, no billing host) rejects with
 * the server's reason.
 *
 * Doubled: the send (the wire) and the inbound event, as every write-gate test here does; the
 * request shape, the gate and the parsing are the production ones.
 */
import { describe, expect, it, vi } from 'vitest';
import { eventEmitter } from '@/lib/event-emitter';
import type { UpgradePlan, WorkspaceProtocolRequest } from 'citadel-workspace-client-ts';
import { openUpgradeCheckout, parseUpgradeCheckoutAnswer } from '../upgrade-checkout';
import type { ProtocolSender } from '../workspace-operations';

type Sender = ProtocolSender & { sent: WorkspaceProtocolRequest[] };

const CHECKOUT: string = 'https://checkout.stripe.com/c/pay/cs_test_fixture';
const PLAN: UpgradePlan = { tier: 'team', interval: 'month', seats: 3, storage_blocks: 0, link_packs: 1, chat_document_packs: 0 };

function sender(answers: unknown[]): Sender {
  const sent: WorkspaceProtocolRequest[] = [];
  return {
    sent,
    currentCid: 7n,
    sendProtocolRequest: vi.fn(async (request: WorkspaceProtocolRequest): Promise<void> => {
      sent.push(request);
      for (const response of answers) setTimeout(() => eventEmitter.emit('workspace:raw-response', response), 0);
    }),
  };
}

describe('OpenUpgradeCheckout', () => {
  it('sends the chosen plan and resolves with the opened Checkout', async () => {
    const s: Sender = sender([{ UpgradeCheckout: { Opened: { checkout_url: CHECKOUT } } }]);
    expect(await openUpgradeCheckout(s, PLAN)).toEqual({ Opened: { checkout_url: CHECKOUT } });
    expect(s.sent).toEqual([{ OpenUpgradeCheckout: { plan: PLAN } }]);
  });

  it('resolves with a workspace that is not Free', async () => {
    expect(await openUpgradeCheckout(sender([{ UpgradeCheckout: 'NotFree' }]), PLAN)).toBe('NotFree');
  });

  it("a member who may not change the plan is refused with the server's reason", async () => {
    const s: Sender = sender([{ Error: "Permission denied: EditWorkspaceConfig is required to manage this workspace's plan" }]);
    await expect(openUpgradeCheckout(s, PLAN)).rejects.toThrow('EditWorkspaceConfig');
  });

  it('reads only the answer shapes the server sends', () => {
    expect(parseUpgradeCheckoutAnswer('Completing')).toBe('Completing');
    expect(parseUpgradeCheckoutAnswer({ Refused: { reason: 'x' } })).toEqual({ Refused: { reason: 'x' } });
    expect(parseUpgradeCheckoutAnswer({ Unavailable: { reason: 'y' } })).toEqual({ Unavailable: { reason: 'y' } });
    expect(parseUpgradeCheckoutAnswer({ Opened: { checkout_url: 5 } })).toBeNull();
    expect(parseUpgradeCheckoutAnswer('Opened')).toBeNull();
    expect(parseUpgradeCheckoutAnswer(null)).toBeNull();
  });
});
