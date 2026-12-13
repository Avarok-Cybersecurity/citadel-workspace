/**
 * Chrome's local-network prompt is explained before it appears, from the person's own click, and
 * a "no" leaves the page on the in-page agent with a message that says so.
 *
 * The notice, its hook and the dial ledger are real. jsdom has no Permissions API, so the browser's
 * is stood in for by an object that behaves as Chrome 153's does for `loopback-network`.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LoopbackPermissionNotice } from '../LoopbackPermissionNotice';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { createLoopbackDialLedger, type LoopbackDialLedger } from '@/lib/loopback-permission';
import { createValueStore, type ValueStore } from '@/lib/value-store';
import type { AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { LoopbackProbe } from '@/lib/mobile-onboarding/transport-choice';
import type { RecoveryState } from '@/lib/mobile-onboarding/installed-agent-recovery';
import { createBottomNoticeInset } from '@/lib/bottom-notice-inset';

class Status extends EventTarget {
  constructor(public state: PermissionState) { super(); }
  become(next: PermissionState): void { this.state = next; this.dispatchEvent(new Event('change')); }
}

const chrome = (status: Status): Permissions =>
  ({ query: async ({ name }: { name: string }): Promise<PermissionStatus> => {
    if (name !== 'loopback-network') throw new TypeError(`unknown ${name}`);
    return status as unknown as PermissionStatus;
  } }) as unknown as Permissions;

/** WebKit and Firefox: a Permissions API that knows no local-network permission (a TypeError per name). */
const noSuchPermission: Permissions = ({ query: async ({ name }: { name: string }): Promise<PermissionStatus> => { throw new TypeError(`unknown ${name}`); } }) as unknown as Permissions;

interface Rig { asks: number; reloads: number; mode: ValueStore<AgentMode>; dials: LoopbackDialLedger }

function show(status: Status | null | 'webkit', opts: { isComputer?: boolean; mode?: AgentMode; answer?: LoopbackProbe; recovery?: RecoveryState } = {}): Rig {
  const rig: Rig = { asks: 0, reloads: 0, mode: createValueStore<AgentMode>('test-mode', opts.mode ?? 'worker'), dials: createLoopbackDialLedger() };
  render(
    <LoopbackPermissionNotice
      recovery={createValueStore<RecoveryState>('test-recovery', opts.recovery ?? 'none')}
      inset={createBottomNoticeInset()}
      permissions={status === null ? undefined : status === 'webkit' ? noSuchPermission : chrome(status)}
      isComputer={opts.isComputer ?? true}
      mode={rig.mode}
      dials={rig.dials}
      ask={async (): Promise<LoopbackProbe> => { rig.asks += 1; rig.dials.dialled('prompt'); return opts.answer ?? 'silent'; }}
      reload={(): void => { rig.reloads += 1; }}
    />,
  );
  return rig;
}

describe('the local-network prompt, explained first', () => {
  it('explains the prompt and raises it only when the person asks', async () => {
    const rig: Rig = show(new Status('prompt'));
    expect(await screen.findByText(AGENT_SETUP_COPY.loopbackNotice.promptHeading)).toBeTruthy();
    expect(rig.asks).toBe(0);
    await act(async () => { fireEvent.click(screen.getByTestId('loopback-permission-ask')); });
    expect(rig.asks).toBe(1);
  });

  it('says no agent answered when the dial found none, and keeps the in-page agent', async () => {
    show(new Status('prompt'), { answer: 'silent' });
    const ask: HTMLElement = await screen.findByTestId('loopback-permission-ask');
    await act(async () => { fireEvent.click(ask); });
    expect(screen.getByText(AGENT_SETUP_COPY.loopbackNotice.notFound)).toBeTruthy();
  });

  it('reloads on a grant after a dial waited on the prompt', async () => {
    const status: Status = new Status('prompt');
    const rig: Rig = show(status);
    const ask: HTMLElement = await screen.findByTestId('loopback-permission-ask');
    await act(async () => { fireEvent.click(ask); });
    act(() => status.become('granted'));
    expect(rig.reloads).toBe(1);
    expect(screen.queryByTestId('loopback-permission-notice')).toBeNull();
  });

  it('says plainly that a "no" leaves Citadel running in the tab, with how to allow it', async () => {
    const status: Status = new Status('prompt');
    show(status);
    await screen.findByTestId('loopback-permission-notice');
    act(() => status.become('denied'));
    expect(screen.getByText(AGENT_SETUP_COPY.loopbackNotice.deniedHeading)).toBeTruthy();
    expect(screen.getByText(AGENT_SETUP_COPY.loopbackNotice.deniedBody)).toBeTruthy();
    expect(screen.queryByTestId('loopback-permission-ask')).toBeNull();
  });

  it('shows nothing on the installed agent, on a phone, granted, or where the browser has no such permission', async () => {
    show(new Status('prompt'), { mode: 'loopback' });
    show(new Status('prompt'), { isComputer: false });
    show(new Status('granted'));
    show(null);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('loopback-permission-notice')).toBeNull();
  });

  it('WebKit (and Firefox): no explainer, on the in-page agent or waiting on the person -- no prompt exists there', async () => {
    show('webkit');
    show('webkit', { mode: 'undecided', recovery: 'needed' });
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('loopback-permission-notice')).toBeNull();
  });

  it('explains the prompt while the page waits on the person for a known desktop agent', async () => {
    show(new Status('prompt'), { mode: 'undecided', recovery: 'needed' });
    expect(await screen.findByTestId('loopback-permission-notice')).toBeTruthy();
  });
});
