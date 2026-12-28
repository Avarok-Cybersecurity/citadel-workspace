/** Which state the dialog is in, and what the pill says: pure, over the signals. */
import { describe, it, expect } from 'vitest';
import { CONNECTION_STATES, resolveConnectionState, type ConnectionStateEntry, type ProblemSignals } from '../connection-states';
import { agentPill, loopbackAskable } from '../agent-pill';
import { kexOfTrace } from '../browser-kex';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { agentOutdated, type OutdatedInputs } from '../outdated';

const BASE: ProblemSignals = { transport: 'loopback', loopback: 'granted', seen: 'seen', installer: 'mac', outdated: null, recovery: 'none', failure: null, browserKex: 'unknown' };
const kindOf = (over: Partial<ProblemSignals>): string => resolveConnectionState({ ...BASE, ...over }).kind;
const BEHIND: ProblemSignals['outdated'] = { kind: 'agent-behind', installed: '0.8.7', required: '0.9.2', types: null, selfUpdate: true, downloadUrl: 'https://example.invalid/x' };

describe('the dialog state', () => {
  it('is one per problem, in priority order', () => {
    expect(kindOf({})).toBe('not-reachable');
    expect(kindOf({ seen: 'never' })).toBe('not-installed');
    expect(kindOf({ seen: 'unknown' })).toBe('not-reachable');
    expect(kindOf({ seen: 'never', installer: undefined })).toBe('no-agent-device');
    expect(kindOf({ outdated: BEHIND, seen: 'never' })).toBe('outdated');
    expect(kindOf({ outdated: { kind: 'page-behind' } })).toBe('page-behind');
    expect(kindOf({ loopback: 'denied', seen: 'never', outdated: BEHIND })).toBe('permission-denied');
    expect(kindOf({ transport: 'worker', loopback: 'denied' })).toBe('permission-denied');
    expect(kindOf({ transport: 'worker' })).toBe('in-page-stopped');
    expect(kindOf({ recovery: 'needed', outdated: BEHIND, seen: 'never' })).toBe('menu-bar-recovery');
    expect(kindOf({ recovery: 'waiting', outdated: BEHIND, seen: 'never' })).toBe('agent-away');
    expect(kindOf({ recovery: 'needed', loopback: 'denied' })).toBe('permission-denied');
    expect(kindOf({ browserKex: 'classical', recovery: 'needed', outdated: BEHIND, seen: 'never' })).toBe('browser-too-old');
    expect(kindOf({ browserKex: 'classical', transport: 'worker' })).toBe('in-page-stopped');
    expect(kindOf({ browserKex: 'post-quantum' })).toBe('not-reachable');
  });

  it("Chrome's refused WebTransport never asks to update the browser: only the site connection's key exchange can", () => {
    // Chrome agrees ML-KEM with the site over TLS; its WebTransport refusal is by design and feeds no signal here.
    expect(kexOfTrace('fl=1\nkex=X25519MLKEM768\n')).toBe('post-quantum');
    for (const transport of ['worker', 'loopback'] as const) expect(kindOf({ transport, browserKex: 'post-quantum' })).not.toBe('browser-too-old');
  });

  it('for a browser without post-quantum key exchange: update it, and the in-page agent behind Other options', () => {
    const entry: ConnectionStateEntry = resolveConnectionState({ ...BASE, browserKex: 'classical' });
    expect(entry.title).toBe(AGENT_SETUP_COPY.browserTooOld.title);
    expect(entry.primary).toEqual({ kind: 'reload', label: AGENT_SETUP_COPY.browserTooOld.reload });
    expect(entry.collapsed?.kind).toBe('use-browser');
  });

  it('for a known agent this page could not reach: the menu bar, Try again, and the takeover only behind Other options', () => {
    const entry: ConnectionStateEntry = resolveConnectionState({ ...BASE, recovery: 'needed' });
    expect(entry.title).toBe(AGENT_SETUP_COPY.recoverAgent.title);
    expect(entry.sentence(BASE)).toBe(AGENT_SETUP_COPY.recoverAgent.sentence);
    expect(entry.primary).toEqual({ kind: 'retry', label: AGENT_SETUP_COPY.recoverAgent.tryAgain, busyLabel: AGENT_SETUP_COPY.recoverAgent.trying });
    expect(entry.collapsed).toEqual({
      kind: 'use-browser', disclosure: AGENT_SETUP_COPY.recoverAgent.otherOptions,
      label: AGENT_SETUP_COPY.recoverAgent.useBrowser, consequence: AGENT_SETUP_COPY.recoverAgent.useBrowserWhy,
    });
    expect([entry.howToInstall, entry.advanced]).toEqual([false, 'reinstall']);
  });

  it('for an agent that is away from accounts only it has: what any agent out of reach says, and the takeover behind Other options', () => {
    const away: ConnectionStateEntry = resolveConnectionState({ ...BASE, recovery: 'waiting' });
    const { collapsed, ...said }: ConnectionStateEntry = away;
    expect({ ...said, kind: 'not-reachable', applies: null }).toEqual({ ...resolveConnectionState(BASE), applies: null });
    expect(collapsed).toEqual(resolveConnectionState({ ...BASE, recovery: 'needed' }).collapsed);
  });

  it('offers install help only where no agent was ever seen', () => {
    const helping: string[] = CONNECTION_STATES.filter((e: ConnectionStateEntry) => e.howToInstall || e.primary.kind === 'download').map((e: ConnectionStateEntry) => e.kind);
    expect(helping).toEqual(['not-installed']);
  });

  it('always has a state: the last entry applies to anything', () => {
    expect(CONNECTION_STATES[CONNECTION_STATES.length - 1].applies(BASE)).toBe(true);
  });
});

describe('the pill', () => {
  it('says nothing in the first second, then what is happening', () => {
    expect(agentPill({ notice: { kind: 'quiet', updating: false }, healthy: false, loopback: 'granted', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBeNull();
    expect(agentPill({ notice: { kind: 'pill', updating: false }, healthy: false, loopback: 'granted', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('reconnecting');
    expect(agentPill({ notice: { kind: 'pill', updating: true }, healthy: false, loopback: 'granted', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('updating');
    expect(agentPill({ notice: { kind: 'connected' }, healthy: false, loopback: 'granted', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('connected');
  });

  it('says the agent is down once it is, or that Chrome is about to ask', () => {
    expect(agentPill({ notice: { kind: 'escalated' }, healthy: true, loopback: 'granted', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('down');
    expect(agentPill({ notice: { kind: 'none' }, healthy: false, loopback: 'unknown', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('down');
    expect(agentPill({ notice: { kind: 'escalated' }, healthy: false, loopback: 'prompt', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('prompt');
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'prompt', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBeNull();
  });

  it('says to choose Allow on a working page that would use the installed agent, until put away', () => {
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'prompt', askable: true, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('prompt-working');
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'prompt', askable: true, promptDismissed: true, blockedDismissed: false, waitingOnPerson: false })).toBeNull();
    expect(agentPill({ notice: { kind: 'escalated' }, healthy: false, loopback: 'prompt', askable: true, promptDismissed: true, blockedDismissed: false, waitingOnPerson: false })).toBe('prompt');
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'granted', askable: true, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBeNull();
  });

  it('says Chrome blocked the agent, quietly, on a working page; down once nothing works', () => {
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'denied', askable: true, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('blocked');
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'denied', askable: false, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBeNull();
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'denied', askable: true, promptDismissed: false, blockedDismissed: true, waitingOnPerson: false })).toBeNull();
    expect(agentPill({ notice: { kind: 'none' }, healthy: true, loopback: 'prompt', askable: true, promptDismissed: false, blockedDismissed: true, waitingOnPerson: false })).toBe('prompt-working');
    expect(agentPill({ notice: { kind: 'escalated' }, healthy: false, loopback: 'denied', askable: true, promptDismissed: false, blockedDismissed: false, waitingOnPerson: false })).toBe('down');
  });

  it('counts as askable only on a computer that runs the in-page agent or waits on the person', () => {
    expect(loopbackAskable({ computer: true, mode: 'worker', recovery: 'none' })).toBe(true);
    expect(loopbackAskable({ computer: true, mode: 'loopback', recovery: 'needed' })).toBe(true);
    expect(loopbackAskable({ computer: true, mode: 'loopback', recovery: 'none' })).toBe(false);
    expect(loopbackAskable({ computer: false, mode: 'worker', recovery: 'needed' })).toBe(false);
  });
});

describe('outdated', () => {
  const IN: OutdatedInputs = { released: '0.9.2', installed: '0.8.7', types: { kind: 'agent-too-old', text: '' }, hashes: { agent: null, page: 'b81e44d2' }, refusedForVersion: false, selfUpdate: false, downloadUrl: 'u' };

  it('needs a mismatch and both versions', () => {
    expect(agentOutdated({ ...IN, types: { kind: 'in-step' } })).toBeNull();
    expect(agentOutdated({ ...IN, released: null })).toBeNull();
    expect(agentOutdated({ ...IN, types: null, refusedForVersion: true })?.kind).toBe('agent-behind');
  });

  it('tells which side is behind', () => {
    expect(agentOutdated(IN)).toMatchObject({ kind: 'agent-behind', installed: '0.8.7', required: '0.9.2', types: null });
    expect(agentOutdated({ ...IN, installed: '0.9.2', types: { kind: 'out-of-step', text: '' } })).toEqual({ kind: 'page-behind' });
    expect(agentOutdated({ ...IN, installed: '0.9.2', types: null, refusedForVersion: true })).toBeNull();
  });
});
