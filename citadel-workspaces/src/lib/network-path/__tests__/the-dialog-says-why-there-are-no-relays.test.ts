/**
 * Live, agent 0.15.30: a call on a direct path listed no relay, and the dialog said nothing about
 * why. It now says, from the session's last relay lookup, whether relays were never asked for,
 * none are configured, the workspace refused, or the list could not be fetched, and when.
 */
import { describe, expect, it } from 'vitest';
import { toGraph } from '../graph';
import type { TopologyGraph } from '../model';
import { ago, listsRelays, relayAvailability, type RelayAvailability } from '../relay-availability';
import type { RelayLookup } from '@/lib/ice-servers/relay-lookups';
import { sampleDirectCallTopology } from '@/test/network-topology-sample-direct';
import { sampleTopology } from '@/test/network-topology-sample';

const NOW_MS: number = 1_700_000_000_000;
const NO_RELAYS: TopologyGraph = toGraph(sampleDirectCallTopology(1n, 0));
const WITH_RELAYS: TopologyGraph = toGraph(sampleTopology(1n, 0));
const text = (graph: TopologyGraph, lookup: RelayLookup | null): string | null => relayAvailability(graph, lookup, NOW_MS)?.text ?? null;

describe('the dialog says why there are no relays', () => {
  it('knows which sample lists relays', () => {
    expect([listsRelays(NO_RELAYS), listsRelays(WITH_RELAYS)]).toEqual([false, true]);
  });

  it('a lookup that timed out a minute ago', () => {
    const lookup: RelayLookup = { kind: 'unreachable', cause: 'timed_out', reason: 'request failed: GetIceServers: no answer within 15000ms', atMs: NOW_MS - 60_000 };
    expect(text(NO_RELAYS, lookup)).toBe('Relays unavailable: relay list could not be fetched (timed out 60 s ago)');
  });

  it('a lookup that broke otherwise, with its reason', () => {
    const lookup: RelayLookup = { kind: 'unreachable', cause: 'error', reason: 'the relay lookup did not load', atMs: NOW_MS - 5_000 };
    expect(text(NO_RELAYS, lookup)).toBe('Relays unavailable: relay list could not be fetched (the relay lookup did not load, 5 s ago)');
  });

  it('none configured, and a refusal, each with the workspace\'s words', () => {
    expect(text(NO_RELAYS, { kind: 'not_configured', reason: 'no relay configured', atMs: NOW_MS - 180_000 }))
      .toBe('Relays unavailable: none configured for this workspace (no relay configured, 3 min ago)');
    expect(text(NO_RELAYS, { kind: 'refused', reason: 'not a member', atMs: NOW_MS }))
      .toBe('Relays unavailable: the workspace refused the request (not a member, 0 s ago)');
  });

  it('not answered yet: the dialog is asking', () => {
    expect(text(NO_RELAYS, null)).toBe('Relays unavailable: none listed yet. Asking the workspace for this session\'s relays…');
  });

  it('given, but the agent lists none', () => {
    expect(text(NO_RELAYS, { kind: 'given', count: 2, atMs: NOW_MS - 30_000 })).toBe('Relays unavailable: the workspace gave 2 relays 30 s ago, but the agent lists none.');
    expect(text(NO_RELAYS, { kind: 'given', count: 0, atMs: NOW_MS })).toBe('Relays unavailable: the workspace sent an empty relay list (0 s ago)');
  });

  it('says nothing when relays are listed and the last lookup gave them', () => {
    expect(relayAvailability(WITH_RELAYS, { kind: 'given', count: 2, atMs: NOW_MS }, NOW_MS)).toBeNull();
    expect(relayAvailability(WITH_RELAYS, null, NOW_MS)).toBeNull();
  });

  it('says the last lookup failed even while the agent keeps earlier relays', () => {
    const a: RelayAvailability | null = relayAvailability(WITH_RELAYS, { kind: 'unreachable', cause: 'connection_lost', reason: 'lost', atMs: NOW_MS - 2_000 }, NOW_MS);
    expect(a).toEqual({ tone: 'stale', text: 'Last relay lookup failed: relay list could not be fetched (the connection to the agent was lost 2 s ago). The agent keeps the relays it was given.' });
  });

  it('counts time in seconds, then minutes, then hours', () => {
    expect([ago(NOW_MS - 89_000, NOW_MS), ago(NOW_MS - 600_000, NOW_MS), ago(NOW_MS - 3 * 3_600_000, NOW_MS)]).toEqual(['89 s ago', '10 min ago', '3 h ago']);
  });
});
