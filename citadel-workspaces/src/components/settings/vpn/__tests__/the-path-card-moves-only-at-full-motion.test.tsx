/**
 * The live path card: the text equivalent is always in the page, the volunteer relay wears its
 * ribbon, and dashes flow only at the Full motion tier (the OS's reduced motion and Lite draw it still).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { render, screen, type RenderResult } from '@testing-library/react';
import type { VpnView } from 'citadel-internal-service-wasm-client';
import type { TopologyGraph } from '@/lib/network-path/model';
import { toGraph } from '@/lib/network-path/graph';
import { SAMPLE_CIDS, sampleTopology } from '@/test/network-topology-sample';
import { connectedView, offView } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { livePath, type LivePath } from '@/lib/vpn/live';
import { reported, withLive } from '@/lib/vpn/__tests__/live-path-fixtures';
import { LITE_MOTION_CLASS } from '@/lib/motion-state';
import { VpnPathCard } from '../VpnPathCard';

const graph: TopologyGraph = toGraph(sampleTopology(1n, 0));
const view: VpnView = connectedView({ server: SAMPLE_CIDS.priya });
const path: LivePath = livePath(withLive(view, reported({ Contact: { cid: SAMPLE_CIDS.jordan } }, Date.now())).status, true);
const withServer: VpnView = { ...view, offered: [{ cid: SAMPLE_CIDS.priya, label: 'Lisbon', region: null, source: 'Workspace' as const, records: 'Counts' as const, states: { on: false, days: 30 }, records_due: null, online: true, agreed: false, new_since_agreed: false }] };
afterEach((): void => { document.documentElement.className = ''; });

describe('the live path card', () => {
  it('says the whole path in words, always in the page, and shows the rates', () => {
    render(<VpnPathCard view={withServer} graph={graph} path={path} />);
    expect(screen.getByTestId('vpn-path-spoken')).toHaveTextContent('You, then Jordan (volunteer) as relay, then Lisbon, then the internet.');
    expect(screen.getByTestId('vpn-rates')).toHaveTextContent('↑ 1.2 Mbit/s ↓ 18.4 Mbit/s');
    expect(screen.getByTestId('vpn-volunteer-ribbon')).toHaveTextContent('VOLUNTEER');
  });

  it('flows at Full motion and stands still at Lite', () => {
    document.documentElement.className = '';
    const { container, unmount } = render(<VpnPathCard view={withServer} graph={graph} path={path} />);
    const flowingAtFull: number = container.querySelectorAll('.vpn-link.flowing').length;
    unmount();
    document.documentElement.className = LITE_MOTION_CLASS;
    const still: RenderResult = render(<VpnPathCard view={withServer} graph={graph} path={path} />);
    expect(flowingAtFull).toBeGreaterThan(0);
    expect(still.container.querySelectorAll('.vpn-link.flowing')).toHaveLength(0);
  });

  it('while off draws candidates that never move', () => {
    document.documentElement.className = '';
    const { container } = render(<VpnPathCard view={offView()} graph={graph} path={{ shown: 'preview' }} />);
    expect(container.querySelectorAll('.vpn-link.flowing')).toHaveLength(0);
    expect(container.querySelectorAll('[data-quality="candidate"]').length).toBeGreaterThan(0);
  });
});
