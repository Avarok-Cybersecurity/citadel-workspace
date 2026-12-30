/**
 * Owner rule 2026-12-18: calls prefer a direct path, then our relays, then Cloudflare's. A call has no
 * way over the workspace server yet, so the panel does not offer it as the last resort.
 */
import { describe, expect, it } from 'vitest';
import { orderLine } from '../copy';
import { samplePolicy } from '@/test/network-topology-sample';
import type { ClassPolicyReport } from 'citadel-internal-service-wasm-client';
import type { ClassPolicy, TrafficClass } from '../model';

const policyOf = (cls: TrafficClass): ClassPolicy => {
  const wire: string = cls === 'media' ? 'unreliable' : 'reliable';
  const c: ClassPolicyReport | undefined = samplePolicy().classes.find((x) => x.traffic_class === wire);
  if (c === undefined) throw new Error(`the sample policy has no ${wire} class`);
  return { order: [...c.order], floor: { ...c.floor } };
};

describe('orderLine', () => {
  it('names no last resort a call does not have', () => {
    expect(orderLine('media', policyOf('media'))).toBe(
      'Calls prefer Direct, then Our relays (VPS), then Cloudflare TURN, then Volunteer.',
    );
  });

  it('gives messaging its order with no last resort', () => {
    expect(orderLine('messaging', policyOf('messaging'))).toBe(
      'Messages prefer Direct, then Volunteer, then Our relays (VPS), then Cloudflare TURN, then Server relay.',
    );
  });

  it('says nothing without a policy', () => {
    expect(orderLine('media', null)).toBeNull();
  });
});
