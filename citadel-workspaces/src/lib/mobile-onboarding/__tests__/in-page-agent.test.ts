import { describe, expect, it } from 'vitest';
import { createAgentTransport } from 'citadel-internal-service-wasm-client';
import { AGENT_DIRECT_PATH, AGENT_STUN_SERVERS } from '@/lib/agent-download';
import { IN_PAGE_AGENT, directPathPolicy, inPageAgentProvision, stunTriple } from '../in-page-agent';
import type { InPageAgentProvision, RtcPageHost } from '../lane-seams';

// Never called: these tests construct the transport, not the worker or a peer connection.
const host: NonNullable<RtcPageHost> = {
  createPeerConnection: () => { throw new Error('no peer connection in a unit test'); },
  createMessageChannel: () => { throw new Error('no message channel in a unit test'); },
};
const neverStarted = (): never => { throw new Error('the worker is started by connect, not by construction'); };

describe('the in-page agent a phone runs', () => {
  it('uses the installed agent’s STUN servers, read from the one list both use', () => {
    expect(IN_PAGE_AGENT.config.stun_servers.join(',')).toBe(AGENT_STUN_SERVERS);
  });

  it('demands a valid server certificate and holds its WebRTC objects in the page', () => {
    expect(IN_PAGE_AGENT.config.server_certificate).toBe('required');
    expect(IN_PAGE_AGENT.config.webrtc).toBe('page_host');
    expect(IN_PAGE_AGENT.config.backend).toBe('in_memory');
  });

  it('trusts and drops a direct route by the installed agent’s policy, read from the one string both use', () => {
    expect(IN_PAGE_AGENT.config.direct_path).toEqual(directPathPolicy(AGENT_DIRECT_PATH));
  });

  it('probes a direct route more often than it gives up on one', () => {
    const { probe_interval_ms, probe_timeout_ms, ack_timeout_ms } = IN_PAGE_AGENT.config.direct_path;
    expect(probe_interval_ms).toBeGreaterThan(0);
    expect(probe_interval_ms).toBeLessThan(probe_timeout_ms);
    expect(ack_timeout_ms).toBeGreaterThan(0);
  });

  it('is a provision the client’s own transport accepts', () => {
    const provision: InPageAgentProvision = inPageAgentProvision({ createWorker: neverStarted, rtcPageHost: host });
    expect(provision.agent).toBe(IN_PAGE_AGENT.config);
    expect(provision.readyTimeoutMs).toBe(IN_PAGE_AGENT.readyTimeoutMs);
    expect(() => createAgentTransport({ kind: 'worker', ...provision })).not.toThrow();
  });

  it('is refused by that transport without the page host its WebRTC setting needs', () => {
    const provision: InPageAgentProvision = inPageAgentProvision({ createWorker: neverStarted, rtcPageHost: host });
    expect(() => createAgentTransport({ kind: 'worker', ...provision, rtcPageHost: null })).toThrow(/rtcPageHost/);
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
      .toEqual({ probe_interval_ms: 1, probe_timeout_ms: 2, ack_timeout_ms: 3 });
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
