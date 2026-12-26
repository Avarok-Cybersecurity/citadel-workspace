import { describe, expect, it } from 'vitest';
import { createAgentTransport, createInPageAgent, type InPageAgent, type InPageAgentSettings } from 'citadel-internal-service-wasm-client';
import { AGENT_DIRECT_PATH, AGENT_STUN_SERVERS } from '@/lib/agent-download';
import type { InPageAgentSource } from '../lane-seams';
import { IN_PAGE_AGENT, MIRROR_INSTALLED_AGENT_EVERY_MS, directPathPolicy, inPageAgentSettings, inPageAgentSource, stunTriple } from '../in-page-agent';

// Never called: these tests construct the transport, not the worker or a peer connection.
const host: NonNullable<InPageAgentSettings['rtcPageHost']> = {
  createPeerConnection: () => { throw new Error('no peer connection in a unit test'); },
  createMessageChannel: () => { throw new Error('no message channel in a unit test'); },
};
const neverStarted = (): never => { throw new Error('the worker is started by connect, not by construction'); };
// A browser that keeps neither store (node has no OPFS): the agent runs in memory.
const noStores: InPageAgentSettings['browser'] = { storage: {}, indexedDb: undefined };
// No network changes: these tests construct the agent, and nothing subscribes until it starts.
const quiet: InPageAgentSettings['networkSignals'] = { subscribe: (): (() => void) => (): void => undefined };

describe('the in-page agent a phone runs', () => {
  it('uses the installed agent’s STUN servers, read from the one list both use', () => {
    expect(IN_PAGE_AGENT.stunServers.join(',')).toBe(AGENT_STUN_SERVERS);
  });

  it('demands a valid server certificate', () => {
    expect(IN_PAGE_AGENT.serverCertificate).toBe('required');
  });

  it('trusts and drops a direct route by the installed agent’s policy, read from the one string both use', () => {
    expect(IN_PAGE_AGENT.directPathPolicy).toEqual(directPathPolicy(AGENT_DIRECT_PATH));
  });

  it('mirrors the installed agent more often than its lease lapses', () => {
    expect(MIRROR_INSTALLED_AGENT_EVERY_MS).toBeGreaterThan(0);
    expect(MIRROR_INSTALLED_AGENT_EVERY_MS * 2).toBeLessThan(IN_PAGE_AGENT.leaseTtlMs);
  });

  it('is an agent the client’s own transport accepts, with its WebRTC held in the page', async () => {
    const agent: InPageAgent = await createInPageAgent(inPageAgentSettings({ createWorker: neverStarted, rtcPageHost: host, browser: noStores, networkSignals: quiet, tenantHostSuffix: '.staging.example.net' }));
    expect(agent.agent.webrtc).toBe('page_host');
    // The page's tenant domain, not a constant: the agent dials <slug>.staging.example.net as hosted.
    expect(agent.agent.tenant_host_suffix).toBe('.staging.example.net');
    expect(agent.agent.direct_path).toEqual({ probe_interval_ms: 2_000, probe_timeout_ms: 10_000, ack_timeout_ms: 10_000 });
    expect(agent.readyTimeoutMs).toBe(IN_PAGE_AGENT.readyTimeoutMs);
    expect(() => createAgentTransport({ kind: 'worker', ...agent })).not.toThrow();
  });

  it('still signs in where the browser keeps no store, and says it will forget', async () => {
    const agent: InPageAgent = await createInPageAgent(inPageAgentSettings({ createWorker: neverStarted, rtcPageHost: host, browser: noStores, networkSignals: quiet, tenantHostSuffix: '.staging.example.net' }));
    expect(agent.durable).toBe(false);
    expect(agent.agent.backend).toEqual({ kind: 'in_memory' });
  });
});

describe('inPageAgentSource', () => {
  it('makes the agent once, when first asked, and answers with that agent after', async () => {
    let made: number = 0;
    const source: InPageAgentSource = inPageAgentSource(async (): Promise<InPageAgent> => {
      made += 1;
      return createInPageAgent(inPageAgentSettings({ createWorker: neverStarted, rtcPageHost: host, browser: noStores, networkSignals: quiet, tenantHostSuffix: '.staging.example.net' }));
    });
    expect(made).toBe(0);
    const [a, b]: InPageAgent[] = await Promise.all([source(), source()]);
    expect(a).toBe(b);
    expect(await source()).toBe(a);
    expect(made).toBe(1);
  });

  it('asks again after a failure rather than replaying it', async () => {
    let attempts: number = 0;
    const source: InPageAgentSource = inPageAgentSource(async (): Promise<InPageAgent> => {
      attempts += 1;
      if (attempts === 1) throw new Error('storage probe failed');
      return createInPageAgent(inPageAgentSettings({ createWorker: neverStarted, rtcPageHost: host, browser: noStores, networkSignals: quiet, tenantHostSuffix: '.staging.example.net' }));
    });
    await expect(source()).rejects.toThrow('storage probe failed');
    await expect(source()).resolves.toBeDefined();
    expect(attempts).toBe(2);
  });
});

describe('stunTriple', () => {
  it('splits exactly three host:port servers', () => {
    expect(stunTriple('a.example:1,b.example:2,c.example:3')).toEqual(['a.example:1', 'b.example:2', 'c.example:3']);
  });

  it.each([
    ['two servers', 'a:1,b:2'],
    ['four servers', 'a:1,b:2,c:3,d:4'],
    ['a server without a port', 'a:1,b,c:3'],
    ['an empty entry', 'a:1,,c:3'],
  ])('refuses %s', (_why: string, list: string) => {
    expect(() => stunTriple(list)).toThrow(/three host:port STUN servers/);
  });
});

describe('directPathPolicy', () => {
  it('reads the three thresholds the installed agent takes as --direct-path', () => {
    expect(directPathPolicy('probe_interval_ms=1,probe_timeout_ms=2,ack_timeout_ms=3'))
      .toEqual({ probeIntervalMs: 1, probeTimeoutMs: 2, ackTimeoutMs: 3 });
  });

  it.each([
    ['a missing threshold', 'probe_interval_ms=1,probe_timeout_ms=2'],
    ['an unknown key', 'probe_interval_ms=1,probe_timeout_ms=2,ack_timeout_ms=3,extra=4'],
    ['a value that is not a whole number', 'probe_interval_ms=1.5,probe_timeout_ms=2,ack_timeout_ms=3'],
    ['a repeated key', 'probe_interval_ms=1,probe_interval_ms=2,ack_timeout_ms=3'],
  ])('refuses %s', (_why: string, text: string) => {
    expect(() => directPathPolicy(text)).toThrow(/direct-path policy/);
  });
});
