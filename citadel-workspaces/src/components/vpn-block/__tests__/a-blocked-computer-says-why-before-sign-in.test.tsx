/**
 * On the first screen of a computer that an earlier tunnel's kill switch blocks: what is said, and
 * how the block ends. Real: the notice and its requests; stood in: the socket and the agent's greeting.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { VpnBlock, VpnBlockFailureReason } from 'citadel-internal-service-wasm-client';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { VpnBlockNotice } from '../VpnBlockNotice';

// What the greeting said: a build without the VPN flag, as these tests run in, never asks.
const offers: { vpn: string | null } = vi.hoisted((): { vpn: string | null } => ({ vpn: 'Ready' }));
vi.mock('@/lib/vpn/use-agent-vpn', (): object => ({ useAgentVpn: (): string | null => offers.vpn }));

const COMMAND: string = 'citadel-agent --turn-vpn-off';
const NOW: number = Date.UTC(2026, 11, 27, 12);
const blocked: VpnBlock = { cid: 0n, request_id: null, blocked: true, workspace_answered: false, turn_off_command: COMMAND, may_come_back: false };
const open: VpnBlock = { ...blocked, blocked: false, workspace_answered: null };

interface Agent { asked: string[]; holds: VpnBlock; end: VpnBlock | VpnBlockFailureReason | null }

/** The agent: `holds` answers every look, `end` the way "End blocking" is answered; null is silence. */
function agent(holds: VpnBlock, end: Agent['end'] = open): Agent {
  const it: Agent = { asked: [], holds, end };
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string }];
    it.asked.push(variant);
    const said: Agent['end'] = variant === 'GetVpnBlock' ? it.holds : it.end;
    if (said === null) return;
    if (variant === 'EndVpnBlock' && typeof said === 'object') it.holds = said;
    const answer: object = typeof said === 'string'
      ? { VpnBlockFailure: { cid: 0n, request_id: body.request_id, reason: said, turn_off_command: COMMAND } }
      : { VpnBlock: { ...said, request_id: body.request_id } };
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', asTheClientGives(answer)); });
  });
  return it;
}
const pass = (ms: number): Promise<void> => act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });
async function shown(): Promise<void> { render(<VpnBlockNotice />); await pass(10); }
async function pressEnd(ms: number): Promise<void> { fireEvent.click(screen.getByRole('button', { name: 'End blocking' })); await pass(ms); }
const text = (id: string): string | null => screen.queryByTestId(id)?.textContent ?? null;

beforeEach((): void => { vi.useFakeTimers({ now: NOW }); offers.vpn = 'Ready'; });
afterEach((): void => { vi.useRealTimers(); });

describe('a computer that is blocked with nobody signed in', () => {
  it('says why, that the workspace does not answer, that no time ends it and both ways to end it', async () => {
    agent(blocked);
    await shown();
    expect(text('vpn-block-notice')).toContain('The VPN is blocking traffic on this computer');
    expect(text('vpn-block-unanswered')).toContain('has not answered');
    expect(text('vpn-block-notice')).toContain('keeps the traffic meant for it blocked until it is back or you end it.');
    // Which traffic is not known here: only some networks may go through the VPN.
    expect(text('vpn-block-notice')).not.toMatch(/internet/i);
    expect(text('vpn-block-notice')).not.toMatch(/by itself|minute|hour/);
    expect(text('vpn-block-way-out')).toContain(COMMAND);
    expect(screen.getByRole('button', { name: 'End blocking' })).toBeEnabled();
  });

  it('goes when the block does, and claims nothing', async () => {
    const it_: Agent = agent(blocked);
    await shown();
    it_.holds = open;
    await pass(5_000);
    expect(screen.queryByTestId('vpn-block-notice')).toBeNull();
    expect(screen.queryByTestId('vpn-block-ended')).toBeNull();
  });

  it.each<[string, VpnBlock, string]>([
    ['saved', open, 'Blocking has ended and the VPN is off.'],
    ['not saved', { ...open, may_come_back: true }, "VPN is off, but that couldn't be saved. It may turn on again after a restart."],
  ])('ended from the page, %s', async (_name: string, end: VpnBlock, said: string) => {
    agent(blocked, end);
    await shown();
    await pressEnd(10);
    expect(text('vpn-block-ended')).toBe(said);
    expect(screen.queryByTestId('vpn-block-notice')).toBeNull();
  });

  it('a page that may not end it says so in place of the button, with the way out', async () => {
    agent(blocked, 'UserNotChecked');
    await shown();
    await pressEnd(10);
    expect(text('vpn-block-failed')).toContain('so blocking stays on.');
    expect(screen.queryByRole('button')).toBeNull();
    expect(text('vpn-block-way-out')).toContain(COMMAND);
  });

  it('no answer to it is never taken for ended', async () => {
    agent(blocked, null);
    await shown();
    await pressEnd(29_000);
    expect(screen.getByRole('button', { name: 'Ending…' })).toBeDisabled();
    await pass(1_500);
    expect(text('vpn-block-failed')).toBe('Citadel did not answer, so blocking may still be on.');
    expect(screen.queryByTestId('vpn-block-ended')).toBeNull();
  });

  it('an agent without VPN is asked nothing', async () => {
    offers.vpn = null;
    const it_: Agent = agent(blocked);
    await shown();
    await pass(12_000);
    expect(it_.asked).toEqual([]);
    expect(screen.queryByTestId('vpn-block-notice')).toBeNull();
  });
});
