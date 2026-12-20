/**
 * The update surface as the app mounts it, for tests: the lazily loaded watcher that feeds the
 * agent's side, and the row the banner stack draws, over the real stores. The agent is the fake
 * updater (lib/agent-update/__tests__/fake-updater.ts); nothing else is replaced.
 */
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi } from 'vitest';
import { AgentUpdateWatcher } from '@/components/agent-update/AgentUpdateWatcher';
import { agentFacts } from '@/lib/agent-update/agent-facts';
import { releasedAgent } from '@/lib/agent-update/released-agent';
import { restartPhase } from '@/lib/agent-update/restart-controller';
import { pageTypesHash } from '@/lib/agent-update/types-step';
import { agentUpdate, updaterSettings } from '@/lib/agent-update/update-state';
import { clearDeployNoticeForTests } from '@/lib/pwa/deploy-notice';
import { tellUpdateProgress } from '@/lib/pwa/update-progress';
import { agentSide, dismissedAgentVersion } from '@/lib/update/agent-side';
import { AUTO_TAKEN_KEY } from '@/lib/update/auto-take';
import { NO_AGENT_SIDE } from '@/lib/update/update-surface';
// Loaded up front: the row loads it lazily, and a test's fake clock cannot wait for a first load.
import '../UpdateAgentRow';
import { UpdateSurfaceRow } from '../UpdateSurfaceRow';
import { useUpdateSurface } from '../use-update-surface';

/** Every row the surface can draw. There is never more than one. */
export const ANY_UPDATE_ROW: string = '[data-testid="deploy-banner"], [data-testid="update-incompatible"], [data-testid="update-agent-download"]';

export function updateRows(): number {
  return document.querySelectorAll(ANY_UPDATE_ROW).length;
}

function Stack(): JSX.Element | null {
  return <UpdateSurfaceRow surface={useUpdateSurface()} />;
}

export function mountUpdates(path: string = '/messages'): void {
  render(<MemoryRouter initialEntries={[path]}><AgentUpdateWatcher /><Stack /></MemoryRouter>);
}

export function resetUpdates(): void {
  agentUpdate.set(null);
  updaterSettings.set(null);
  releasedAgent.set(null);
  restartPhase.set({ kind: 'idle' });
  agentFacts.set({});
  pageTypesHash.set(null);
  agentSide.set(NO_AGENT_SIDE);
  dismissedAgentVersion.set(null);
  tellUpdateProgress({ kind: 'reset' });
  clearDeployNoticeForTests();
  window.sessionStorage.removeItem(AUTO_TAKEN_KEY);
}

/** Let promises and timers due within `ms` run, and any lazily loaded row arrive. */
export async function pass(ms: number = 0): Promise<void> {
  await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ms); });
  // The lazy row is asked for when React renders, which is as the act above ends.
  await act(async (): Promise<void> => { await vi.dynamicImportSettled(); });
  await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); });
}

/** The site's /version.json, naming `agent` as the latest release. */
export function site(agent: string): void {
  vi.stubGlobal('fetch', vi.fn(async (): Promise<Response> =>
    new Response(JSON.stringify({ entry: '/assets/index-x.js', seq: 1, agent }), { status: 200 })));
}
