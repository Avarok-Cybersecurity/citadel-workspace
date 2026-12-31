/**
 * The panel over an app whose session waits for a locked identity: it asks for no password itself but
 * opens the workspace's dialog, which holds every app's input. Unlocking asks the agent again,
 * the password goes to the agent alone, an unlock elsewhere opens it too, and an identity made
 * here is not used before its recovery phrase is written down. The agent's port is the only fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { IdentityGate } from '@/lib/citadel-apps/runtime/identity-gate';
import { fakePorts, NO_IDENTITY, refusal, type Calls, type Script } from '@/lib/sign-in-with-citadel/__tests__/fake-ports';
import type { AppEvent } from '@/lib/citadel-apps/sdk/generated/AppEvent';
import { pageInputHold } from '@/lib/citadel-apps/runtime/input-hold';
import AppIdentityPanel, { IdentityAgentContext } from '../AppIdentityPanel';
import { ELSEWHERE_MS } from '../use-identity-unlock';

const flush = (): Promise<void> => act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0); });

const ME: bigint = 42n;

interface Shown { gate: IdentityGate; asked: boolean[]; calls: Calls; script: Script }

const KEY: AppEvent = { ui_action: { id: 'x' } };
const type = (value: string): void => { fireEvent.change(screen.getByTestId('app-identity-password'), { target: { value } }); };
const press = async (id: string): Promise<void> => { fireEvent.click(screen.getByTestId(id)); await flush(); };

async function shown(script: Partial<Script>): Promise<Shown> {
  const gate: IdentityGate = new IdentityGate();
  const asked: boolean[] = [];
  void gate.locked(ME).then((again: boolean): void => { asked.push(again); });
  const fake: ReturnType<typeof fakePorts> = fakePorts(script);
  render(<IdentityAgentContext.Provider value={fake.ports.agent}><AppIdentityPanel gate={gate} appName="synchronized.work" /></IdentityAgentContext.Provider>);
  await flush();
  await press('app-identity-open');
  return { gate, asked, calls: fake.calls, script: fake.script };
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('a locked identity in an app’s place', () => {
  it('asks for the password only in the workspace’s dialog, which holds every app’s input while it is open', async () => {
    const r: Shown = await shown({});
    expect(screen.getByTestId('app-identity-panel').querySelector('input')).toBeNull();
    expect(screen.getByTestId('app-identity-dialog').contains(screen.getByTestId('app-identity-password'))).toBe(true);
    expect(pageInputHold.allows(KEY)).toBe(false);
    fireEvent.keyDown(screen.getByTestId('app-identity-password'), { key: 'Escape' });
    await flush();
    expect(screen.queryByTestId('app-identity-dialog')).toBeNull();
    expect(pageInputHold.allows(KEY)).toBe(true);
    expect(r.calls.unlock).toEqual([]);
    expect(screen.getByTestId('app-identity-open').textContent).toBe('Unlock');
  });

  it('is unlocked with one button, and the agent is then asked again', async () => {
    const r: Shown = await shown({});
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Unlock your Citadel identity');
    type('correct horse');
    await press('app-identity-unlock');
    expect(r.calls.unlock).toEqual([['correct horse', ME]]);
    expect(r.asked).toEqual([true]);
    expect(screen.getByTestId('app-identity-unlock').textContent).toBe('Connecting…');
  });

  it('a wrong password says so, asks nothing again, and can be typed again', async () => {
    const r: Shown = await shown({ unlock: refusal('wrong_password') });
    type('nope');
    await press('app-identity-unlock');
    expect(screen.getByRole('alert').textContent).toContain('does not unlock your identity');
    expect(r.asked).toEqual([]);
    r.script.unlock = { ok: true, outcome: { Unlocked: { id_fp: 'x' } } };
    await press('app-identity-unlock');
    expect(r.asked).toEqual([true]);
  });

  it('nothing typed goes to the field, not to the agent', async () => {
    const r: Shown = await shown({});
    await press('app-identity-unlock');
    expect(r.calls.unlock).toEqual([]);
    expect(document.activeElement).toBe(screen.getByTestId('app-identity-password'));
  });

  it('an unlock in another window opens it here, and what was typed stays while it waits', async () => {
    const r: Shown = await shown({});
    type('half');
    await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(ELSEWHERE_MS); });
    expect(r.asked).toEqual([true]);
    expect((screen.getByTestId('app-identity-password') as HTMLInputElement).value).toBe('half');
  });

  it('with none on this computer, one is made here and used only after its phrase is confirmed', async () => {
    const r: Shown = await shown({ status: NO_IDENTITY });
    for (const label of ['Unlock password', 'Type it again']) fireEvent.change(screen.getByLabelText(label), { target: { value: 'long enough' } });
    await press('sign-in-create');
    expect(r.calls.create).toEqual(['long enough']);
    expect(r.calls.unlock, 'made for this account').toEqual([['long enough', ME]]);
    await act(async (): Promise<void> => { await vi.advanceTimersByTimeAsync(3 * ELSEWHERE_MS); });
    expect(r.asked, 'the phrase is still on screen').toEqual([]);
    await press('sign-in-phrase-written');
    for (const input of screen.getAllByLabelText(/^Word \d+$/)) {
      const n: number = Number((input.previousElementSibling as HTMLElement).textContent?.replace('Word ', '')) - 1;
      fireEvent.change(input, { target: { value: `word${n}` } });
    }
    await press('sign-in-phrase-confirm');
    expect(r.asked).toEqual([true]);
  });
});
