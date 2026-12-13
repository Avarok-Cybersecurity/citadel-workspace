import { describe, expect, it } from 'vitest';
import { permissionDialogOpen, retryDialogOpen, type PermissionDialogConditions, type RetryDialogConditions } from '../connection-retry-types';

// The one state in which the dialog is wanted: a connection failed, on a page that needs the
// agent, with nothing else already saying what is wrong.
const WANTED: RetryDialogConditions = {
  failed: true, online: true, agentRequired: true, restarting: false, browserStoreUnread: false, installedAgentRecovery: 'none', loopback: 'granted',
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
    expect(retryDialogOpen({ ...WANTED, browserStoreUnread: true })).toBe(false);
  });
});

// A working page that would use the installed agent, where Chrome refused local-network access.
const DENIED: PermissionDialogConditions = { retryDialogOpen: false, online: true, agentRequired: true, loopback: 'denied', askable: true, dismissed: false };

describe('the unasked permission-denied dialog', () => {
  it('opens where Chrome refused, on a page that would use the installed agent', () => {
    expect(permissionDialogOpen(DENIED)).toBe(true);
  });

  it('stays closed for a prompt (the pill asks), elsewhere, once put away, and beside the retry dialog', () => {
    expect(permissionDialogOpen({ ...DENIED, loopback: 'prompt' })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, loopback: 'granted' })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, askable: false })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, dismissed: true })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, retryDialogOpen: true })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, online: false })).toBe(false);
    expect(permissionDialogOpen({ ...DENIED, agentRequired: false })).toBe(false);
  });
});
