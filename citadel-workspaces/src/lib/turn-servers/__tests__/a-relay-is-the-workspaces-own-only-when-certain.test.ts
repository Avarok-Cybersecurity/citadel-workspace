/** Which TURN server a relay on the map is: one, by name and address, or none. */
import { describe, expect, it } from 'vitest';
import type { WorkspaceTurnServer } from 'citadel-workspace-client-ts';
import type { GraphNode } from '@/lib/network-path/model';
import { toGraph } from '@/lib/network-path/graph';
import { BRANCH_TURN, OFFICE_TURN } from '@/test/turn-servers-fake';
import { sampleTopology } from '@/test/network-topology-sample';
import { workspaceTurnServerOf } from '../graph-node';
import { turnHost } from '../turn-url';

const relay = (over: Partial<GraphNode>): GraphNode => {
  const sample: GraphNode | undefined = [...toGraph(sampleTopology(1n, 1)).nodes.values()].find((n: GraphNode): boolean => n.kind === 'turn_relay');
  if (sample === undefined) throw new Error('the sample has no TURN relay');
  return { ...sample, label: 'Office TURN', operator: 'workspace_host', address: 'turn.example.org', ...over };
};
const LIST: readonly WorkspaceTurnServer[] = [OFFICE_TURN, BRANCH_TURN];

describe('a relay on the map', () => {
  it('is the workspace server with its name and address', () => {
    expect(workspaceTurnServerOf(relay({}), LIST)).toBe(OFFICE_TURN);
    expect(workspaceTurnServerOf(relay({ address: null }), LIST)).toBe(OFFICE_TURN);
  });

  it('is none when the workspace does not run it, or it is elsewhere, or two would do', () => {
    expect(workspaceTurnServerOf(relay({ operator: 'avarok' }), LIST)).toBeNull();
    expect(workspaceTurnServerOf(relay({ operator: null }), LIST)).toBeNull();
    expect(workspaceTurnServerOf(relay({ address: 'other.example.org' }), LIST)).toBeNull();
    expect(workspaceTurnServerOf(relay({}), [OFFICE_TURN, { ...OFFICE_TURN, id: 'twin' }])).toBeNull();
  });

  it('is told from a namesake by its address', () => {
    const twin: WorkspaceTurnServer = { ...OFFICE_TURN, id: 'twin', urls: ['turn:[2001:db8::7]:3478?transport=udp'] };
    expect(workspaceTurnServerOf(relay({ address: '[2001:DB8::7]' }), [OFFICE_TURN, twin])).toBe(twin);
  });

  it('reads a URL\'s host, bracketed or not', () => {
    expect(turnHost('turns:turn.example.org:5349?transport=tcp')).toBe('turn.example.org');
    expect(turnHost('turn:[2001:db8::7]:3478')).toBe('2001:db8::7');
    expect(turnHost('https://turn.example.org')).toBeNull();
  });
});
