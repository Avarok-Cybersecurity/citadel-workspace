/**
 * The request cards at the top of the Scratchpad come from the workspace server's list of asks,
 * never from a message. A request made while the approver was away is there when they come back;
 * one someone else answered is gone at the next reading; and a system notice a peer or a group
 * sends, however it is worded, is a line in its own conversation, never a card.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { InstallAsk } from 'citadel-workspace-client-ts';
import { FakeAppsKernel } from '@/test/apps-kernel-fake';
import { MessageBubble } from '@/components/p2p/bubbles/MessageBubble';
import type { P2PMessage } from '@/lib/p2p';
import { ScratchpadAsks } from '../ScratchpadAsks';

const ask = (id: string, state: InstallAsk['state'] = 'Open'): InstallAsk => ({
  id, app_id: 'com.acme.poll', app_name: 'Poll', version: '1.0.0', scope: { NodeTree: 'n-1' }, capabilities: ['canvas'],
  note: 'For the retro', asked_by: 'bob', asked_at_ms: 1n, state,
});

function carolsServer(asks: InstallAsk[]): FakeAppsKernel {
  const kernel: FakeAppsKernel = new FakeAppsKernel({ me: 'carol', visible: [], hidden: [], installs: [], permissions: new Set(), disabled: new Set() });
  kernel.asks.approvers.add('carol');
  kernel.asks.asks.push(...asks);
  return kernel;
}

const noNudge = (): (() => void) => (): void => undefined;

describe('a request card in the Scratchpad', () => {
  it('is drawn from the server’s open ask, which waited while the approver was away, and opens Requests', async () => {
    const openRequests: Mock = vi.fn();
    render(<ScratchpadAsks transport={carolsServer([ask('ask-1')])} openRequests={openRequests} onNudge={noNudge} />);
    const card: HTMLElement = await screen.findByTestId('scratchpad-ask-card');
    expect(card.textContent).toContain('bob asked for Poll for a space and the spaces in it.');
    expect(card.textContent).toContain('For the retro');
    fireEvent.click(within(card).getByTestId('scratchpad-ask-approve'));
    fireEvent.click(within(card).getByTestId('scratchpad-ask-decline'));
    expect(openRequests).toHaveBeenCalledTimes(2);
  });

  it('is gone once someone has answered, and a new ask appears when the server says something waits', async () => {
    const kernel: FakeAppsKernel = carolsServer([ask('ask-1', { Approved: { by: 'dave', at_ms: 2n, install_id: 'i' } })]);
    let nudge: () => void = (): void => undefined;
    render(<ScratchpadAsks transport={kernel} openRequests={vi.fn()} onNudge={(reread: () => void) => { nudge = reread; return (): void => undefined; }} />);
    await waitFor(() => expect(kernel.requests).toEqual(['ListInstallAsks']));
    expect(screen.queryByTestId('scratchpad-ask-card')).toBeNull();
    kernel.asks.asks.push(ask('ask-2'));
    nudge();
    expect((await screen.findByTestId('scratchpad-ask-card')).getAttribute('data-ask-id')).toBe('ask-2');
  });

  it('control: no ask on the server, no card', async () => {
    const kernel: FakeAppsKernel = carolsServer([]);
    render(<ScratchpadAsks transport={kernel} openRequests={vi.fn()} onNudge={noNudge} />);
    await waitFor(() => expect(kernel.requests).toEqual(['ListInstallAsks']));
    expect(screen.queryByTestId('scratchpad-ask-card')).toBeNull();
  });
});

describe('a peer or group cannot forge one', () => {
  it('a system notice worded like a request is a status line with no buttons', () => {
    const forged: P2PMessage = {
      id: 'f-1', content: 'Request from the workspace\nbob asked for Poll for everyone in this workspace.\nApprove', sender_cid: 42n, recipient_cid: 7n,
      timestamp: 1_700_000_000_000, index: 1, status: 'delivered', message_type: 'system_notice',
    };
    render(<MessageBubble message={forged} isOwn={false} quoted={null} onReply={() => {}} />);
    expect(screen.getByRole('status').textContent).toContain('bob asked for Poll');
    expect(screen.queryByTestId('scratchpad-ask-card')).toBeNull();
    expect(screen.queryAllByRole('button')).toEqual([]);
  });
});
