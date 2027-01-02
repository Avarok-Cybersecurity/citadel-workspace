import { describe, expect, it } from 'vitest';
import { AgentNotConnectedError } from '@/lib/agent-conversations/agent-not-connected';
import { eventEmitter } from '@/lib/event-emitter';
import { detailsOf } from '../details';
import { is, UNMEASURED, WAITING } from '../figure';
import { askNet, netAsker, type AppNetRequest, type NetPorts } from '../net-ask';
import { footOf, tilesOf, type World } from '../pages';
import { rowsOf, type Running } from '../rows';
import { movedBy, NO_NET, ratesTogether, SHARED_FIGURE, SHARED_WHERE, withAnswer, type Moved, type NetAnswer, type NetNow } from '../net-reads';

const at = (ms: number, moved: Readonly<Record<string, Moved | null>>): NetAnswer => ({ kind: 'is', at: ms, moved: new Map(Object.entries(moved)) });
const B = (sent: number, received: number): Moved => ({ sent, received });
const APP: Running = { key: 'a', app: 'Notepad', open: '', elsewhere: null, openedAt: 1, suspends: true };

describe('the agent is asked', () => {
  const asker: NetPorts['ask'] = netAsker({ timeoutMs: 1000, newRequestId: (): string => 'r1', send: async (request: AppNetRequest): Promise<void> => {
    const { cid, install_id, request_id } = request.GetAppNetUsage;
    const answers: Readonly<Record<string, unknown>> = {
      mine: { AppNetUsage: { cid, request_id, install_id, bytes_in: 300n, bytes_out: 20n, requests: 2n, refused: 0n } },
      theirs: { AppFetchFailure: { cid, request_id, refusal: { Unavailable: 'Session' } } },
    };
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', { AppNetUsage: { cid, request_id: 'another', install_id, bytes_in: 9n, bytes_out: 9n, requests: 1n, refused: 0n } }); eventEmitter.emit('websocket-message', answers[install_id]); });
  } });
  const ports = (over: Partial<NetPorts> = {}): NetPorts => ({ serves: async (): Promise<boolean> => true, now: (): number => 5, ask: asker, ...over });

  it('for one installed app of this account, and only its own answer counts', async () => {
    expect(await askNet(ports(), 7n, ['mine'])).toEqual(at(5, { mine: B(20, 300) }));
  });
  it('and one it refuses is not known, while the others stand', async () => {
    expect(await askNet(ports({ ask: async (cid: bigint, id: string): Promise<Moved> => (id === 'mine' ? B(1, 2) : asker(cid, id)) }), 7n, ['mine', 'theirs'])).toEqual(at(5, { mine: B(1, 2), theirs: null }));
  });
  it('only when somebody is signed in and it carries apps’ requests', async () => {
    const never = (): Promise<never> => { throw new Error('it was asked'); };
    expect(await askNet(ports({ ask: never }), null, ['mine'])).toEqual({ kind: 'missing', why: 'signed-out' });
    expect(await askNet(ports({ ask: never, serves: async () => false }), 7n, ['mine'])).toEqual({ kind: 'missing', why: 'older' });
    expect(await askNet(ports({ ask: never, serves: () => Promise.reject(new AgentNotConnectedError()) }), 7n, ['mine'])).toEqual({ kind: 'missing', why: 'not-connected' });
  });
});

describe('how fast an app sends', () => {
  const first: NetNow = withAnswer(NO_NET, at(1000, { a: B(0, 100) }));
  it('is not known from one answer, and is what two of them differ by', () => {
    expect(movedBy(first, 'a', true)).toEqual({ up: WAITING, dn: WAITING, sent: is(0), recv: is(100) });
    const second: NetNow = withAnswer(first, at(3000, { a: B(500, 2100), b: B(1, 1) }));
    expect(movedBy(second, 'a', true)).toEqual({ up: is(250), dn: is(1000), sent: is(500), recv: is(2100) });
    expect(movedBy(second, 'b', true).up).toEqual(WAITING);
    expect(ratesTogether(second)).toEqual({ up: 250, dn: 1000 });
    expect(withAnswer(second, second.answer)).toBe(second);
  });
  it('is not made up after a pause, or across a restart of the agent', () => {
    expect(movedBy(withAnswer(first, at(61_000, { a: B(500, 2100) })), 'a', true).up).toEqual(WAITING);
    expect(movedBy(withAnswer(withAnswer(NO_NET, at(0, { a: B(900, 900) })), at(1000, { a: B(5, 5) })), 'a', true)).toMatchObject({ up: WAITING, sent: is(5) });
  });
  it('stands once for all windows of an app', () => {
    expect(movedBy(first, 'a', false).sent).toBe(SHARED_FIGURE);
    const [, row] = rowsOf({ place: '', running: [APP], suspended: [], readings: new Map([['a', movedBy(first, 'a', false)]]), silent: new Map(), hosts: new Map() });
    expect(detailsOf(row)[0].rows.find((r) => r.label === 'Sent')).toMatchObject({ words: 'Shared', source: SHARED_WHERE });
  });
  it('is not measured where nobody counts it', () => {
    expect([movedBy(first, null, true).up, movedBy(withAnswer(first, { kind: 'missing', why: 'older' }), 'a', true).up, movedBy(withAnswer(NO_NET, at(0, { a: null })), 'a', true).sent]).toEqual([UNMEASURED, UNMEASURED, UNMEASURED]);
    expect(movedBy(NO_NET, 'a', true).up).toEqual(WAITING);
    expect(ratesTogether(NO_NET)).toEqual({ up: null, dn: null });
  });
});

describe('the Network page', () => {
  const KB: number = 1024;
  const world = (up: number, dn: number): World => ({
    machine: { kind: 'asking' }, storage: { kind: 'waiting' }, net: at(0, {}), history: [{ at: 1, mem: null, cpu: null, up, dn }],
    rows: rowsOf({ place: '', running: [APP], suspended: [], readings: new Map([['a', { up: is(up), dn: is(dn), sent: is(up), recv: is(dn) }]]), silent: new Map(), hosts: new Map() }),
  });
  const tile = (up: number, dn: number): string => { const { words, scale } = tilesOf(world(up, dn))[3]; return `${words} ${scale}`; };
  it('says both ways in one unit, and never rounds what moved down to nothing', () => {
    expect([tile(493 * KB, 218 * KB), tile(300, 0), tile(3 * KB * KB, 512 * KB)]).toEqual(['↑ 493 ↓ 218 KB/s', '↑ 0.3 ↓ 0 KB/s', '↑ 3.0 ↓ 0.5 MB/s']);
  });
  it('draws both, and says since when it is counted', () => {
    const { graph, facts } = footOf('net', world(493 * KB, 218 * KB));
    expect(graph.kind === 'line' && graph.lines.map((l) => `${l.label} ${l.words}`)).toEqual(['sent 493 KB/s', 'received 218 KB/s']);
    expect(facts.map((f) => f.source)).toEqual(['Web requests, by your agent', 'Since your agent started']);
    expect(facts[0].rows[2].words).toBe('1');
  });
});
