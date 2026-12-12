/**
 * A direct chat's header holds three controls at every width: call, video call, and one "more"
 * menu with the rest (shared files, the chat's Calendar, share, settings). Six icons stood there on
 * a desktop, two of them greyed out; a phone had its own arrangement with the video call in the
 * menu. Beside the name, a desktop says the chat is end-to-end encrypted.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';
import { P2PChatHeader } from '../P2PChatHeader';
import type { ChatHeaderCall } from '../ChatHeaderActions';

const CALL: ChatHeaderCall = { canCall: true, inCall: false, capability: { supported: true }, onStartCall: vi.fn(), onLeave: vi.fn() };

function header(width: number, more: { call?: ChatHeaderCall; onSettingsClick?: () => void; onOpenFiles?: (() => void) | null; onBack?: (() => void) | null } = {}): RenderResult {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  return render(
    <TooltipProvider>
      <P2PChatHeader onBack={more.onBack ?? null} peerName="Teo Vance" peerUsername="teo" peerPresence={null} peerTyping={false} paused={false}
        isConnected isRegistered connectionRoute={null} supervisor={null} onSettingsClick={more.onSettingsClick ?? vi.fn()}
        onOpenFiles={more.onOpenFiles === undefined ? vi.fn() : more.onOpenFiles} onShare={vi.fn()} call={more.call ?? CALL} />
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

  it('says the chat is end-to-end encrypted beside the name on a desktop; a phone keeps the room for the name', () => {
    const desktop: RenderResult = header(1280);
    expect(screen.getByTestId('chat-encrypted-chip')).toHaveTextContent('End-to-end encrypted');
    desktop.unmount();
    header(390, { onBack: vi.fn() });
    expect(screen.queryByTestId('chat-encrypted-chip')).toBeNull();
    expect(screen.getByRole('button', { name: 'Conversations' })).toBeInTheDocument();
  });

  it('offers one way out of a call and no second way in', () => {
    header(1280, { call: { ...CALL, inCall: true } });
    expect(controls()).toEqual(['Leave call with Teo Vance', 'More chat actions']);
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

  it('keeps the way out of a call on a phone', () => {
    header(390, { call: { ...CALL, canCall: false, inCall: true }, onBack: vi.fn() });
    expect(controls()).toEqual(['Leave call with Teo Vance', 'More chat actions']);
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
