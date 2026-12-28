/**
 * What a failed hand-over leaves behind. Mocked: the hand-over itself (its own tests run it over the
 * library) and the page's socket, which has no agent here; the pin and the watch are what is asked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HandoverRefusedError } from 'citadel-internal-service-wasm-client';

const calls: string[] = vi.hoisted(() => []);
let failure: unknown = null;

vi.mock('../../mobile-onboarding/installed-agent-handover', async (original) => ({ ...await original<object>(), handOverThisPage: async (): Promise<never> => { throw failure; } }));
vi.mock('../../mobile-onboarding/lane-seams', () => ({ mobileSeam: () => async (): Promise<{ durable: boolean }> => ({ durable: true }) }));
vi.mock('../../mobile-onboarding/resolve-agent-transport', () => ({ pinTransport: (mode: string | null): void => { calls.push(`pin ${mode}`); }, installedAgentIsTheWriter: (): void => undefined }));
vi.mock('../../mobile-onboarding/page-installed-watch', () => ({ watchForItAgain: async (): Promise<void> => { calls.push('watch'); } }));
vi.mock('../../mobile-onboarding/agent-mode', () => ({ agentMode: { get: (): string => 'worker' } }));
vi.mock('../../multi-instance', () => ({ instanceManager: { isLeader: true } }));
vi.mock('../../websocket-service', () => ({ websocketService: { client: null, initOps: {} } }));
vi.mock('../kept-things-move', () => ({ keptThingsMove: (): { steps: object; toWriter(): void } => ({ steps: {}, toWriter: (): void => undefined }) }));
vi.mock('../handover-not-done', () => ({ saysTheBrowserKeepsTheAccounts: (): void => { calls.push('said'); } }));

import { handOverToTheInstalledAgent } from '../installed-agent-handover-wiring';

describe('a hand-over that did not happen', () => {
  beforeEach(() => { calls.length = 0; });

  it('is tried again where the agent stopped answering', async () => {
    failure = new Error('ImportAccountRecords: no answer within 30000 ms');
    await handOverToTheInstalledAgent();
    expect(calls).toEqual(['said', 'pin null', 'watch']);
  });

  it('is not where the agent refused', async () => {
    failure = new HandoverRefusedError('TwoWriters', 'both changed it', null);
    await handOverToTheInstalledAgent();
    expect(calls).toEqual(['said', 'pin worker']);
  });
});
