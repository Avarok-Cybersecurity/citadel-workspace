/**
 * The op table the host dispatches by is the generated one: group indexes canvas 0 ... log 15, ops
 * numbered from 1 within each group, every op bound to a port and an argument schema, and the
 * op names exactly the generated HostCall's (checked at compile time).
 */
import { describe, expect, it } from 'vitest';
import { OPS } from '../../sdk/generated/AbiConstants';
import type { HostCall } from '../../sdk/generated/HostCall';
import { ABI_GROUPS, groupIndex } from '../abi';
import { CAPABILITIES } from '../../sdk/generated/GrantTable';
import { OP_ARGS, type OpName } from '../op-args';
import { findOp } from '../ops';

type Inner<U> = U extends Record<string, infer O> ? O : never;
type NamesOf<U> = U extends unknown ? keyof U : never;
type HostCallOp = NamesOf<Inner<HostCall>>;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const sameNames: Same<HostCallOp, OpName> = true;

describe('the op table', () => {
  it('names exactly the generated HostCall ops', () => {
    expect(sameNames).toBe(true);
    expect(Object.keys(OP_ARGS).sort()).toEqual(OPS.map((o) => o.name).sort());
  });

  it('indexes the groups canvas 0 ... log 15, topic 16, session 18, system 20, then conversation 21, text 22, window 23 (17 is reserved for identity, 19 for fs)', () => {
    expect(ABI_GROUPS.map(groupIndex)).toEqual([...Array.from({ length: 17 }, (_, i: number) => i), 18, 20, 21, 22, 23]);
    expect([ABI_GROUPS[0], ABI_GROUPS[15], ABI_GROUPS[16], ABI_GROUPS[17], ABI_GROUPS[18], ABI_GROUPS[19], ABI_GROUPS[20], ABI_GROUPS[21]]).toEqual(['canvas', 'log', 'topic', 'session', 'system', 'conversation', 'text', 'window']);
  });

  it('numbers ops from 1 within each group, each bound and found', () => {
    for (const g of ABI_GROUPS) {
      const ops: number[] = OPS.filter((o) => o.group === g).map((o) => o.op);
      expect([g, ops]).toEqual([g, ops.map((_, i: number) => i + 1)]);
    }
    for (const o of OPS) expect(findOp(o.group, o.op)?.name).toBe(o.name);
    expect(findOp('canvas', 0)).toBeUndefined();
  });

  it('carries the SDK capability list: 41, storage.files, net.host.public, the P2P and topic planes, citadel.session, random, clock, ui.conversation, ui.text, files.opened and window.people in, presence out', () => {
    expect(CAPABILITIES.length).toBe(41);
    expect(CAPABILITIES).toEqual(expect.arrayContaining(['citadel.session', 'random', 'clock', 'ui.conversation', 'ui.text', 'files.opened', 'window.people']));
    expect(CAPABILITIES).toEqual(expect.arrayContaining(['ihttp.p2p.serve', 'ihttp.p2p.call', 'group.topic.subscribe', 'group.topic.publish']));
    expect(CAPABILITIES).toContain('storage.files');
    expect(CAPABILITIES as readonly string[]).not.toContain('presence');
  });
});
