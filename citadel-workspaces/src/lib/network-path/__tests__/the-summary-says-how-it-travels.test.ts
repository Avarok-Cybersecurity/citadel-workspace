import { describe, expect, it } from 'vitest';
import { toGraph } from '../graph';
import { routesTo } from '../paths';
import { changeNotice, summaryLine } from '../summary';
import { throughput, updatedAgo } from '../copy';
import { DOWN, sampleLinks, sampleTopology, SAMPLE_CIDS, type Link } from '@/test/network-topology-sample';
import type { PathCategory } from '../model';
import type { PathOption } from '../paths';

const route = (category: PathCategory, links?: Link[]): PathOption => {
  const found: PathOption | undefined = routesTo(toGraph(sampleTopology(1n, 0, links)), SAMPLE_CIDS.sam).find((p) => p.category === category);
  if (found === undefined) throw new Error(`no ${category} route in the sample`);
  return found;
};

describe('summaryLine', () => {
  it('names the relay as a Transformer with its region, the last transport and the round trip', () => {
    expect(summaryLine('media', 'Sam', route('owned_relay'))).toBe('Video/Audio media · You → Sam: via Avarok relay 1 (Transformer, EU-West) · TURN-UDP · 84 ms · encrypted end to end · relay sees only ciphertext');
  });

  // The agent sends every relay as `turn_relay` and names its region only when the relay's config
  // gave one (inventory.json, or the admin): the summary shows that region, and nothing in its place.
  it("gives a relay the agent reports as turn_relay the region it reports, and none it did not", () => {
    const owned: PathOption = route('owned_relay');
    const as = (label: string, region: string | null): PathOption => ({ ...owned, via: owned.via.map((n) => ({ ...n, kind: 'turn_relay', label, region })) });
    expect(summaryLine('media', 'Sam', as('Avarok relay 1', 'US East'))).toContain('via Avarok relay 1 (US East) ·');
    expect(summaryLine('media', 'Sam', as('Cloudflare (nearest)', null))).toContain('via Cloudflare (nearest) ·');
  });

  it('says direct, with no relay in the path', () => {
    expect(summaryLine('messaging', 'Sam', route('direct'))).toBe('Messaging · You → Sam: direct · UDP (hole-punched) · 41 ms · encrypted end to end · no relay in the path');
  });

  it('says the server sees only ciphertext on a server relay, and never gives a failed path a round trip', () => {
    expect(summaryLine('messaging', 'Sam', route('server_relay'))).toContain('server sees only ciphertext');
    const links: Link[] = sampleLinks().map((l): Link => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], DOWN, { ...l[3], state: 'failed' }] : l));
    const down: string = summaryLine('messaging', 'Sam', route('direct', links));
    expect(down).toContain('no connection');
    expect(down).not.toMatch(/\d ms/);
  });

  it('says a round trip nobody measured is not measured, not 0 ms', () => {
    const links: Link[] = sampleLinks().map((l): Link => (l[0] === 'me' && l[1] === 'sam' ? [l[0], l[1], { ...l[2], rtt_ms: null }, l[3]] : l));
    expect(summaryLine('messaging', 'Sam', route('direct', links))).toContain('not measured yet');
  });
});

describe('notices and words', () => {
  it('announces only a change of kind', () => {
    expect(changeNotice('messaging', 'direct', 'volunteer')).toBe('Messaging: Direct → Volunteer');
    expect(changeNotice('media', 'owned_relay', null)).toBe('Video/Audio media: Our relays (VPS) → none');
    expect(changeNotice('media', 'owned_relay', 'owned_relay')).toBeNull();
  });

  it('words throughput and the age of a snapshot', () => {
    expect([throughput(800), throughput(1500), throughput(24000), throughput(null)]).toEqual(['800 kbps', '1.5 Mbps', '24 Mbps', null]);
    expect(updatedAgo(10_000, 11_000)).toBe('Updated just now');
    expect(updatedAgo(10_000, 14_400)).toBe('Updated 4 s ago');
  });
});
