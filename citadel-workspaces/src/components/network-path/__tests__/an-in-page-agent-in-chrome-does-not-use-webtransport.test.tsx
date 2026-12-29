/**
 * Browsers' WebTransport is post-quantum only, and Chromium offers no post-quantum group on it, so
 * an in-page agent in Chrome or Edge stays on WebSocket by design. Its relay's edge, the tooltip and
 * the connection section say "Not used in this browser" and why, never "Unreachable" with a fault.
 * An installed agent in the same browser, and an in-page one in Safari or Firefox, are unchanged.
 * The production components; the two facts are the stores they read (agentMode, browserWebTransport).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import { TopologyNodeCard, type TopologyFlowNode } from '../graph/TopologyNodeCard';
import { GraphTooltip } from '../graph/GraphTooltip';
import { ServerPathsSection } from '../panel/ServerPathsSection';
import { PathLegend } from '../panel/PathLegend';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { BrowserWebTransport } from '@/lib/network-path/browser-webtransport';
import { browserWebTransport } from '@/lib/network-path/browser-webtransport-device';
import { toGraph } from '@/lib/network-path/graph';
import type { GraphNode, TopologyGraph, WebTransportState } from '@/lib/network-path/model';
import { sampleTopologyWithWebTransport, WT_RELAY_LABEL } from '@/test/network-topology-sample-wt';

const WHY: string = 'Chrome and Edge cannot yet make a post-quantum WebTransport connection; Citadel uses WebSocket instead.';
const BROWSER_AT_START: BrowserWebTransport = browserWebTransport.get();

afterEach((): void => { cleanup(); agentMode.set('undecided'); browserWebTransport.set(BROWSER_AT_START); });

const here = (mode: AgentMode, browser: BrowserWebTransport): void => { agentMode.set(mode); browserWebTransport.set(browser); };
const graphIn = (state: WebTransportState): TopologyGraph => toGraph(sampleTopologyWithWebTransport(1n, 0, state));
const relayIn = (g: TopologyGraph): GraphNode => [...g.nodes.values()].find((n) => n.label === WT_RELAY_LABEL) as GraphNode;

function badge(node: GraphNode): HTMLElement {
  const props: NodeProps<TopologyFlowNode> = {
    id: node.id, type: 'topology', data: { node, onPath: false, dimmed: false, chosen: false, phone: false },
    selected: false, dragging: false, draggable: false, selectable: false, deletable: false, isConnectable: false,
    zIndex: 0, positionAbsoluteX: 0, positionAbsoluteY: 0,
  };
  return within(render(<ReactFlowProvider><TopologyNodeCard {...props} /></ReactFlowProvider>).container).getByTestId('np-wt-badge');
}

const wtRow = (): HTMLElement => screen.getAllByTestId('np-server-path').find((r) => r.dataset.transport === 'web_transport') as HTMLElement;

describe('an in-page agent in Chrome or Edge', () => {
  it.each(['unreachable', 'probing'] as const)("shows a relay's %s edge as not used in this browser, with why", (state) => {
    here('worker', 'refused');
    const b: HTMLElement = badge(relayIn(graphIn(state)));
    expect(b.textContent).toBe('WT · Not used in this browser');
    expect(b.dataset.state).toBe('not_in_browser');
    expect(b.getAttribute('aria-label')).toBe(`WebTransport: Not used in this browser. ${WHY}`);
  });

  it('still says In use if the edge ever carries the connection', () => {
    here('worker', 'refused');
    expect(badge(relayIn(graphIn('active'))).textContent).toBe('WT · In use');
  });

  it('says it in the tooltip, with why', () => {
    here('worker', 'refused');
    const g: TopologyGraph = graphIn('unreachable');
    render(<GraphTooltip graph={g} tip={{ target: { kind: 'node', id: relayIn(g).id }, x: 100, y: 100, pinned: true }} detoured={false} width={600} height={400} />);
    expect(screen.getByTestId('np-tip-wt').textContent).toBe('Not used in this browser');
    expect(screen.getByTestId('np-tip-wt-why').textContent).toBe(WHY);
  });

  it('lists the WebTransport path as not used, with why and no failure', () => {
    here('worker', 'refused');
    render(<ServerPathsSection graph={graphIn('unreachable')} />);
    const row: HTMLElement = wtRow();
    expect(row.dataset.status).toBe('not_in_browser');
    expect(row.textContent).toContain('Not used in this browser');
    expect(within(row).getByTestId('np-server-not-in-browser').textContent).toBe(WHY);
    expect(row.textContent).not.toMatch(/Unreachable|No connection|could not be reached/);
  });

  it('is explained in the legend', () => {
    render(<PathLegend />);
    expect(screen.getByTestId('np-legend-wt').textContent).toContain(`Not used in this browser = ${WHY}`);
  });
});

describe('everywhere else, an unreachable edge is still a fault', () => {
  it.each([
    ['an installed agent in Chrome', 'loopback', 'refused'],
    ['an in-page agent in Safari or Firefox', 'worker', 'post-quantum'],
    ['a follower tab, not yet told its agent', 'undecided', 'refused'],
  ] as const)('%s', (_who, mode, browser) => {
    here(mode, browser);
    expect(badge(relayIn(graphIn('unreachable'))).textContent).toBe('WT · Unreachable');
    cleanup();
    render(<ServerPathsSection graph={graphIn('unreachable')} />);
    expect(wtRow().dataset.status).toBe('failed');
    expect(screen.queryByTestId('np-server-not-in-browser')).toBeNull();
  });
});
