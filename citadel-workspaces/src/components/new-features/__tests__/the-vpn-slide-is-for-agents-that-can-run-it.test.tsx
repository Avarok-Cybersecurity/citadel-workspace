/**
 * The VPN's slide is due only where the agent's greeting says it can run VPN on a computer; an
 * in-page agent, or one built without VPN, is not told. Real: the capability route a follower
 * reads (lib/agent-conversations/capabilities.ts); stood in: the leader's answer.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { VpnSupport } from 'citadel-internal-service-wasm-client';
import { forgetCapabilities, registerCapabilityRoute } from '@/lib/agent-conversations/capabilities';
import type { FeatureReport } from '../feature';
import { VpnAnnounceSource } from '../vpn/VpnAnnounceSource';
import { vpnAnnounceDue } from '@/lib/new-features/vpn-announce';

function agentSays(vpn: VpnSupport | null): void {
  registerCapabilityRoute({ isLeader: () => false, askLeader: async () => ({ supervisesP2p: false, stagesUploads: false, nativePicker: false, takesConsole: false, servesApps: false, notesToSelf: false, linkPreviews: false, readsMachine: false, vpn, noticesHeard: false, appNotices: false }) });
}

function show(): void {
  render(
    <VpnAnnounceSource context={{ resolveCid: async (): Promise<bigint | null> => 1n }}>
      {(report: FeatureReport): JSX.Element => <p data-testid="due">{report.due === 'due' ? `due:${report.slide.name}` : report.due}</p>}
    </VpnAnnounceSource>,
  );
}

beforeEach((): void => { forgetCapabilities(); });

describe("the VPN's slide in What's new", () => {
  it('is due for an agent that can run VPN, even one still waiting for its helper', async () => {
    agentSays('NeedsHelper');
    show();
    await waitFor((): void => expect(screen.getByTestId('due')).toHaveTextContent('due:VPN, through servers you trust'));
  });

  it('is not due for an in-page agent or one built without VPN', async () => {
    agentSays('NoDevice');
    show();
    await waitFor((): void => expect(screen.getByTestId('due')).toHaveTextContent('not-due'));
    expect(vpnAnnounceDue(null)).toBe(false);
    expect(vpnAnnounceDue('Ready')).toBe(true);
    expect(vpnAnnounceDue({ HelperOutdated: { helper: 1, agent: 2 } })).toBe(true);
  });
});
