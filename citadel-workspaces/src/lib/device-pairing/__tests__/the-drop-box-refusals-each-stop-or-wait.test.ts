/**
 * What each drop box answer does to a pairing: 404 on the offer stops it as expired, 409 as
 * already used, 429 waits as asked and carries on, a dropped
 * connection is outlived, a site with no drop box is said to have none, and a code for another workspace's drop box
 * is refused before anything is fetched. Also the HTTP adapter's reading of each status.
 */
import { describe, it, expect } from 'vitest';
import { ApproveFlow, type ApproveState } from '../approve-flow';
import { JoinFlow, type JoinState } from '../join-flow';
import type { JoinOffer, Joined } from '../pairing-agent';
import { DropBoxRefusal, httpDropBox, type DropBox, type Fetch } from '../drop-box';
import { readPairingCode, PairingCodeRefusal } from '../pairing-code';
import type { PairingTiming } from '../flow-common';
import { fakeApprovingAgent, fakeJoiningAgent, memoryDropBox, noSignInHere, type FakeApprovingAgent, type FakeJoiningAgent, type MemoryDropBox } from '@/test-utils/device-pairing-fakes';

type Clock = PairingTiming & { waited: number[] };
interface Approver { box: MemoryDropBox; agent: FakeApprovingAgent; flow: ApproveFlow }

const ORIGIN: string = 'https://acme.example';
const JOINED: Omit<Joined, 'handoverProof'> = { cid: 7n, username: 'bob', serverAddress: 'acme.example:443', primary: false };

function timing(): Clock {
  let t: number = 0;
  const waited: number[] = [];
  return { waited, pollMs: 2000, deadlineMs: 10_000, offlineMs: 30_000, now: (): number => t, wait: async (ms: number): Promise<void> => { waited.push(ms); t += ms; } };
}

async function qrFor(seed: string): Promise<{ qr: string; offer: Uint8Array; digestHex: string }> {
  const o: JoinOffer = await fakeJoiningAgent(seed, JOINED).begin('Phone', ORIGIN);
  return { qr: o.qrText, offer: o.offer, digestHex: o.digestHex };
}

function approver(box: MemoryDropBox = memoryDropBox()): Approver {
  const agent: FakeApprovingAgent = fakeApprovingAgent('laptop', 'Phone');
  const flow: ApproveFlow = new ApproveFlow({ signedInQuietly: (): Promise<boolean> => noSignInHere.quietly(0n), agent, dropBox: box, ownOrigin: ORIGIN, handover: false, seenDigests: new Set(), timing: timing() }, (): void => {});
  return { box, agent, flow };
}

describe('the approving side', () => {
  it('stops as expired when no offer waits (404)', async () => {
    const a: Approver = approver();
    const { qr } = await qrFor('gone');
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'expired' });
    expect(a.agent.asked).toEqual([]);
  });

  it('stops as already used when another device answered first (409 on the hello)', async () => {
    const a: Approver = approver();
    const { qr, offer, digestHex } = await qrFor('raced');
    await a.box.put(digestHex, 'offer', offer);
    a.box.refuseNext('PUT', 'hello', 409);
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'already-used' });
  });

  it('stops as busy when the drop box is rate-limited (429)', async () => {
    const a: Approver = approver();
    const { qr } = await qrFor('busy');
    a.box.refuseNext('GET', 'offer', 429);
    await a.flow.scan(qr);
    expect(a.flow.state).toMatchObject({ step: 'stopped', stop: 'busy' });
  });

  it('refuses a code for another workspace before fetching, and ignores text that is no code', async () => {
    const a: Approver = approver();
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
    const box: MemoryDropBox = memoryDropBox();
    const clock: Clock = timing();
    const agent: FakeJoiningAgent = fakeJoiningAgent('patient', JOINED);
    const flow: JoinFlow = new JoinFlow({ agent, dropBox: box, timing: clock }, (): void => {});
    box.refuseNext('GET', 'hello', 429);
    const started: Promise<void> = flow.start('Phone', ORIGIN);
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const s: JoinState = flow.state;
    if (s.step !== 'showing') throw new Error(s.step);
    const a: Approver = approver(box);
    await a.flow.scan(s.qrText);
    await started;
    expect(clock.waited[0]).toBe(2000);
    expect(flow.state.step).toBe('comparing');
  });

  it('outlives a dropped connection while it waits, as a phone does between two networks', async () => {
    const box: MemoryDropBox = memoryDropBox();
    // The connection is down for the first look; the other device answers before the next one.
    box.refuseNext('GET', 'hello', 0);
    const { qr } = await qrFor('tunnel');
    const answered: PairingTiming = { ...timing(), wait: async (): Promise<void> => { await approver(box).flow.scan(qr); } };
    const flow: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('tunnel', JOINED), dropBox: box, timing: answered }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state.step).toBe('comparing');
  });

  it('stops as unreachable when the connection stays down', async () => {
    const down: DropBox = { ...memoryDropBox(), take: async (): Promise<null> => { throw new DropBoxRefusal('unreachable', 'Failed to fetch', null); } };
    const clock: Clock = timing();
    const flow: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('offline', JOINED), dropBox: down, timing: { ...clock, deadlineMs: 600_000 } }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'unreachable' });
    expect(clock.waited.reduce((a: number, b: number): number => a + b, 0)).toBe(30_000);
  });

  it('stops as expired when nobody answers within the deadline', async () => {
    const clock: Clock = timing();
    const flow: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('alone', JOINED), dropBox: memoryDropBox(), timing: clock }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'expired' });
    expect(clock.waited.length).toBe(6);
  });

  it('stops as already used when its offer slot was taken (409)', async () => {
    const box: MemoryDropBox = memoryDropBox();
    box.refuseNext('PUT', 'offer', 409);
    const flow: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('dup', JOINED), dropBox: box, timing: timing() }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'already-used' });
  });

  it('stops looking when cancelled', async () => {
    const clock: Clock = timing();
    const box: MemoryDropBox = memoryDropBox();
    const flow: JoinFlow = new JoinFlow({ agent: fakeJoiningAgent('bye', JOINED), dropBox: box, timing: { ...clock, wait: async (): Promise<void> => { flow.cancel(); } } }, (): void => {});
    await flow.start('Phone', ORIGIN);
    expect(flow.state).toMatchObject({ step: 'stopped', stop: 'cancelled' });
    expect(box.calls.filter((c) => c.slot === 'hello')).toHaveLength(1);
  });
});

describe('a write whose answer was lost', () => {
  it('is taken as made when the slot turns out written, and is made again when it was not', async () => {
    for (const stored of [true, false]) {
      const box: MemoryDropBox = memoryDropBox();
      let lost: boolean = false;
      const put: DropBox['put'] = async (digest, slot, body) => {
        if (slot !== 'grant' || lost) return box.put(digest, slot, body);
        lost = true;
        if (stored) await box.put(digest, slot, body);
        throw new DropBoxRefusal('unreachable', 'Failed to fetch', null);
      };
      const a: Approver = approver({ ...box, put });
      const { qr, offer, digestHex } = await qrFor(`lost ${stored}`);
      await box.put(digestHex, 'offer', offer);
      await a.flow.scan(qr);
      await a.flow.answer(true);
      expect(a.flow.state, `stored: ${stored}`).toMatchObject({ step: 'sent' });
      expect(await box.take(digestHex, 'grant')).not.toBeNull();
    }
  });
});

describe('the HTTP drop box and the code', () => {
  const JSON_BODY: Record<string, string> = { 'content-type': 'application/json' };
  const BYTES: Record<string, string> = { 'content-type': 'application/octet-stream' };
  const answering = (status: number, body: BodyInit | null, headers: Record<string, string> = {}): Fetch =>
    async (): Promise<Response> => new Response(body, { status, headers });

  it('reads 404 as nothing waiting, 200 as the body, and names every refusal', async () => {
    expect(await httpDropBox(ORIGIN, answering(404, '{"error":"not-found"}', JSON_BODY)).take('a'.repeat(64), 'hello')).toBeNull();
    expect(Array.from(await httpDropBox(ORIGIN, answering(200, new Uint8Array([1, 2]), BYTES)).take('a'.repeat(64), 'hello') ?? [])).toEqual([1, 2]);
    for (const [status, problem] of [[409, 'already-written'], [413, 'too-large'], [429, 'busy'], [403, 'refused']] as const) {
      const refusal: unknown = await httpDropBox(ORIGIN, answering(status, '{"error":"x","detail":"why"}', { ...JSON_BODY, 'retry-after': '60' }))
        .put('a'.repeat(64), 'offer', new Uint8Array([1])).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(DropBoxRefusal);
      expect((refusal as DropBoxRefusal).problem).toBe(problem);
    }
    const busy: unknown = await httpDropBox(ORIGIN, answering(429, '{}', { ...JSON_BODY, 'retry-after': '60' })).take('a'.repeat(64), 'grant').catch((e: unknown) => e);
    expect((busy as DropBoxRefusal).retryAfterS).toBe(60);
    const down: unknown = await httpDropBox(ORIGIN, async () => { throw new TypeError('Failed to fetch'); }).take('a'.repeat(64), 'grant').catch((e: unknown) => e);
    expect((down as DropBoxRefusal).problem).toBe('unreachable');
  });

  it('reads an answer that is not the drop box\'s as a site without one, never as a blob or an empty slot', async () => {
    const page: string = '<!doctype html><div id="root"></div>';
    const html: Record<string, string> = { 'content-type': 'text/html; charset=utf-8' };
    const answers: Fetch[] = [answering(200, page, html), answering(404, page, html), answering(405, page, html), answering(405, null), answering(200, '{}', JSON_BODY)];
    for (const [i, answer] of answers.entries()) {
      const box: DropBox = httpDropBox(ORIGIN, answer);
      const digest: string = 'a'.repeat(64);
      await expect(box.take(digest, 'hello'), `GET ${i}`).rejects.toMatchObject({ problem: 'no-drop-box' });
      await expect(box.put(digest, 'offer', new Uint8Array([1])), `PUT ${i}`).rejects.toMatchObject({ problem: 'no-drop-box' });
    }
    // An outage page is an outage, not a site without a drop box.
    await expect(httpDropBox(ORIGIN, answering(503, page, html)).take('a'.repeat(64), 'hello')).rejects.toMatchObject({ problem: 'unreachable' });
  });

  it('reads the digest from a code, and refuses a wrong version or length', async () => {
    const { qr, digestHex } = await qrFor('read');
    expect(readPairingCode(qr, ORIGIN).digestHex).toBe(digestHex);
    expect(() => readPairingCode(qr.replace('citadel-pair:1:A', 'citadel-pair:1:B'), ORIGIN)).toThrow(PairingCodeRefusal);
    expect(() => readPairingCode(`citadel-pair:1:AQID@${ORIGIN}`, ORIGIN)).toThrow(PairingCodeRefusal);
  });
});
