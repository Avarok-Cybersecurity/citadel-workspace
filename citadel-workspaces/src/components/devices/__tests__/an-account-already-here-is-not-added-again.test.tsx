/**
 * "Sign in with another device" asks first whether the account was ever on this device, and goes
 * no further for one that is. The agent's account list is
 * handed in (its read over the socket is the I/O seam); the question and what follows it are real.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AgentAccount } from '@/lib/admission/account-servers';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { AddingHeldAccount } from '../AddingHeldAccount';
import { LoginWithDevice } from '../LoginWithDevice';

const stored: { read: () => Promise<AgentAccount[]> } = vi.hoisted(() => ({ read: async () => [] }));
vi.mock('@/lib/accounts/agent-accounts', () => ({ askAgentAccounts: (): Promise<AgentAccount[]> => stored.read() }));

const ANA: AgentAccount = { cid: 4n, username: 'ana', server: 'acme.work.avarok.net' } as AgentAccount;

function shown(accounts: () => Promise<AgentAccount[]>): Mock {
  const onBack: Mock = vi.fn();
  render(<AddingHeldAccount accounts={accounts} onBack={onBack}><p data-testid="pairing">pairing</p></AddingHeldAccount>);
  return onBack;
}

describe('adding an account from another device', () => {
  it('stops for one this device already holds', async () => {
    const onBack: Mock = shown(async () => [ANA]);
    expect(await screen.findByTestId('held-account-question')).toHaveTextContent('ana');
    expect(screen.getByTestId('held-account-question')).toHaveTextContent('signed out here, or if this device was removed');
    expect(screen.queryByTestId('pairing')).toBeNull();
    fireEvent.click(screen.getByTestId('held-account-same'));
    expect(document.activeElement).toBe(screen.getByText(/can't be added again to a device it was on/));
    expect(document.activeElement).toHaveTextContent('If this device was removed from the account, leave it as it is until the next update');
    expect(screen.queryByTestId('pairing')).toBeNull();
    fireEvent.click(screen.getByTestId('held-account-back'));
    expect(onBack).toHaveBeenCalledOnce();
  });

  it('goes on for another account', async () => {
    shown(async () => [ANA]);
    fireEvent.click(await screen.findByTestId('held-account-another'));
    expect(screen.getByTestId('pairing')).toBeInTheDocument();
  });

  it('asks nothing on a device that holds none', async () => {
    shown(async () => []);
    expect(await screen.findByTestId('pairing')).toBeInTheDocument();
  });

  it('leaves the keyboard where it is when nothing was asked', async () => {
    stored.read = async (): Promise<AgentAccount[]> => [];
    render(<LoginWithDevice securitySettings={getDefaultSecuritySettings()} onNext={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByTestId('pairing-device-label')).not.toBe(document.activeElement);
  });

  it('still asks where the accounts could not be read', async () => {
    shown(async () => { throw new Error('no answer'); });
    expect(await screen.findByTestId('held-account-question')).toBeInTheDocument();
    expect(screen.queryByTestId('pairing')).toBeNull();
  });

  it('is asked on the sign-in screen itself, before any code is shown', async () => {
    stored.read = async (): Promise<AgentAccount[]> => [ANA];
    render(<LoginWithDevice securitySettings={getDefaultSecuritySettings()} onNext={vi.fn()} onBack={vi.fn()} />);
    expect(await screen.findByTestId('held-account-question')).toBeInTheDocument();
    expect(screen.queryByTestId('pairing-show-code')).toBeNull();
    fireEvent.click(screen.getByTestId('held-account-another'));
    expect(screen.getByTestId('pairing-show-code')).toBeInTheDocument();
    expect(document.activeElement).toBe(screen.getByTestId('pairing-device-label'));
  });
});
