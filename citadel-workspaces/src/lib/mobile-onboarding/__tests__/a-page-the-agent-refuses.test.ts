// @vitest-environment node
/**
 * An agent on this computer that does not take this page: it completes the handshake and closes with
 * its own code (agent-refusal.ts). The page asks it again for a few seconds; then a browser that
 * never knew an agent runs Citadel itself, and any other asks the person, because the agent may be
 * theirs and hold the same accounts.
 *
 * Real sockets, the real probe, candidates, evidence rule and choice. The server stands in for the
 * agent, and only the grace's clock is moved by hand.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { WebSocket, WebSocketServer } from 'ws';
import type { AgentTransportConfig, InPageAgent } from 'citadel-internal-service-wasm-client';
import { createLoopbackDialLedger } from '@/lib/loopback-permission';
import { AGENT_PRESENCE_TIMING } from '../agent-presence';
import { NOT_YOUR_AGENT } from '../agent-refusal';
import { decideWithoutAnInstalledAgent, type LastStoreWriter, type UnansweredDecision, type UnansweredEvidence } from '../installed-agent-evidence';
import { unansweredFrom } from '../page-transport-config';
import { InstalledAgentUnreachableError, installedAgentRecovery, recoveryNeeded } from '../installed-agent-recovery';
import { watchForInstalledAgent } from '../installed-agent-watch';
import { probeLoopbackAgent, type LoopbackAttempt, type ProbeSocket } from '../loopback-probe';
import { webSocketCandidate } from '../page-candidates';
import { resolveAgentTransportConfig } from '../resolve-agent-transport';
import type { TransportCandidate } from '../transport-candidates';
import { FakeSignal } from '@/lib/__tests__/fake-signals';
import { graceUnderTest, type GraceUnderTest } from './grace-under-test';

const GREETING: string = JSON.stringify({ Response: { ServiceConnectionAccepted: { cid: 0, request_id: null } } });
// Test bound (PCND): far above a loopback handshake, far below the suite's timeout.
const HEARD_OUT_MS: number = 600;

/** What the program on the port does with a connection, one per dial and the last for ever. */
type Does = { readonly says: string } | 'greets' | 'refuses' | 'says-nothing' | 'talks-nonsense' | 'closes-unsaid' | 'greets-then-refuses';
const closers: Array<() => Promise<void>> = [];
afterEach(async () => { await Promise.all(closers.splice(0).map((c) => c())); installedAgentRecovery.set('none'); });

interface OnThePort { url: string; dials: () => number; switchTo: (does: Does) => void }
async function onThePort(...does: Does[]): Promise<OnThePort> {
  let dials: number = 0;
  let script: Does[] = does;
  const server: WebSocketServer = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  server.on('connection', (socket) => {
    const now: Does = script[Math.min(dials, script.length - 1)] as Does;
    dials += 1;
    if (typeof now === 'object') socket.send(now.says);
    if (now === 'greets' || now === 'greets-then-refuses') socket.send(GREETING);
    if (now === 'talks-nonsense') socket.send('{"hello":"you"}');
    if (now === 'refuses' || now === 'greets-then-refuses') socket.close(NOT_YOUR_AGENT);
    if (now === 'closes-unsaid') socket.close(1000);
  });
  await new Promise<void>((r) => server.once('listening', () => r()));
  closers.push(() => new Promise<void>((r) => { server.clients.forEach((c) => c.terminate()); server.close(() => r()); }));
  return { url: `ws://127.0.0.1:${(server.address() as { port: number }).port}`, dials: () => dials, switchTo: (d: Does): void => { script = [d]; } };
}

const dial = (url: string): Promise<LoopbackAttempt> => probeLoopbackAgent({
  permissions: undefined, url, timeoutMs: HEARD_OUT_MS, dials: createLoopbackDialLedger(), whilePrompting: 'dial',
  openSocket: (u: string): ProbeSocket => new WebSocket(u) as unknown as ProbeSocket,
});

// Never started here: what is judged is that the page was given it.
const BROWSERS_AGENT: InPageAgent = { createWorker: (): never => { throw new Error('nothing starts it here'); } } as unknown as InPageAgent;
const browsersOwn: TransportCandidate = {
  id: 'in-page', mode: 'worker', applies: (): boolean => true, attempt: async () => 'answers', config: async () => { throw new Error('the page takes the browser\'s own agent from its source'); },
};
const NEW_HERE: UnansweredDecision = decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: false, leaseHolder: 'none', personChoseTheBrowser: false });
const AGENT_HAS_THE_ACCOUNTS: UnansweredDecision = decideWithoutAnInstalledAgent({ answeredHere: false, storedHashes: false, leaseHolder: 'installed-agent', personChoseTheBrowser: false });
const ANSWERED_BEFORE: UnansweredDecision = decideWithoutAnInstalledAgent({ answeredHere: true, storedHashes: false, leaseHolder: 'in-page-agent', personChoseTheBrowser: false });

function choose(port: OnThePort, evidence: UnansweredEvidence, grace: GraceUnderTest = graceUnderTest()): Promise<AgentTransportConfig> {
  return resolveAgentTransportConfig({
    profile: { kind: 'desktop' }, inPageAgent: async () => BROWSERS_AGENT,
    candidates: [webSocketCandidate({ id: 'installed-agent', kind: 'websocket', url: port.url }, dial), browsersOwn],
    unanswered: async () => evidence, agentRestarting: () => false, grace,
  }).then((r) => r.config, (error: unknown): never => { if (error instanceof InstalledAgentUnreachableError) recoveryNeeded(error); throw error; });
}

describe('what one dial hears', () => {
  it('uses the code the agent closes with', () => {
    const rust: string = readFileSync(new URL('../../../../../citadel-internal-service/citadel-internal-service-connector/src/io_interface/local_owner/mod.rs', import.meta.url), 'utf8');
    expect(rust).toContain(`pub const NOT_YOUR_AGENT: u16 = ${NOT_YOUR_AGENT};`);
  });

  it.each<[Does, LoopbackAttempt]>([
    ['greets', 'answers'],
    ['refuses', 'not-yours'],
    ['says-nothing', 'answers'],
    ['closes-unsaid', 'answers'],
    ['talks-nonsense', 'answers'],
    ['greets-then-refuses', 'answers'],
  ])('a program that %s: %s', async (does, heard) => {
    expect(await dial((await onThePort(does)).url)).toBe(heard);
  });
});

/**
 * The greeting's fields in each shape the 69 released agents (0.1.0 to 0.15.39) had, first release
 * of each, read from the tags' ServiceConnectionAccepted. The values are filled in here: these are
 * the frames that code writes, not recordings of running agents.
 */
const FLAGS: readonly string[] = ['supervises_p2p', 'stages_uploads', 'native_picker', 'browser_console', 'apps'];
const GREETINGS: readonly (readonly [string, readonly string[]])[] = [
  ['0.1.0', []],
  ['0.8.6', ['agent_ilm']],
  ['0.8.9', ['agent_ilm', ...FLAGS.slice(0, 2)]],
  ['0.9.0', ['agent_ilm', ...FLAGS.slice(0, 3)]],
  ['0.10.4', ['agent_ilm', ...FLAGS.slice(0, 4)]],
  ['0.10.5', ['agent_ilm', ...FLAGS]],
  ['0.14.0', [...FLAGS, 'types_hash']],
  ['0.15.3', [...FLAGS, 'notes_to_self', 'types_hash']],
  ['0.15.21', [...FLAGS, 'notes_to_self', 'link_previews', 'types_hash', 'takes_kept_files', 'takes_kept_messages']],
  ['0.15.23', [...FLAGS, 'notes_to_self', 'link_previews', 'types_hash', 'takes_kept_files', 'takes_kept_messages', 'takes_page_values']],
];

it.each(GREETINGS)('hears the greeting agents have sent since %s as an agent, without waiting it out', async (_since: string, fields: readonly string[]) => {
  const said: Record<string, unknown> = Object.fromEntries(fields.map((f: string) => [f, f === 'types_hash' ? '3f9a1c07aa11' : true]));
  const greeting: string = JSON.stringify({ Response: { ServiceConnectionAccepted: { cid: 0, request_id: '3f2b8f0e-0d0b-4c3e-9d3a-2f3f5d1c7a10', ...said } } });
  const started: number = performance.now();
  expect(await dial((await onThePort({ says: greeting })).url)).toBe('answers');
  expect(performance.now() - started).toBeLessThan(HEARD_OUT_MS);
});

describe('an agent that refuses this page every time', () => {
  it('is asked again for its few seconds, and then a browser that never knew one runs Citadel itself', async () => {
    const port: OnThePort = await onThePort('refuses');
    const grace: GraceUnderTest = graceUnderTest();
    expect(await choose(port, NEW_HERE, grace)).toMatchObject({ kind: 'worker', createWorker: BROWSERS_AGENT.createWorker });
    expect(grace.slept.reduce((a: number, b: number): number => a + b, 0)).toBe(AGENT_PRESENCE_TIMING.refusedForMs);
    expect(port.dials()).toBe(1 + grace.slept.length);
    expect(port.dials()).toBeGreaterThanOrEqual(3);
  });

  it.each([['holds this browser\'s accounts', AGENT_HAS_THE_ACCOUNTS], ['answered here before', ANSWERED_BEFORE]])(
    'and %s: the browser never starts its own beside it, however often it tries', async (_why: string, evidence: UnansweredDecision) => {
      const port: OnThePort = await onThePort('refuses');
      const grace: GraceUnderTest = graceUnderTest();
      await expect(choose(port, evidence, grace)).rejects.toThrow(/isn’t available to you/);
      // Long past the lease, which only this page would have renewed.
      await grace.clock.sleep(10 * 60_000);
      await expect(choose(port, evidence, grace)).rejects.toThrow(InstalledAgentUnreachableError);
      expect(installedAgentRecovery.get()).toBe('refused');
    });
});

describe('after repeated refusals the page goes on by itself', () => {
  const HOLDERS: readonly LastStoreWriter[] = ['installed-agent', 'in-page-agent', 'none'];
  const YES_NO: readonly boolean[] = [true, false];
  const TABLE: { givenAway: boolean; answered: boolean; hashes: boolean; holder: LastStoreWriter }[] = YES_NO.flatMap((givenAway) =>
    YES_NO.flatMap((answered) => YES_NO.flatMap((hashes) => HOLDERS.map((holder) => ({ givenAway, answered, hashes, holder })))));

  // An account an installed agent may have leaves one of these behind. Accounts only this browser's own agent ever had do not.
  it.each(TABLE)('only where nothing here says an installed agent may have its accounts: $givenAway $answered $hashes $holder', async ({ givenAway, answered, hashes, holder }) => {
    const evidence: UnansweredEvidence = await unansweredFrom({
      personChoseTheBrowser: () => false, givenAway: async () => (givenAway ? 1 : null), answeredHere: async () => answered, storedHashes: async () => hashes,
      inPageAgent: true, lastReady: () => 'undecided', storeLease: async () => ({ holder, expiresAtMs: null }), dated: () => undefined, datedAsGiven: () => undefined,
    });
    const page: Promise<AgentTransportConfig> = choose(await onThePort('refuses'), evidence);
    if (givenAway || answered || hashes || holder === 'installed-agent') await expect(page).rejects.toThrow(InstalledAgentUnreachableError);
    else await expect(page).resolves.toMatchObject({ kind: 'worker' });
  });
});

describe('an agent that refuses this page once', () => {
  it.each([['new here', NEW_HERE], ['known here', AGENT_HAS_THE_ACCOUNTS]])('and then greets it, %s: the page is on it', async (_who: string, evidence: UnansweredDecision) => {
    const port: OnThePort = await onThePort('refuses', 'greets');
    expect(await choose(port, evidence)).toEqual({ kind: 'loopback-websocket', url: port.url });
  });

  it('after saying nothing for a while is not taken at that one word', async () => {
    const grace: GraceUnderTest = graceUnderTest();
    grace.presence.observe({ kind: 'dialled', result: 'silent', atMs: grace.clock.now() });
    await grace.clock.sleep(60_000);
    const port: OnThePort = await onThePort('refuses', 'greets');
    expect(await choose(port, NEW_HERE, grace)).toEqual({ kind: 'loopback-websocket', url: port.url });
  });
});

describe('whoever holds the port', () => {
  it('and greets falsely, then refuses, leaves the page asking the person: no second agent, no loop', async () => {
    const port: OnThePort = await onThePort('greets-then-refuses', 'refuses');
    const grace: GraceUnderTest = graceUnderTest();
    expect(await choose(port, NEW_HERE, grace)).toEqual({ kind: 'loopback-websocket', url: port.url });
    grace.presence.observe({ kind: 'ready', mode: 'loopback' });
    await expect(choose(port, ANSWERED_BEFORE, grace)).rejects.toThrow(InstalledAgentUnreachableError);
    expect(port.dials()).toBeLessThan(10);
  });

  it('and says what no agent says is dialled as one all the same: no second agent beside words this page does not know', async () => {
    const port: OnThePort = await onThePort('talks-nonsense');
    expect(await choose(port, NEW_HERE)).toEqual({ kind: 'loopback-websocket', url: port.url });
  });
});

it('a browser running Citadel keeps looking past refusals, and returns once the agent greets it', async () => {
  const port: OnThePort = await onThePort('refuses');
  let next: () => void = (): void => undefined;
  let found: number = 0;
  const heard: LoopbackAttempt[] = [];
  watchForInstalledAgent({
    config: { firstDelayMs: 1, maxDelayMs: 2, factor: 2 },
    probe: async () => { const r: LoopbackAttempt = await dial(port.url); heard.push(r); return r; },
    schedule: (run: () => void): (() => void) => { next = run; return (): void => undefined; },
    onFound: () => { found += 1; },
    permission: { kind: 'ungated' }, visible: new FakeSignal(true), online: new FakeSignal(true),
    actionOnGrant: (): never => { throw new Error('no permission here'); }, reload: (): never => { throw new Error('no permission here'); },
  });
  const look = async (upTo: number): Promise<void> => {
    next();
    await expect.poll(() => heard.length).toBe(upTo);
    await new Promise((r) => setTimeout(r, 0));
  };
  await look(1);
  await look(2);
  expect(found).toBe(0);
  port.switchTo('greets');
  await look(3);
  expect(heard).toEqual(['not-yours', 'not-yours', 'answers']);
  expect(found).toBe(1);
});
