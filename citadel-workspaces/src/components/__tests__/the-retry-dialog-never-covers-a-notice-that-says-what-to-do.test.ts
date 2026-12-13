import { describe, expect, it } from 'vitest';
import { retryDialogOpen, type RetryDialogConditions } from '../connection-retry-types';

// The one state in which the dialog is wanted: a connection failed, on a page that needs the
// agent, with nothing else already saying what is wrong.
const WANTED: RetryDialogConditions = {
  failed: true, online: true, agentRequired: true, restarting: false, browserStoreUnread: false, installedAgentRecovery: 'none',
};

describe('the connection retry dialog', () => {
  it('opens for a failed connection with nothing else saying why', () => {
    expect(retryDialogOpen(WANTED)).toBe(true);
  });

  it('stays closed while a known installed agent is being recovered from the menu bar', () => {
    // RecoverInstalledAgentNotice offers the one action; this dialog would cover it with a
    // download of the agent the person already has, and a retry countdown.
    expect(retryDialogOpen({ ...WANTED, installedAgentRecovery: 'needed' })).toBe(false);
  });

  it('stays closed for each other condition that already has its own notice', () => {
    expect(retryDialogOpen({ ...WANTED, failed: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, online: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, agentRequired: false })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, restarting: true })).toBe(false);
    expect(retryDialogOpen({ ...WANTED, browserStoreUnread: true })).toBe(false);
  });
});
