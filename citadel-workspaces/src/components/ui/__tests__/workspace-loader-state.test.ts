/**
 * What the workspace loader shows, and when it gives up for /connect.
 *
 * Live: a page reloaded while the agent was reconnecting to its server timed out
 * and sent the user to /connect -- where signing in cannot help, because the
 * agent is already bringing the session back -- or sat on "taking longer than
 * expected". While the agent says it is reconnecting, that is what the loader
 * says, and it waits.
 */
import { describe, it, expect } from 'vitest';
import { HEALING_MESSAGE, LOCKED_TREE_NOTICE, loaderView, shouldLeaveForConnect, type LoaderInputs } from '../workspace-loader-state';
import { NO_RETRIES, type RetryState } from '@/lib/reconnect/retry-progress';

const TIMED_OUT: LoaderInputs = {
  isLoading: true,
  isAutoClaiming: false,
  loadingTimeout: true,
  hasConnection: null,
  workspaceDataTimeout: false,
  heldElsewhere: false,
  reconnectingTo: null,
  retries: NO_RETRIES,
  keptTree: false,
  keptTreeLocked: false,
  refused: false,
  outage: null,
};

describe('the workspace loader', () => {
  it('leaves for /connect when nothing is connected after the timeout', () => {
    expect(shouldLeaveForConnect(TIMED_OUT)).toBe(true);
  });

  it('waits instead while the agent is reconnecting the session', () => {
    expect(shouldLeaveForConnect({ ...TIMED_OUT, reconnectingTo: 'acme.work.example.net' })).toBe(false);
  });

  it('says it is reconnecting, and to where, rather than "taking longer than expected"', () => {
    const view: ReturnType<typeof loaderView> = loaderView({
      ...TIMED_OUT,
      hasConnection: true,
      workspaceDataTimeout: true,
      reconnectingTo: 'acme.work.example.net',
    });
    expect(view).toEqual({ kind: 'spinner', message: 'Reconnecting to acme.work.example.net…', showConnectButton: false, retry: null });
  });

  // It span "Workspace data is taking longer than expected..." for ever, beside a button to /connect.
  it('says the service failed, as the whole page, when data never came on a connection that is up', () => {
    expect(loaderView({ ...TIMED_OUT, hasConnection: true, workspaceDataTimeout: true })).toEqual({
      kind: 'unavailable',
      outage: 'workspace-timeout',
    });
  });

  // The control: while the agent says it is reconnecting, or a claim is under way, that same
  // silence is still a wait, not a failure.
  it('still waits on silence the agent or a claim accounts for', () => {
    const silent: LoaderInputs = { ...TIMED_OUT, hasConnection: true, workspaceDataTimeout: true };
    expect(loaderView({ ...silent, reconnectingTo: 'acme.work.example.net' }).kind).toBe('spinner');
    expect(loaderView({ ...silent, isAutoClaiming: true }).kind).toBe('spinner');
  });

  it('shows the outage in place of a loaded workspace, a kept tree and the spinner alike', () => {
    for (const under of [{ isLoading: false }, { reconnectingTo: 'acme.work.example.net', keptTree: true }, {}] satisfies Array<Partial<LoaderInputs>>) {
      expect(loaderView({ ...TIMED_OUT, ...under, outage: 'reconnect-slow' })).toEqual({ kind: 'unavailable', outage: 'reconnect-slow' });
      // The control: with no outage each of them is what it always was.
      expect(loaderView({ ...TIMED_OUT, ...under }).kind).not.toBe('unavailable');
    }
  });

  it('does not leave for /connect from under an outage, and a refusal still outranks it', () => {
    expect(shouldLeaveForConnect({ ...TIMED_OUT, outage: 'server-unreachable' })).toBe(false);
    expect(loaderView({ ...TIMED_OUT, outage: 'server-unreachable', refused: true })).toEqual({ kind: 'refused' });
  });

  it('renders the workspace once it has loaded', () => {
    expect(loaderView({ ...TIMED_OUT, isLoading: false })).toEqual({ kind: 'ready' });
  });

  it('offers the takeover when another browser holds the session', () => {
    expect(loaderView({ ...TIMED_OUT, heldElsewhere: true })).toEqual({ kind: 'held-elsewhere' });
    expect(shouldLeaveForConnect({ ...TIMED_OUT, heldElsewhere: true })).toBe(false);
  });

  it('opens the workspace, offline, while the agent reconnects and this device kept the tree', () => {
    expect(loaderView({ ...TIMED_OUT, reconnectingTo: 'acme.work.example.net', keptTree: true })).toEqual({ kind: 'ready' });
  });

  it('says the kept tree is locked, and waits, when it is sealed with no key here', () => {
    const view: ReturnType<typeof loaderView> = loaderView({ ...TIMED_OUT, reconnectingTo: 'acme.work.example.net', keptTreeLocked: true });
    expect(view).toEqual({ kind: 'spinner', message: expect.stringContaining(LOCKED_TREE_NOTICE), showConnectButton: false, retry: null });
  });

  it('never opens on the kept tree while the link is up', () => {
    expect(loaderView({ ...TIMED_OUT, hasConnection: true, workspaceDataTimeout: true, keptTree: true }).kind).not.toBe('ready');
  });
});

/**
 * Under managed links a server outage is a heal the protocol makes itself; the agent reports only
 * its retries, never a re-dial. A workspace loading meanwhile reached the timeout page.
 */
describe('the workspace loader while a managed link heals', () => {
  const HEALING: RetryState = { ...NO_RETRIES, ServerLink: { target: 'ServerLink', attempt: 3, nextAt: 1_700_000_008_000 } };
  const SILENT: LoaderInputs = { ...TIMED_OUT, hasConnection: true, workspaceDataTimeout: true };

  it('says it is reconnecting, with the attempt and the next try, never the timeout page', () => {
    expect(loaderView({ ...SILENT, retries: HEALING })).toEqual({
      kind: 'spinner', message: HEALING_MESSAGE, showConnectButton: false, retry: HEALING.ServerLink,
    });
    expect(shouldLeaveForConnect({ ...TIMED_OUT, retries: HEALING })).toBe(false);
  });

  it('opens on the kept tree, as during a re-dial', () => {
    expect(loaderView({ ...TIMED_OUT, retries: HEALING, keptTree: true })).toEqual({ kind: 'ready' });
  });

  // The control: the network watch's retries say nothing about the link, so the same silence is the timeout page.
  it('still shows the timeout page for a retry that is not the link\'s', () => {
    const watching: RetryState = { ...NO_RETRIES, NetworkWatch: { target: 'NetworkWatch', attempt: 3, nextAt: null } };
    expect(loaderView({ ...SILENT, retries: watching })).toEqual({ kind: 'unavailable', outage: 'workspace-timeout' });
  });
});
