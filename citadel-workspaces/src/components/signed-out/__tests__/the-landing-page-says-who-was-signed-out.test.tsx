/**
 * The landing page says which accounts the server signed out while no page was open.
 *
 * The agent keeps a give-up in GetSessions' `signed_out` until the account signs
 * in again. Before, such an account just vanished and nothing said why.
 *
 * MOCKS, and why: `@/lib/connection` is the agent's WebSocket, which a unit test
 * does not have; its GetSessions answer is the input under test. The hook, the
 * copy and the notice are the real code.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ActiveSessionsResult } from '@/lib/connection/queries';
import type { SignedOutSession } from 'citadel-workspace-client-ts';

const agent: { answer: ActiveSessionsResult; answered: number } = vi.hoisted(() => ({
  answer: { ok: true, sessions: [], signedOut: [] } as ActiveSessionsResult,
  answered: 0,
}));
vi.mock('@/lib/connection', () => ({
  connectionManager: {
    waitForReady: async (): Promise<void> => {},
    getActiveSessionsResult: async (): Promise<ActiveSessionsResult> => { agent.answered++; return agent.answer; },
  },
}));

import { MemoryRouter } from 'react-router-dom';
import type { SettledStore } from '@/components/ui/hot-button';
import { SignedOutNotice } from '../SignedOutNotice';
import { agentNeededNotice, signedOutNotice } from '../signed-out-copy';

function memoryStore(): SettledStore {
  const data: Map<string, unknown> = new Map();
  return { get: async (k: string): Promise<unknown> => data.get(k), put: async (k: string, v: unknown): Promise<void> => { data.set(k, v); } };
}

const alice: SignedOutSession = { cid: 7n, username: 'alice', reason: 'CID not registered to this node' };
const bob: SignedOutSession = { cid: 9n, username: 'bob', reason: 'no answer from the server in 600s' };

// Most cases: no card on the first screen names these accounts, so the line is theirs to say.
const NONE_ON_CARDS: ReadonlySet<string> = new Set<string>();

afterEach(cleanup);

describe('one sign-out, said once', () => {
  // The first screen's card already says "Signed out" on the account and is its way back in.
  it('leaves out an account whose card already says it, and names the rest', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [alice, bob] };
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={new Set(['alice'])} /></MemoryRouter>);
    expect((await screen.findByTestId('signed-out-notice')).textContent).toBe(signedOutNotice(['bob']));
  });

  it('says nothing when every one is on a card', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [alice, bob] };
    agent.answered = 0;
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={new Set(['alice', 'bob'])} /></MemoryRouter>);
    await vi.waitFor((): void => { expect(agent.answered).toBe(1); });
    await act(async (): Promise<void> => {});
    expect(screen.queryByTestId('signed-out-notice')).toBeNull();
  });
});

describe('the landing page’s signed-out notice', () => {
  it('names the one account the server signed out', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [alice] };
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={NONE_ON_CARDS} /></MemoryRouter>);
    const notice: HTMLElement = await screen.findByTestId('signed-out-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toBe(signedOutNotice(['alice']));
    expect(notice.textContent).toContain('alice was signed out. Sign in again');
  });

  it('names several', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [alice, bob] };
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={NONE_ON_CARDS} /></MemoryRouter>);
    expect((await screen.findByTestId('signed-out-notice')).textContent).toContain('2 accounts (alice, bob) were signed out');
  });

  it.each<[string, ActiveSessionsResult]>([
    ['nobody was signed out', { ok: true, sessions: [], signedOut: [] }],
    // The failed answer carries a name so that reading it anyway would show.
    ['the agent could not be asked', { ok: false, sessions: [], signedOut: [alice] }],
  ])('says nothing when %s', async (_why: string, answer: ActiveSessionsResult): Promise<void> => {
    agent.answer = answer;
    agent.answered = 0;
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={NONE_ON_CARDS} /></MemoryRouter>);
    // Absence proves nothing until the agent has answered and React has rendered it.
    await vi.waitFor((): void => { expect(agent.answered).toBe(1); });
    await act(async (): Promise<void> => {});
    expect(screen.queryByTestId('signed-out-notice')).toBeNull();
  });
});

describe('an account only the installed agent can continue', () => {
  const carol: SignedOutSession = { cid: 11n, username: 'carol', reason: 'no browser endpoint', reason_code: 'no_web_endpoint' };

  it('asks for the Citadel Agent, with the download, and is not called signed out', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [carol] };
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={NONE_ON_CARDS} /></MemoryRouter>);
    const notice: HTMLElement = await screen.findByTestId('agent-needed-notice');
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent).toContain(agentNeededNotice(['carol']));
    expect(notice.textContent).toContain('Start the Citadel Agent to continue this account');
    expect(screen.getByTestId('agent-needed-download').getAttribute('href')).toBe('/agent');
    expect(screen.queryByTestId('signed-out-notice')).toBeNull();
  });

  it('is said beside the accounts the server did sign out', async (): Promise<void> => {
    agent.answer = { ok: true, sessions: [], signedOut: [alice, carol] };
    render(<MemoryRouter><SignedOutNotice store={memoryStore()} onCards={NONE_ON_CARDS} /></MemoryRouter>);
    expect((await screen.findByTestId('signed-out-notice')).textContent).toBe(signedOutNotice(['alice']));
    expect(screen.getByTestId('agent-needed-notice').textContent).toContain('carol');
  });
});
