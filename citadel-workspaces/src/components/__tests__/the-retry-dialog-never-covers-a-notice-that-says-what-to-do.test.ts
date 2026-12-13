import { describe, expect, it } from 'vitest';
import { retryDialogOpen, type RetryDialogConditions } from '../connection-retry-types';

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

  it('stays closed while Chrome has still to ask, where the permission notice explains the prompt', () => {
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
