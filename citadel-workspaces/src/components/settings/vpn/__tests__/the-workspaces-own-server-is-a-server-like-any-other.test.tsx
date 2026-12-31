/**
 * The workspace's own server is offered under cid 0 (agent, vpn/other_end.rs), which JavaScript
 * counts as false. It is listed among the workspace's servers, asks the workspace's consent, is
 * chosen, allowed when it came later, and is named while it carries the VPN. Real: the panel, its
 * hook and requests; stood in: the socket (fake-vpn-agent.ts).
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { VpnOfferedServer, VpnSettings, VpnView } from 'citadel-internal-service-wasm-client';
import { MemoryRouter } from 'react-router-dom';
import { VpnPanel } from '../VpnPanel';
import { previewPath, reportedPath } from '@/lib/vpn/path';
import { connectedView, FRANKFURT, offView, UNCHOSEN } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { KNOWN } from './fake-policy-api';
import { acts, fakeVpnAgent, lastSet, signedIn, type Asked } from './fake-vpn-agent';

const OFFICE: VpnOfferedServer = { ...FRANKFURT, cid: 0n, label: 'The office', region: null };
const CHOSEN: VpnSettings = { ...UNCHOSEN, server: { WorkspaceServer: { cid: 0n } } };

const panel = (): void => {
  render(<MemoryRouter><VpnPanel resolveCid={signedIn} workspace="Tidewater Labs" managesNetwork={false} policyApi={KNOWN} hosted={false} graph={null} /></MemoryRouter>);
};

describe("Settings → VPN: the workspace's own server", () => {
  it("asks the workspace's consent when it is chosen and turned on", async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ offered: [OFFICE], workspace_agreed: false, settings: CHOSEN }) });
    panel();
    const vpn: HTMLElement = await screen.findByRole('switch', { name: 'VPN' });
    await waitFor((): void => expect(vpn).not.toBeDisabled());
    fireEvent.click(vpn);
    const dialog: HTMLElement = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText("Use Tidewater Labs's VPN servers?")).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Turn VPN on' }));
    await waitFor((): void => expect(lastSet(asked)).toEqual({ ...CHOSEN, enabled: true }));
    expect(acts(asked)).toEqual(['AgreeWorkspace']);
  });

  it('is allowed by its cid when it was added after the agreement', async () => {
    const asked: Asked = fakeVpnAgent({ holds: offView({ offered: [FRANKFURT, { ...OFFICE, new_since_agreed: true }] }) });
    panel();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow The office' }));
    await waitFor((): void => expect(acts(asked)).toEqual([{ AcknowledgeNewServer: { cid: 0n } }]));
  });

  it('is named in the row while connected, and in both drawings of the path', async () => {
    const view: VpnView = connectedView({ server: 0n });
    fakeVpnAgent({ holds: { ...view, offered: [OFFICE] } });
    panel();
    expect(await screen.findByText(/^Through The office\./)).toBeInTheDocument();
    expect(previewPath([OFFICE], 0n).spoken).toContain('The office');
    expect(reportedPath(null, { shown: 'path', carrier: { kind: 'direct' }, sinceMs: null, rttMs: null, rates: null }, 0n, [OFFICE]).spoken).toBe('You, then The office, then the internet.');
  });
});
