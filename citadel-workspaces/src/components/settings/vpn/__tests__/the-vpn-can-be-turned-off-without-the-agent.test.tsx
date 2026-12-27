/**
 * While the internet is blocked, the row names the way to turn the VPN off without the agent, where
 * the agent reports one for this system; and an agent that went silent is started again with the
 * settings already chosen. Real: the panel, its hook and requests; stood in: the socket.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VpnState, VpnView } from 'citadel-internal-service-wasm-client';
import { MemoryRouter } from 'react-router-dom';
import { connectedView, UNCHOSEN } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { VpnPanel } from '../VpnPanel';
import { KNOWN } from './fake-policy-api';
import { fakeVpnAgent, lastSet, signedIn, type Asked } from './fake-vpn-agent';

const COMMAND: string = 'citadel-agent --turn-vpn-off';
const blocked: VpnView = connectedView({ state: 'Blocked' });

async function open(holds: VpnView): Promise<Asked> {
  const asked: Asked = fakeVpnAgent({ holds });
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
  await screen.findByTestId('vpn-switch-row');
  return asked;
}
const way = (): HTMLElement | null => screen.queryByTestId('vpn-off-without-agent');

/** An agent from before the field leaves it out. */
function older(view: VpnView): VpnView {
  const left: VpnView = { ...view };
  Reflect.deleteProperty(left, 'turn_off_command');
  return left;
}

describe('turning the VPN off without the agent', () => {
  it.each<[string, VpnState]>([['until it reconnects', 'Blocked'], ['until it is turned off', { Stopped: 'ExitStopped' }]])(
    'blocked %s: one sentence, with the command the agent reports', async (_name: string, state: VpnState) => {
      await open({ ...connectedView({ state, blocking: true }), turn_off_command: COMMAND });
      expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Blocked');
      expect(way()?.textContent).toBe('If Citadel does not respond, search your apps for "Turn off Citadel VPN", or run citadel-agent --turn-vpn-off in a terminal.');
      expect(way()?.querySelector('code')?.textContent).toBe(COMMAND);
    });

  it.each<[string, VpnView]>([
    ['a system without the command', { ...blocked, turn_off_command: null }],
    ['an older agent', older(blocked)],
    ['nothing is blocked', { ...connectedView(), turn_off_command: COMMAND }],
  ])('%s: not said', async (_name: string, view: VpnView) => {
    await open(view);
    expect(screen.getByTestId('vpn-pill')).toBeInTheDocument();
    expect(way()).toBeNull();
  });
});

describe('the agent went silent', () => {
  const silent: VpnState = { Stopped: 'AgentSilent' };
  const networks: VpnView['settings'] = { ...UNCHOSEN, enabled: true, send_through: { OnlyNetworks: [{ addr: '10.0.0.0', prefix: 8 }] } };

  it('the switch stays on, and Try again sends the same settings', async () => {
    const asked: Asked = await open({ ...connectedView({ state: silent }), settings: networks });
    expect(screen.getByRole('switch', { name: 'VPN' })).toBeChecked();
    expect(screen.getByTestId('vpn-pill')).toHaveTextContent('Stopped');
    expect(screen.getByTestId('vpn-sentence')).toHaveTextContent('Traffic for the networks you chose leaves without the VPN.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor((): void => expect(lastSet(asked)).toEqual(networks));
  });

  it('Turn VPN off turns it off', async () => {
    const asked: Asked = await open(connectedView({ state: silent }));
    fireEvent.click(screen.getByRole('button', { name: 'Turn VPN off' }));
    await waitFor((): void => expect(lastSet(asked)?.enabled).toBe(false));
  });
});
