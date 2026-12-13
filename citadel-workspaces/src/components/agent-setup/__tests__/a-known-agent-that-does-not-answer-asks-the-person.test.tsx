/**
 * Option 3 on screen: when a desktop agent known here does not answer, the page says to open
 * Citadel from the menu bar, offers to try again, and takes over in this tab only on the person's
 * explicit choice. Where Chrome's permission is what blocks it, the explainer speaks instead.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { RecoverInstalledAgentNotice } from '../RecoverInstalledAgentNotice';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { createLoopbackDialLedger } from '@/lib/loopback-permission';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { createBottomNoticeInset, type BottomNoticeInset } from '@/lib/bottom-notice-inset';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';

const chromeReading = (state: PermissionState): Permissions =>
  ({ query: async (): Promise<PermissionStatus> => Object.assign(new EventTarget(), { state }) as unknown as PermissionStatus }) as unknown as Permissions;

interface Rig { tries: number; chose: number; recovery: ValueStore<RecoveryState>; inset: BottomNoticeInset }

function show(opts: { state?: RecoveryState; permissions?: Permissions; isComputer?: boolean; answerFixes?: boolean } = {}): Rig {
  const rig: Rig = { tries: 0, chose: 0, recovery: createValueStore<RecoveryState>('test', opts.state ?? 'needed'), inset: createBottomNoticeInset() };
  render(
    <RecoverInstalledAgentNotice
      recovery={rig.recovery}
      permissions={opts.permissions}
      dials={createLoopbackDialLedger()}
      isComputer={opts.isComputer ?? true}
      tryAgain={async (): Promise<void> => { rig.tries += 1; if (opts.answerFixes === true) rig.recovery.set('none'); }}
      useBrowser={(): void => { rig.chose += 1; rig.recovery.set('none'); }}
      reload={(): void => undefined}
      inset={rig.inset}
    />,
  );
  return rig;
}

describe('a known desktop agent that does not answer', () => {
  it('says to open Citadel from the menu bar, as the one action', async () => {
    const rig: Rig = show();
    expect(await screen.findByRole('heading', { name: AGENT_SETUP_COPY.recoverAgent.title })).toBeTruthy();
    expect(screen.getByText(AGENT_SETUP_COPY.recoverAgent.sentence)).toBeTruthy();
    expect(rig.inset.px.get()).toBeGreaterThan(0);
  });

  it('tries again on request, and says so when it is still unanswered', async () => {
    const rig: Rig = show();
    await act(async () => { fireEvent.click(await screen.findByTestId('recover-installed-agent-retry')); });
    expect(rig.tries).toBe(1);
    expect(screen.getByText(AGENT_SETUP_COPY.recoverAgent.stillNotFound)).toBeTruthy();
  });

  it('goes away once a retry reaches the agent, and clears what it covered', async () => {
    const rig: Rig = show({ answerFixes: true });
    await act(async () => { fireEvent.click(await screen.findByTestId('recover-installed-agent-retry')); });
    expect(screen.queryByTestId('recover-installed-agent')).toBeNull();
    expect(rig.inset.px.get()).toBe(0);
  });

  it('takes over in this tab only on the explicit choice', async () => {
    const rig: Rig = show();
    expect(rig.chose).toBe(0);
    await act(async () => { fireEvent.click(await screen.findByTestId('recover-installed-agent-use-browser')); });
    expect(rig.chose).toBe(1);
    expect(screen.queryByTestId('recover-installed-agent')).toBeNull();
  });

  it('stays hidden when nothing waits on the person, on a phone, or where the permission blocks (the explainer speaks)', async () => {
    show({ state: 'none' });
    show({ isComputer: false });
    show({ permissions: chromeReading('prompt') });
    show({ permissions: chromeReading('denied') });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('recover-installed-agent')).toBeNull();
  });
});
