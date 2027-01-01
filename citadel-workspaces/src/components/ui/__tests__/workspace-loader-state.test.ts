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
import { LOCKED_TREE_NOTICE, loaderView, shouldLeaveForConnect, type LoaderInputs } from '../workspace-loader-state';

const TIMED_OUT: LoaderInputs = {
  isLoading: true,
  hasWorkspace: false,
  isAutoClaiming: false,
  loadingTimeout: true,
  hasConnection: null,
  workspaceDataTimeout: false,
  heldElsewhere: false,
  reconnectingTo: null,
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

  it('says calmly that it is opening the workspace, and stays, while the session is being claimed', () => {
    const claiming: LoaderInputs = { ...TIMED_OUT, isAutoClaiming: true };
    expect(shouldLeaveForConnect(claiming)).toBe(false);
    expect(loaderView(claiming)).toEqual({ kind: 'spinner', message: 'Opening your workspace…', progress: 1 / 5, showConnectButton: false });
  });

  it('shows the notice, and never /connect, when the in-page agent did not bring the session back', () => {
    const notBack: LoaderInputs = { ...TIMED_OUT, outage: 'session-not-back' };
    expect(shouldLeaveForConnect(notBack)).toBe(false);
    expect(loaderView(notBack)).toEqual({ kind: 'unavailable', outage: 'session-not-back' });
  });

  it('says it is reconnecting, and to where, rather than "taking longer than expected"', () => {
    const view: ReturnType<typeof loaderView> = loaderView({
      ...TIMED_OUT,
      hasConnection: true,
      workspaceDataTimeout: true,
      reconnectingTo: 'acme.work.example.net',
    });
    expect(view).toEqual({ kind: 'spinner', message: 'Reconnecting to acme.work.example.net…', progress: 1 / 5, showConnectButton: false });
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

  it('counts only the steps that are finished: agent and sign-in with the connection, then the workspace', () => {
    const at = (known: Partial<LoaderInputs>): unknown => {
      const view: ReturnType<typeof loaderView> = loaderView({ ...TIMED_OUT, loadingTimeout: false, ...known });
      return view.kind === 'spinner' ? [view.message, view.progress * 5] : view.kind;
    };
    expect(at({})).toEqual(['Reaching your agent…', 1]);
    expect(at({ hasConnection: true })).toEqual(['Opening your workspace…', 3]);
    expect(at({ hasConnection: true, hasWorkspace: true })).toEqual(['Loading spaces and messages…', 4]);
    expect(at({ hasConnection: true, isAutoClaiming: true }), 'a claim signs in, and is not over').toEqual(['Opening your workspace…', 1]);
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
    expect(view).toEqual({ kind: 'spinner', message: expect.stringContaining(LOCKED_TREE_NOTICE), progress: 1 / 5, showConnectButton: false });
  });

  it('never opens on the kept tree while the link is up', () => {
    expect(loaderView({ ...TIMED_OUT, hasConnection: true, workspaceDataTimeout: true, keptTree: true }).kind).not.toBe('ready');
  });
});
