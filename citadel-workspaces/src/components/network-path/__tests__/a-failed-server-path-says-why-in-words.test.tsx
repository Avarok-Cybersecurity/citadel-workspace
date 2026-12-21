/**
 * A WebTransport path to the workspace that failed says why in words: the agent's probe stage
 * becomes a sentence, and its own reason (a TLS error, a timeout) waits behind "Details". Held to the
 * agent's `ProbeStage` enum, so a new stage fails here until it has words.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ServerPathsSection } from '../panel/ServerPathsSection';
import { toGraph } from '@/lib/network-path/graph';
import { PROBE_STAGE_COPY, serverPathFailure } from '@/lib/network-path/copy';
import type { WireNode, WireTopology } from '@/lib/network-path/wire';
import { sampleTopologyWithWebTransport } from '@/test/network-topology-sample-wt';

afterEach(cleanup);

const MEASURE_RS: string = resolve(dirname(fileURLToPath(import.meta.url)),
  '../../../../../citadel-internal-service/citadel-internal-service/src/kernel/web_transport/measure.rs');
const REASON: string = 'tls handshake eof';

function stages(): string[] {
  const body: string | undefined = /pub enum ProbeStage \{([\s\S]*?)\n\}/.exec(readFileSync(MEASURE_RS, 'utf8'))?.[1];
  if (body === undefined) throw new Error('no ProbeStage in measure.rs');
  return [...body.matchAll(/^\s{4}([A-Z]\w*)\s*,/gm)].map((m: RegExpMatchArray): string => m[1]);
}

/** The sample with its failed WebTransport hops carrying `failure`, as the agent's standby writes it. */
function failedWith(failure: string): WireTopology {
  const t: WireTopology = sampleTopologyWithWebTransport(1n, 0, 'unreachable');
  const carrying = (n: WireNode): WireNode => ({
    ...n,
    outbound_edges: n.outbound_edges.map((e) => (e.edge_attributes.state === 'failed' && e.edge_attributes.path_kind === 'c2s'
      ? { ...e, edge_attributes: { ...e.edge_attributes, failure } } : e)),
  });
  return { ...t, my_node: carrying(t.my_node), nodes: t.nodes.map(carrying) };
}

function failedRow(failure: string): HTMLElement {
  render(<ServerPathsSection graph={toGraph(failedWith(failure))} />);
  const row: HTMLElement | undefined = screen.getAllByTestId('np-server-path').find((r) => r.dataset.status === 'failed');
  if (row === undefined) throw new Error('no failed server path');
  return row;
}

describe('a failed server path', () => {
  it('has words for every probe stage the agent names', () => {
    const names: string[] = stages();
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n: string): boolean => PROBE_STAGE_COPY[n] === undefined)).toEqual([]);
  });

  it.each(Object.entries(PROBE_STAGE_COPY))('says %s in words, with the reason only behind Details', (stage: string, words: string) => {
    const row: HTMLElement = failedRow(`${stage}: ${REASON}`);
    const headline: string = within(row).getByTestId('np-server-figures').textContent ?? '';
    expect(headline).toBe(`No connection: ${words}`);
    expect(headline).not.toContain(stage);
    expect(headline).not.toContain(REASON);
    const details: HTMLElement = within(row).getByTestId('np-server-failure-details');
    const reason: HTMLElement = within(details).getByText(REASON);
    expect(reason).not.toBeVisible();
    fireEvent.click(within(details).getByText('Details'));
    expect(reason).toBeVisible();
  });

  it('keeps a string it cannot read out of the headline too', () => {
    expect(serverPathFailure('something unexpected')).toEqual({ line: 'No connection', details: 'something unexpected' });
    expect(serverPathFailure('Later: a stage not yet known')).toEqual({ line: 'No connection', details: 'Later: a stage not yet known' });
    expect(serverPathFailure(null)).toEqual({ line: 'No connection', details: null });
  });
});
