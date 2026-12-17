/**
 * A direct chat's header holds three controls at every width: call, video call, and one "more"
 * menu with the rest (shared files, the chat's Calendar, share, settings). Six icons stood there on
 * a desktop, two of them greyed out; a phone had its own arrangement with the video call in the
 * menu. Under the name, a desktop's status line says the chat is end-to-end encrypted in its one chip;
 * a phone folds the chip to its icon, and tapping the name opens the chat's details.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { P2PChatHeader } from '../P2PChatHeader';
import type { ChatHeaderCall } from '../ChatHeaderActions';
import type { CallState } from '@/lib/call/call-state';
import { aCall } from '@/test-utils/call-fixtures';

const CALL: ChatHeaderCall = { canCall: true, capability: { supported: true }, onStartCall: vi.fn() };

function header(width: number, more: { call?: ChatHeaderCall; onSettingsClick?: () => void; onOpenFiles?: (() => void) | null; onBack?: (() => void) | null; liveCall?: CallState } = {}): RenderResult {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  return render(
    <TooltipProvider>
      <P2PChatHeader onBack={more.onBack ?? null} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping={false} paused={false}
        isConnected isRegistered connectionRoute={null} supervisor={null} onSettingsClick={more.onSettingsClick ?? vi.fn()}
        onOpenFiles={more.onOpenFiles === undefined ? vi.fn() : more.onOpenFiles} onShare={vi.fn()} call={more.call ?? CALL} liveCall={more.liveCall ?? null} />
    </TooltipProvider>,
  );
}
const controls = (): string[] => within(screen.getByTestId('chat-header-actions')).getAllByRole('button').map((b: HTMLElement) => b.getAttribute('aria-label') ?? '');

describe("a direct chat's header", () => {
  afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1024 }); });

  it.each([[1280, 'a desktop'], [390, 'a phone']])('has call, video call and one menu at %ipx (%s)', (width: number) => {
    header(width);
    expect(controls()).toEqual(['Start audio call with Teo Vance', 'Start video call with Teo Vance', 'More chat actions']);
  });

  it('keeps the rest one press away, in the menu, each row saying what it is', async () => {
    const onSettingsClick: () => void = vi.fn();
    const onOpenFiles: () => void = vi.fn();
    header(1280, { onSettingsClick, onOpenFiles });
    await userEvent.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(screen.getAllByRole('menuitem').map((row: HTMLElement) => row.textContent)).toEqual(['Shared files', 'Share chat', 'Chat settings']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Files shared with Teo Vance' }));
    expect(onOpenFiles).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'More chat actions' }));
    await userEvent.click(screen.getByRole('menuitem', { name: 'Chat settings' }));
    expect(onSettingsClick).toHaveBeenCalledTimes(1);
  });

  it('says why shared files are not there yet, in the menu, instead of a greyed-out icon in the bar', async () => {
    header(1280, { onOpenFiles: null });
    await userEvent.click(screen.getByRole('button', { name: 'More chat actions' }));
    const files: HTMLElement = screen.getByTestId('chat-files-button');
    expect(files).toHaveAttribute('aria-disabled', 'true');
    expect(files).toHaveTextContent('Shared files (once registered)');
  });

  it('says the chat is end-to-end encrypted in the status line on a desktop; a phone folds it to its icon', () => {
    const desktop: RenderResult = header(1280);
    expect(within(screen.getByTestId('chat-status-line')).getByTestId('chat-security-chip')).toHaveTextContent('End-to-end encrypted');
    expect(screen.queryByTestId('chat-encrypted-chip')).toBeNull();
    desktop.unmount();
    header(390, { onBack: vi.fn() });
    expect(screen.queryByTestId('chat-security-chip')).toBeNull();
    expect(screen.getByTestId('chat-security-glyph')).toHaveTextContent('End-to-end encrypted');
    expect(screen.getByRole('button', { name: 'Conversations' })).toBeInTheDocument();
  });

  it('opens the chat details from the name on a phone, the route written out in them', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    render(
      <TooltipProvider>
        <P2PChatHeader onBack={vi.fn()} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping={false} paused={false}
          isConnected isRegistered connectionRoute={{ path: 'turn', upgrading: false }} supervisor={null} onSettingsClick={vi.fn()} onOpenFiles={null} />
      </TooltipProvider>,
    );
    expect(screen.queryByTestId('chat-connection-path')).toBeNull();
    await userEvent.click(screen.getByTestId('chat-peer-details'));
    const sheet: HTMLElement = await screen.findByTestId('chat-details-sheet');
    expect(within(sheet).getByTestId('chat-connection-path')).toHaveTextContent('Relayed');
    expect(within(sheet).getByTestId('chat-details-route').textContent).toContain('TURN');
  });

  it('says who is typing in the live region, and only draws the pill', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    const { rerender } = render(
      <P2PChatHeader onBack={null} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping={false} paused={false}
        isConnected isRegistered connectionRoute={null} supervisor={null} onSettingsClick={vi.fn()} onOpenFiles={null} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('');
    expect(screen.getByTestId('chat-typing-pill').dataset.typing).toBe('false');
    rerender(
      <P2PChatHeader onBack={null} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping paused={false}
        isConnected isRegistered connectionRoute={null} supervisor={null} onSettingsClick={vi.fn()} onOpenFiles={null} />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Teo Vance is typing');
    expect(screen.getByTestId('chat-typing-pill')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('chat-typing-pill').dataset.typing).toBe('true');
  });

  it('becomes the call while there is one: one way out and no second way in', () => {
    header(1280, { liveCall: aCall() });
    expect(screen.getByRole('region', { name: 'Call with Teo Vance' })).toBeInTheDocument();
    expect(screen.queryByTestId('call-start-audio')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'End call' })).toHaveLength(1);
    // The chat's own menu stays, after the call's controls.
    expect(controls()).toEqual(['More chat actions']);
  });

  it('draws no call buttons on a phone while no call can be placed, and says why in the menu; a desktop keeps them, disabled', async () => {
    const noCall: ChatHeaderCall = { ...CALL, canCall: false };
    const phone: RenderResult = header(390, { call: noCall, onBack: vi.fn() });
    expect(controls()).toEqual(['More chat actions']);
    await userEvent.click(screen.getByRole('button', { name: 'More chat actions' }));
    expect(screen.getByTestId('chat-call-unavailable')).toHaveTextContent('Calls: Teo Vance is not connected right now.');
    phone.unmount();
    header(1280, { call: noCall });
    expect(controls()).toEqual(['Call Teo Vance', 'Video call Teo Vance', 'More chat actions']);
  });

  it('keeps the way out of a call, and back to the list, on a phone', () => {
    header(390, { call: { ...CALL, canCall: false }, onBack: vi.fn(), liveCall: aCall() });
    expect(screen.getByRole('button', { name: 'End call' })).toBeInTheDocument();
    expect(screen.getByTestId('chat-back')).toBeInTheDocument();
  });

  it('says nothing about a status nobody has reported, instead of "Status unknown"', () => {
    render(
      <TooltipProvider>
        <P2PChatHeader onBack={null} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping={false} paused={false}
          isConnected={false} isRegistered={false} connectionRoute={null} supervisor={null} onSettingsClick={vi.fn()} onOpenFiles={null} />
      </TooltipProvider>,
    );
    expect(screen.queryByTestId('chat-peer-status')).toBeNull();
    expect(screen.queryByText('Status unknown')).toBeNull();
    // The typing line's live region is still there for when it has something to say.
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('says a status once there is one', () => {
    header(1280);
    expect(screen.getByTestId('chat-peer-status')).toHaveTextContent('Online');
  });
});
