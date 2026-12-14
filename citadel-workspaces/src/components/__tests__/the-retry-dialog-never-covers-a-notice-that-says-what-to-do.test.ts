import { describe, expect, it } from 'vitest';
import { permissionDialogOpen, retryDialogOpen, type PermissionDialogConditions, type RetryDialogConditions } from '../connection-retry-types';

// The one state in which the dialog is wanted: a connection failed, on a page that needs the
// agent, with nothing else already saying what is wrong.
const WANTED: RetryDialogConditions = {
  failed: true, online: true, agentRequired: true, restarting: false, firstScreenWaiting: false, browserStoreUnread: false, installedAgentRecovery: 'none', loopback: 'granted',
};

describe('the connection retry dialog', () => {
  it('opens for a failed connection with nothing else saying why', () => {
    expect(retryDialogOpen(WANTED)).toBe(true);
  });

  it('opens for a known installed agent the page could not reach: its state is the menu-bar recovery', () => {
    expect(retryDialogOpen({ ...WANTED, installedAgentRecovery: 'needed' })).toBe(true);
  });

  it('stays closed while Chrome has still to ask, where the pill says to choose Allow', () => {
    expect(retryDialogOpen({ ...WANTED, installedAgentRecovery: 'needed', loopback: 'prompt' })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, loopback: 'prompt' })).toBe(true);
  });

  it('stays closed for each other condition that already has its own notice', () => {
    expect(retryDialogOpen({ ...WANTED, failed: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, online: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, agentRequired: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, restarting: true })).toBe(false);
    // The first screen's card, waiting for a first agent: its line says so until the agent grace.
    expect(retryDialogOpen({ ...WANTED, firstScreenWaiting: true })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, browserStoreUnread: true })).toBe(false);
  });
});

// A working page where Chrome refused local-network access and the "blocked" pill was pressed.
const DENIED: PermissionDialogConditions = { retryDialogOpen: false, online: true, agentRequired: true, loopback: 'denied', requested: true };

describe('the permission-denied dialog while the in-page agent works', () => {
  it('opens when the blocked pill asks for it', () => {
    expect(permissionDialogOpen(DENIED)).toBe(true);
  });

  it('never opens unasked; nor for a prompt, once access is allowed, or beside the retry dialog', () => {
    expect(permissionDialogOpen({ ...DENIED, requested: false })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, loopback: 'prompt' })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, loopback: 'granted' })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, retryDialogOpen: true })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, online: false })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, agentRequired: false })).toBe(false);
  });
});

describe('when no agent works at all and Chrome refused', () => {
  it('the retry dialog opens by itself (it shows the permission-denied state, which ranks first)', () => {
    expect(retryDialogOpen({ ...WANTED, loopback: 'denied' })).toBe(true);
  });
});
