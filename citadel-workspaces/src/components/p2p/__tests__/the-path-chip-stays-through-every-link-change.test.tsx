/**
 * Live, agent 0.15.30: the header said "Online" and "Encrypted · Verified", and the chip that opens
 * the network path dialog had gone. It was drawn only while connected AND a path was known, and a
 * reconnect leaves a connected pair with no path until the path next changes. Now it is always
 * there in a direct chat, and says what it knows: measuring, not connected, paused, reconnecting.
 *
 * One header, re-rendered through the sequence a session goes through; the chip must be there,
 * and open the dialog, at every step.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { P2PChatHeader } from '../P2PChatHeader';
import { CHAT_PATH_COPY } from '@/lib/ice-servers/chat-path-copy';
import { MessagingLayerType } from '@/types/messaging-layer';
import type { PeerPathReport } from '@/types/ice-servers';
import type { SupervisorPhase } from '@/types/agent-supervisor';

afterEach(cleanup);

interface Step {
  name: string;
  connected: boolean;
  paused: boolean;
  route: PeerPathReport | null;
  supervisor: SupervisorPhase | null;
  says: string;
}

const STEPS: readonly Step[] = [
  { name: 'connected, path not yet reported', connected: true, paused: false, route: null, supervisor: null, says: CHAT_PATH_COPY.measuring },
  { name: 'delivered over the relay', connected: true, paused: false, route: { path: 'server_relay', upgrading: true }, supervisor: null, says: 'Relayed' },
  { name: 'gone direct', connected: true, paused: false, route: { path: 'direct', upgrading: false }, supervisor: null, says: 'Direct' },
  { name: 'the agent healing the link', connected: false, paused: false, route: null, supervisor: 'healing', says: CHAT_PATH_COPY.reconnecting },
  { name: 'the link down', connected: false, paused: false, route: null, supervisor: null, says: CHAT_PATH_COPY.notConnected },
  { name: 'reconnected, path cleared by the reconnect', connected: true, paused: false, route: null, supervisor: null, says: CHAT_PATH_COPY.measuring },
  { name: 'paused', connected: true, paused: true, route: { path: 'direct', upgrading: false }, supervisor: null, says: CHAT_PATH_COPY.notConnected },
  { name: 'resumed, relayed after giving up on direct', connected: true, paused: false, route: null, supervisor: 'degraded', says: 'Relayed' },
];

function header(step: Step, onOpenPath: () => void): JSX.Element {
  return (
    <TooltipProvider>
      <P2PChatHeader onBack={null} peerName="Ada" peerUsername="ada" peerPresence={{ status: MessagingLayerType.Online, lastUpdate: 0 }}
        peerTyping={false} isConnected={step.connected} isRegistered paused={step.paused} connectionRoute={step.route}
        supervisor={step.supervisor} onSettingsClick={vi.fn()} onOpenFiles={null} onOpenPath={onOpenPath} />
    </TooltipProvider>
  );
}

describe('the network path chip in a direct chat, on a desktop', () => {
  it('stays through reconnects, path changes and peer state changes, and opens the dialog at each', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    const onOpenPath = vi.fn<() => void>();
    const view: RenderResult = render(header(STEPS[0], onOpenPath));
    for (const [i, step] of STEPS.entries()) {
      view.rerender(header(step, onOpenPath));
      const chip: HTMLElement = screen.getByTestId('chat-path-chip');
      expect(chip.textContent, step.name).toBe(step.says);
      await userEvent.click(chip);
      expect(onOpenPath, step.name).toHaveBeenCalledTimes(i + 1);
    }
  });
});

describe('on a phone (390 wide)', () => {
  it('keeps the header line to presence and the lock, and the chip in the details sheet in every state', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    for (const step of STEPS) {
      render(header(step, vi.fn()));
      expect(screen.queryByTestId('chat-path-chip'), step.name).toBeNull();
      await userEvent.click(screen.getByTestId('chat-peer-details'));
      const sheet: HTMLElement = await screen.findByTestId('chat-details-sheet');
      expect(sheet.textContent, step.name).toContain(step.says);
      cleanup();
    }
  });
});
