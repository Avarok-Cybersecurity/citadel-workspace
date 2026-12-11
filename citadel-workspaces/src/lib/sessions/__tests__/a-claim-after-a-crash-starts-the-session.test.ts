/**
 * The app's own wiring of activate-after-recovery.ts, up to the startup it is for: its unit test
 * passes the dependencies in, so a wiring that activated nothing left every test green.
 *
 * Mocked: the tab's session record, which is kept in IndexedDB (jsdom has none), and the startup
 * sequence, which asks an agent.
 */
import { describe, it, expect, vi, type Mock } from 'vitest';

const runStartupSequence: Mock = vi.hoisted(() => vi.fn(async (): Promise<void> => undefined));
vi.mock('@/lib/session-startup-sequence', () => ({ runStartupSequence }));
vi.mock('@/lib/tab-context', async (original: () => Promise<typeof import('@/lib/tab-context')>) => ({
  ...(await original()),
  getSelectedUser: async (): Promise<unknown> => ({ selectedCid: 42n, selectedUsername: 'alice', selectedServerAddress: 'work.example.net' }),
}));

import '@/lib/session-startup-service';
import { eventEmitter } from '@/lib/event-emitter';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { applyAgentSocketState } from '@/lib/multi-instance/agent-socket-state';
import { SESSION_CLAIMED } from '@/lib/multi-instance/claim-relay';

describe('a session claimed after the in-page agent died', () => {
  it('is started again, as after a reload', async () => {
    agentMode.set('worker');
    applyAgentSocketState({ up: false });
    applyAgentSocketState({ up: true });
    eventEmitter.emit(SESSION_CLAIMED, { cid: 42n });
    await vi.waitFor((): void => {
      expect(runStartupSequence).toHaveBeenCalledWith(
        { cid: '42', username: 'alice', serverAddress: 'work.example.net', activationType: 'claim' }, expect.any(Function));
    });
    expect(runStartupSequence).toHaveBeenCalledTimes(1);
  });
});
