/**
 * The route chip opens the network path dialog: on the media tab from a call, on the messaging tab
 * from the chat. Escape closes it and gives the focus back to the chip. An agent that reports no
 * graph gets an honest "no map yet", not an empty canvas.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConnectionPathLabel } from '@/components/p2p/ConnectionPathLabel';
import { NetworkPathDialog } from '../NetworkPathDialog';
import type { TrafficClass } from '@/lib/network-path/model';
import { networkPathStore } from '@/lib/network-path/session-network';
import { sampleSelections, sampleTopology, SAMPLE_CIDS } from '@/test/network-topology-sample';

class NoResize { observe(): void { /* jsdom lays nothing out */ } unobserve(): void { /* nothing observed */ } disconnect(): void { /* nothing observed */ } }
beforeAll(() => {
  // jsdom has no ResizeObserver; React Flow and the canvas size only re-measure with it, which a test cannot see anyway.
  if (typeof globalThis.ResizeObserver === 'undefined') globalThis.ResizeObserver = NoResize as unknown as typeof ResizeObserver;
});
afterEach(() => { cleanup(); networkPathStore.forget(SAMPLE_CIDS.me); });

function Chat({ inCall, session = SAMPLE_CIDS.me }: { inCall: boolean; session?: bigint }): JSX.Element {
  const [open, setOpen] = useState(false);
  const cls: TrafficClass = inCall ? 'media' : 'messaging';
  return (
    <TooltipProvider>
      <ConnectionPathLabel label={{ text: 'Relayed', tooltip: 'Through Avarok relay 1', kind: 'relayed' }} onOpenPath={() => setOpen(true)} />
      <NetworkPathDialog open={open} onOpenChange={setOpen} sessionCid={session} peerCid={SAMPLE_CIDS.sam} initialClass={cls} agent={null} />
    </TooltipProvider>
  );
}

function seed(): void {
  networkPathStore.ingestTopology(SAMPLE_CIDS.me, sampleTopology(1n, Date.now()));
  for (const s of sampleSelections()) networkPathStore.ingestSelection(SAMPLE_CIDS.me, s);
}

describe('the route chip', () => {
  it('is a button that says it opens a dialog, dashed while relayed', () => {
    render(<Chat inCall />);
    const chip: HTMLElement = screen.getByTestId('chat-path-chip');
    expect(chip).toHaveAttribute('aria-haspopup', 'dialog');
    expect(chip).toHaveAccessibleName('Relayed: Through Avarok relay 1. Show the network path');
    expect(chip.className).toContain('border-dashed');
  });

  it('opens on the media tab from a call, with Sam chosen, and Escape returns focus to the chip', async () => {
    seed();
    render(<Chat inCall />);
    const chip: HTMLElement = screen.getByTestId('chat-path-chip');
    await userEvent.click(chip);
    const dialog: HTMLElement = await screen.findByRole('dialog', { name: 'Network path' });
    expect(screen.getByRole('tab', { name: /Video\/Audio media/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: /Sam/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('np-close')).toHaveFocus();
    expect(dialog).toHaveTextContent('via Avarok relay 1 (Transformer, EU-West)');
    expect(screen.getByTestId('np-health')).toHaveTextContent('Healthy');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(chip).toHaveFocus());
  });

  it('opens on the messaging tab from the chat', async () => {
    seed();
    render(<Chat inCall={false} />);
    await userEvent.click(screen.getByTestId('chat-path-chip'));
    await screen.findByRole('dialog');
    expect(screen.getByRole('tab', { name: /Messaging/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('np-summary')).toHaveTextContent('Messaging · You → Sam: direct');
  });

  it('says no map has been reported when the agent sends no graph', async () => {
    render(<Chat inCall />);
    await userEvent.click(screen.getByTestId('chat-path-chip'));
    expect(await screen.findByTestId('np-no-map')).toHaveTextContent('No network map yet');
    expect(screen.getByTestId('np-updated')).toHaveTextContent('Waiting for the agent');
    expect(screen.queryByRole('tab')).toBeNull();
  });
});
