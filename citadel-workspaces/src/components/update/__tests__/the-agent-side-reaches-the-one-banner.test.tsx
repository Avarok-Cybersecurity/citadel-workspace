/**
 * The watcher (loaded lazily by the app, so the updater is off the landing page's critical path)
 * draws nothing itself: what the agent announces reaches the one update row. The announcement
 * arrives on the app's event emitter, as the agent's do.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { eventEmitter } from '@/lib/event-emitter';
import { available, fakeUpdater, type FakeUpdater } from '@/lib/agent-update/__tests__/fake-updater';
import { mountUpdates, pass, resetUpdates, site, updateRows } from './update-rig';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  resetUpdates();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('the agent update watcher', () => {
  it('shows nothing until an UpdateAvailable arrives, then the one banner', async () => {
    fakeUpdater(null);
    mountUpdates();
    await pass();
    expect(updateRows()).toBe(0);
    act(() => { eventEmitter.emit('websocket-message', { UpdateAvailable: available(true) }); });
    await pass();
    expect(screen.getByTestId('deploy-banner')).toHaveTextContent('Citadel Agent 0.9.0 is available');
    expect(updateRows()).toBe(1);
  });

  it('stays out of the way on the /agent page, which shows the same update in full', async () => {
    fakeUpdater(available(true));
    mountUpdates('/agent');
    await pass();
    expect(updateRows()).toBe(0);
    // NEGATIVE CONTROL: the same update, anywhere else, is the banner.
    cleanup();
    mountUpdates('/messages');
    await pass();
    expect(updateRows()).toBe(1);
  });

  it('names the site latest, not the release a stale agent offers, and asks the agent to catch up', async () => {
    site('0.13.0');
    const agent: FakeUpdater = fakeUpdater(available(true, '0.12.1'));
    agent.status = { ...agent.status, current: '0.11.0' };
    mountUpdates();
    await pass();
    const row: HTMLElement = screen.getByTestId('update-agent-download');
    expect(row).toHaveTextContent('Citadel Agent 0.13.0 is available');
    expect(row).not.toHaveTextContent('0.12.1');
    expect(screen.getByTestId('agent-update-download')).toHaveTextContent('Download 0.13.0');
    expect(agent.asked.map(([v]) => v)).toContain('UpdateCheckNow');
    // NEGATIVE CONTROL: once the agent has that release ready, the one press is offered for it.
    act(() => { eventEmitter.emit('websocket-message', { UpdateAvailable: { ...available(true, '0.13.0'), current: '0.11.0' } }); });
    await pass();
    expect(screen.getByTestId('deploy-reload')).toHaveTextContent('Update');
    expect(updateRows()).toBe(1);
  });
});
