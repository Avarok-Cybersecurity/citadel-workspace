/**
 * Turning the VPN off can take the agent longer than any other change. A turn-off nobody answered
 * says neither on nor off: the switch is not put back, no failure is claimed, and the agent is asked
 * what it holds. Real: the panel, its hook and requests; stood in: the socket.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { VpnView } from 'citadel-internal-service-wasm-client';
import { MemoryRouter } from 'react-router-dom';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { connectedView, offView } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { signedIn } from './fake-vpn-agent';

const pass = (ms: number): Promise<void> => act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });
afterEach((): void => { vi.useRealTimers(); });

/** Turned off after `takes` ms, and answered then; null: turned off, and the answer is lost. */
function slowAgent(off: VpnView, takes: number | null): void {
  let held: VpnView = connectedView();
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string }];
    const answer = (): void => { eventEmitter.emit('websocket-message', asTheClientGives({ VpnSettings: { ...held, request_id: body.request_id } })); };
    if (variant === 'SetVpnSettings' && takes === null) held = off;
    else if (variant === 'SetVpnSettings') setTimeout((): void => { held = off; answer(); }, takes ?? 0);
    else queueMicrotask(answer);
  });
}
async function turnOff(): Promise<HTMLElement> {
  vi.useFakeTimers();
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
  await pass(50);
  const toggle: HTMLElement = screen.getByRole('switch', { name: 'VPN' });
  expect(toggle).toBeChecked();
  fireEvent.click(toggle);
  return toggle;
}

describe('a turn-off that takes long', () => {
  it('is waited for, and never shows on', async () => {
    slowAgent({ ...offView(), may_come_back: true }, 20_000);
    const toggle: HTMLElement = await turnOff();
    for (let s: number = 0; s < 21; s += 1) { await pass(1_000); expect(toggle).not.toBeChecked(); }
    expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Off');
    expect(screen.getByTestId('vpn-may-come-back')).toHaveTextContent('may turn on again after a restart');
  });

  it('without an answer in time, the agent is asked and its word is shown', async () => {
    slowAgent(offView(), null);
    const toggle: HTMLElement = await turnOff();
    for (let s: number = 0; s < 32; s += 1) { await pass(1_000); expect(toggle).not.toBeChecked(); }
    expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Off');
  });
});
