/**
 * What each drop box answer does to a pairing: 404 on the offer stops it as expired, 409 as
 * already used, 429 waits as asked and carries on, and a code for another workspace's drop box
 * is refused before anything is fetched. Also the HTTP adapter's reading of each status.
 */
import { describe, it, expect } from 'vitest';
import { ApproveFlow, type ApproveState } from '../approve-flow';
import { JoinFlow } from '../join-flow';
import { DropBoxRefusal, httpDropBox, type Fetch } from '../drop-box';
import { readPairingCode, PairingCodeRefusal } from '../pairing-code';
import type { PairingTiming } from '../flow-common';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox } from '@/test-utils/device-pairing-fakes';

const ORIGIN: string = 'https://acme.example';
const JOINED = { cid: 7n, username: 'bob', serverAddress: 'acme.example:443', primary: false };

function timing(): PairingTiming & { waited: number[] } {
  let t: number = 0;
  const waited: number[] = [];
  return { waited, pollMs: 2000, deadlineMs: 10_000, now: (): number => t, wait: async (ms: number): Promise<void> => { waited.push(ms); t += ms; } };
}

async function qrFor(seed: string): Promise<{ qr: string; offer: Uint8Array; digestHex: string }> {
  const o = await fakeJoiningAgent(seed, JOINED).begin('Phone', ORIGIN);
  return { qr: o.qrText, offer: o.offer, digestHex: o.digestHex };
}

function approver(box = memoryDropBox()) {
  const agent = fakeApprovingAgent('laptop', 'Phone');
  const flow = new ApproveFlow({ agent, dropBox: box, ownOrigin: ORIGIN, handover: false, seenDigests: new Set(), timing: timing() }, (): void => {});
  return { box, agent, flow };
}

describe('the approving side', () => {
  it('stops as expired when no offer waits (404)', async () => {
    const a = approver();
    const { qr } = await qrFor('gone');
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'expired' });
    expect(a.agent.asked).toEqual([]);
  });

  it('stops as already used when another device answered first (409 on the hello)', async () => {
    const a = approver();
    const { qr, offer, digestHex } = await qrFor('raced');
    await a.box.put(digestHex, 'offer', offer);
    a.box.refuseNext('PUT', 'hello', 409);
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'already-used' });
  });

  it('stops as busy when the drop box is rate-limited (429)', async () => {
    const a = approver();
    const { qr } = await qrFor('busy');
    a.box.refuseNext('GET', 'offer', 429);
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'busy' });
  });

  it('refuses a code for another workspace before fetching, and ignores text that is no code', async () => {
    const a = approver();
    const { qr } = await qrFor('elsewhere');
    expect(await a.flow.scan('hello there')).toBe(false);
    expect(a.flow.state).toEqual({ step: 'scanning' } satisfies ApproveState);
    await a.flow.scan(qr.replace(ORIGIN, 'https://evil.example'));
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'other-workspace' });
    expect(a.box.calls).toEqual([]);
  });
});

describe('the new device', () => {
  it('waits out a 429 for as long as it was asked, then reads the hello', async () => {
    const box = memoryDropBox();
    const clock = timing();
    const agent = fakeJoiningAgent('patient', JOINED);
    const flow = new JoinFlow({ agent, dropBox: box, timing: clock }, (): void => {});
    box.refuseNext('GET', 'hello', 429);
    const started: Promise<void> = flow.start('Phone', ORIGIN);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const s = flow.state;
    if (s.step !== 'showing') throw new Error(s.step);
    const a = approver(box);
    await a.flow.scan(s.qrText);
    await started;
    expect(clock.waited[0]).toBe(2000);
    expect(flow.state.step).toBe('comparing');
  });

  it('stops as expired when nobody answers within the deadline', async () => {
    const clock = timing();
    const flow = new JoinFlow({ agent: fakeJoiningAgent('alone', JOINED), dropBox: memoryDropBox(), timing: clock }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'expired' });
    expect(clock.waited.length).toBe(6);
  });

  it('stops as already used when its offer slot was taken (409)', async () => {
    const box = memoryDropBox();
    box.refuseNext('PUT', 'offer', 409);
    const flow = new JoinFlow({ agent: fakeJoiningAgent('dup', JOINED), dropBox: box, timing: timing() }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'already-used' });
  });

  it('stops looking when cancelled', async () => {
    const clock = timing();
    const box = memoryDropBox();
    const flow = new JoinFlow({ agent: fakeJoiningAgent('bye', JOINED), dropBox: box, timing: { ...clock, wait: async (): Promise<void> => { flow.cancel(); } } }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'cancelled' });
    expect(box.calls.filter((c) => c.slot === 'hello')).toHaveLength(1);
  });
});

describe('the HTTP drop box and the code', () => {
  const answering = (status: number, body: BodyInit | null, headers: Record<string, string> = {}): Fetch =>
    async (): Promise<Response> => new Response(body, { status, headers });

  it('reads 404 as nothing waiting, 200 as the body, and names every refusal', async () => {
    expect(await httpDropBox(ORIGIN, answering(404, null)).take('a'.repeat(64), 'hello')).toBeNull();
    expect(Array.from(await httpDropBox(ORIGIN, answering(200, new Uint8Array([1, 2]))).take('a'.repeat(64), 'hello') ?? [])).toEqual([1, 2]);
    for (const [status, problem] of [[409, 'already-written'], [413, 'too-large'], [429, 'busy'], [403, 'refused']] as const) {
      const refusal = await httpDropBox(ORIGIN, answering(status, '{"error":"x","detail":"why"}', { 'retry-after': '60' }))
        .put('a'.repeat(64), 'offer', new Uint8Array([1])).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(DropBoxRefusal);
      expect((refusal as DropBoxRefusal).problem).toBe(problem);
    }
    const busy = await httpDropBox(ORIGIN, answering(429, '{}', { 'retry-after': '60' })).take('a'.repeat(64), 'grant').catch((e: unknown) => e);
    expect((busy as DropBoxRefusal).retryAfterS).toBe(60);
    const down = await httpDropBox(ORIGIN, async () => { throw new TypeError('Failed to fetch'); }).take('a'.repeat(64), 'grant').catch((e: unknown) => e);
    expect((down as DropBoxRefusal).problem).toBe('unreachable');
  });

  it('reads the digest from a code, and refuses a wrong version or length', async () => {
    const { qr, digestHex } = await qrFor('read');
    expect(readPairingCode(qr, ORIGIN).digestHex).toBe(digestHex);
    expect(() => readPairingCode(qr.replace('citadel-pair:1:A', 'citadel-pair:1:B'), ORIGIN)).toThrow(PairingCodeRefusal);
    expect(() => readPairingCode(`citadel-pair:1:AQID@${ORIGIN}`, ORIGIN)).toThrow(PairingCodeRefusal);
  });
});
