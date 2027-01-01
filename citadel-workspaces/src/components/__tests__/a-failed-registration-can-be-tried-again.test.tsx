/**
 * A registration that failed says why on the form, where it stays, and offers Try again when the
 * same attempt could succeed. An address with no workspace behind it is named for what it is,
 * instead of the socket error it ends in.
 *
 * Doubled at the I/O seams (login-world.ts), as the other Join specs, and the page's fetch, which
 * the control plane answers.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('@/lib/websocket-service', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).websocketServiceDouble(orig));
vi.mock('@/lib/connection', () => ({ ConnectionManager: { getInstance: (): { handleAuthSuccess: () => Promise<void> } => ({ handleAuthSuccess: async (): Promise<void> => undefined }) } }));
vi.mock('@/lib/signup-follow-ups', () => ({ startSignupFollowUps: (): void => undefined }));
vi.mock('@/lib/sign-in', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).signInDouble(orig));
vi.mock('@/lib/admission', async (orig: () => Promise<Record<string, unknown>>) => (await import('./login-world')).admissionDouble(orig));

import { Join } from '../Join';
import { world } from '@/lib/sign-in/__tests__/helpers';
import { noSuchWorkspace, onControlPlane } from '@/lib/admission/__tests__/control-plane-page';
import { loginWorld as h } from './login-world';

const type = (id: string, value: string): void => { fireEvent.change(document.getElementById(id) as HTMLElement, { target: { value, name: id } }); };
const registers = (): number => h.w.agent.sent.filter(([v]) => v === 'Register').length;

const toAddress: Mock = vi.fn();
const submit = (serverAddress: string): void => {
  render(<MemoryRouter><Join onNext={vi.fn()} onBack={vi.fn()} onAddressStep={toAddress} serverAddress={serverAddress} serverPassword="" /></MemoryRouter>);
  type('fullName', 'Alice Example'); type('username', 'alice'); type('password', 'Horse-battery-9'); type('confirmPassword', 'Horse-battery-9');
  fireEvent.click(screen.getByTestId('join-submit'));
};

beforeEach(() => { h.w = world(false); });
afterEach(() => { h.w.stop(); h.discovered = null; vi.unstubAllGlobals(); document.head.replaceChildren(); });

describe('a failed registration', () => {
  it('says why on the form and offers Try again, which registers again and clears it', async () => {
    h.w.agent.failNextRegister = 'the server closed the connection';
    submit('citadel.example.com:12349');
    const again: HTMLElement = await within(await screen.findByTestId('join-failure')).findByRole('button', { name: 'Try again' });
    expect(screen.getByTestId('join-failure').textContent).toMatch(/the server closed the connection/);
    expect(registers()).toBe(1);

    fireEvent.click(again);
    await waitFor(() => expect(registers()).toBe(2));
    await waitFor(() => expect(h.w.agent.accounts.map((a) => a.username)).toContain('alice'));
    expect(screen.queryByTestId('join-failure')).toBeNull();
  });

  it('says there is no workspace at the address, where that is why', async () => {
    onControlPlane(() => noSuchWorkspace());
    h.w.agent.failNextRegister = 'Socket error: WebSocket error';
    submit('acmee.work.avarok.net');
    fireEvent.click(await screen.findByTestId('terms-agree'));
    fireEvent.click(screen.getByTestId('terms-accept'));
    const shown: HTMLElement = await screen.findByTestId('join-failure');
    expect(shown.textContent).toContain('There is no workspace at acmee.work.avarok.net.');
    expect(toAddress).not.toHaveBeenCalled();
    fireEvent.click(within(shown).getByRole('button', { name: 'Fix it' }));
    expect(toAddress).toHaveBeenCalledOnce();
  });
});
