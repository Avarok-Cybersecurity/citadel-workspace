/**
 * A route the person chose is seen in the chat header and in the call window, each with one press
 * back to automatic. The agent port is a stand-in: a unit test has no agent. The store, the hook, the
 * two headers and their words are the app's.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import type { RouteChoiceAgent } from '@/lib/network-path/commands';
import { networkPathStore } from '@/lib/network-path/session-network';
import type { WireSelection } from '@/lib/network-path/wire';
import { sampleSelection, SAMPLE_CIDS } from '@/test/network-topology-sample';
import { aCall, callContext } from '@/test-utils/call-fixtures';
import { MessagingLayerType } from '@/types/messaging-layer';
import { P2PChatHeader } from '@/components/p2p/P2PChatHeader';
import { useChosenRoute, type ChosenRouteView } from '../use-chosen-route';

const ME: bigint = SAMPLE_CIDS.me;
const CHOSEN: string = 'Route chosen by you';
const LOST: string = 'Your chosen route stopped working. Using the best one until it is back.';
const media = (pinned: boolean, overridden: boolean = false): WireSelection => ({ ...sampleSelection('sam', 'unreliable', 'owned_relay', ['txe'], pinned), overridden });
const messages = (pinned: boolean): WireSelection => ({ ...sampleSelection('sam', 'reliable', 'direct', [], pinned), overridden: false });

const send = vi.fn<RouteChoiceAgent['send']>();
const stop = vi.fn<() => void>();
const followed = vi.fn<(cid: bigint) => () => void>();
const agent = async (): Promise<RouteChoiceAgent> => ({ followChoices: followed, send });

function Header({ call, connected = true }: { call: CallState | null; connected?: boolean }): JSX.Element {
  const chosen: ChosenRouteView | null = useChosenRoute(ME, SAMPLE_CIDS.sam, call === null ? 'messaging' : 'media', connected, agent);
  return (
    <CallContext.Provider value={{ ...callContext(), call }}>
      <P2PChatHeader onBack={null} peerName="Sam" peerUsername="sam" peerPresence={{ status: MessagingLayerType.Online, lastUpdate: 0 }} peerTyping={false}
        isConnected={connected} isRegistered paused={false} connectionRoute={{ path: 'direct', upgrading: false }} supervisor={null}
        chosenRoute={chosen} liveCall={call} onSettingsClick={vi.fn()} onOpenFiles={null} onOpenPath={vi.fn()} />
    </CallContext.Provider>
  );
}

/** The header once the hook has the agent. */
async function shown(selections: readonly WireSelection[], call: CallState | null = null): Promise<RenderResult> {
  networkPathStore.ingestSelections(ME, selections);
  const view: RenderResult = render(<Header call={call} />);
  await waitFor(() => expect(followed).toHaveBeenCalledWith(ME));
  return view;
}

const width: number = window.innerWidth;
const setWidth = (value: number): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value }); };
beforeEach(() => { vi.clearAllMocks(); followed.mockReturnValue(stop); send.mockResolvedValue(undefined); });
afterEach(() => { setWidth(width); networkPathStore.forget(ME); });

describe('the chat header', () => {
  it('says the route was chosen, and one press goes back to automatic', async () => {
    await shown([messages(true)]);
    expect(screen.getByTestId('chat-connection-path')).toHaveTextContent(CHOSEN);
    await userEvent.click(screen.getByRole('button', { name: 'Back to automatic' }));
    expect(send).toHaveBeenCalledWith(ME, { kind: 'unpin', peerCid: SAMPLE_CIDS.sam, cls: 'messaging' });
    act(() => networkPathStore.ingestSelection(ME, messages(false)));
    expect(screen.getByTestId('chat-connection-path')).toHaveTextContent('Direct');
    expect(screen.queryByRole('button', { name: 'Back to automatic' })).toBeNull();
  });

  it('says nothing of a route chosen for calls, and nothing under automatic', async () => {
    await shown([messages(false), media(true)]);
    expect(screen.getByTestId('chat-connection-path')).toHaveTextContent('Direct');
    expect(screen.queryByRole('button', { name: 'Back to automatic' })).toBeNull();
  });

  it('has the same words and press on a phone, whose status line leaves the route out', async () => {
    setWidth(390);
    await shown([messages(true)]);
    expect(screen.getByTestId('chosen-route')).toHaveTextContent(`${CHOSEN}.Back to automatic`);
  });

  it('asks again when the link comes back, and says nothing while it is away', async () => {
    const view: RenderResult = await shown([messages(true)]);
    view.rerender(<Header call={null} connected={false} />);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(CHOSEN)).toBeNull();
    view.rerender(<Header call={null} />);
    await waitFor(() => expect(followed).toHaveBeenCalledTimes(2));
  });
});

describe('the call window', () => {
  it('says the route of the call was chosen, with the press back', async () => {
    await shown([messages(false), media(true)], aCall());
    expect(screen.getByTestId('chosen-route')).toHaveTextContent(`${CHOSEN}.`);
    await userEvent.click(screen.getByRole('button', { name: 'Back to automatic' }));
    expect(send).toHaveBeenCalledWith(ME, { kind: 'unpin', peerCid: SAMPLE_CIDS.sam, cls: 'media' });
  });

  it('says when it stopped working', async () => {
    await shown([media(true, true)], aCall());
    expect(screen.getByTestId('chosen-route')).toHaveTextContent(LOST);
  });

  it('says nothing of a route chosen for messages', async () => {
    await shown([messages(true), media(false)], aCall());
    expect(screen.queryByTestId('chosen-route')).toBeNull();
  });
});
