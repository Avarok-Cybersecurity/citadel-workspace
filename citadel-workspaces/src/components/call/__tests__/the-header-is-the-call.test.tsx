/**
 * Collapsed call mode: the conversation header becomes the call. Each state of the approved design
 * (ringing, connecting, connected, muted, group, reconnecting, incoming) renders in the header, and
 * the header is the only control surface whether or not the media stage is open.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, within, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext, type CallContextValue } from '@/lib/call/call-context';
import type { CallParticipant, CallState } from '@/lib/call/call-state';
import { STILL_CONNECTING_AFTER_MS } from '@/lib/call/call-constants';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { aCall, callContext, callPerson, VIDEO } from '@/test-utils/call-fixtures';
import { CallHeaderStrip } from '../CallHeaderStrip';

const DIRECT: ChatPathLabel = { text: 'Direct', tooltip: null, kind: 'direct' };
const RELAYED: ChatPathLabel = { text: 'Relayed', tooltip: 'Through a TURN relay', kind: 'relayed' };

function strip(call: CallState, value: CallContextValue = callContext(), path: ChatPathLabel | null = DIRECT): RenderResult {
  return render(
    <CallContext.Provider value={{ ...value, call }}>
      <CallHeaderStrip call={call} title="Design lead" path={path} trailing={<button type="button">Chat menu</button>} />
    </CallContext.Provider>,
  );
}

describe('the in-call header', () => {
  it('is a region named for the call, with one polite live region', () => {
    const { container } = strip(aCall());
    expect(screen.getByRole('region', { name: 'Call with Design lead' })).toHaveAttribute('data-testid', 'call-stage');
    expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
  });

  it('rings out with Cancel in place of End, and a halo only under motion-safe', () => {
    const { container } = strip(aCall({ status: 'ringing-out' }, [callPerson(2n, { status: 'invited' })]));
    expect(screen.getByTestId('call-ringing')).toHaveTextContent('Calling…');
    expect(screen.getByTestId('call-cancel')).toBeEnabled();
    expect(screen.queryByTestId('call-leave')).toBeNull();
    expect(container.querySelectorAll('.motion-safe\\:animate-ring-pulse').length).toBeGreaterThan(0);
    expect(container.querySelector('[class*="animate-ring-pulse"]:not([class*="motion-safe"])')).toBeNull();
  });

  it('says connecting, then still connecting after a while, with End reachable throughout', () => {
    vi.useFakeTimers();
    try {
      strip(aCall({ status: 'connecting' }));
      expect(screen.getByTestId('call-connecting')).toHaveTextContent('Connecting…');
      expect(screen.getByTestId('call-leave')).toBeEnabled();
      act((): void => { vi.advanceTimersByTime(STILL_CONNECTING_AFTER_MS); });
      expect(screen.getByTestId('call-connecting')).toHaveTextContent('Still connecting…');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows a connected 1:1 call: On call, a timer hidden from readers, and the path', () => {
    strip(aCall());
    expect(screen.getByTestId('call-status')).toHaveTextContent('On call');
    expect(screen.getByTestId('call-duration')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('call-path-chip')).toHaveTextContent('Direct');
  });

  it('marks a relayed path as dashed, and says it is still encrypted', () => {
    strip(aCall(), callContext(), RELAYED);
    const chip: HTMLElement = screen.getByTestId('call-path-chip');
    expect(chip).toHaveTextContent('Relayed');
    expect(chip.className).toContain('border-dashed');
    expect(chip.getAttribute('title')).toContain('end-to-end encrypted');
  });

  it('omits the path chip where the path is not known', () => {
    strip(aCall(), callContext(), null);
    expect(screen.queryByTestId('call-path-chip')).toBeNull();
  });

  it('names the microphone once and carries its state in aria-pressed', async () => {
    const value: CallContextValue = callContext();
    const { rerender } = strip(aCall(), value);
    const mic: HTMLElement = screen.getByRole('button', { name: 'Microphone' });
    expect(mic).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(mic);
    expect(value.toggleMic).toHaveBeenCalled();
    const muted: CallState = aCall({ selfMedia: { ...VIDEO, audio: false, video: false } });
    rerender(<CallContext.Provider value={{ ...value, call: muted }}><CallHeaderStrip call={muted} title="Design lead" path={DIRECT} /></CallContext.Provider>);
    expect(screen.getByRole('button', { name: 'Microphone' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('call-muted-note')).toHaveTextContent('You’re muted');
  });

  it('puts their mute on their avatar, in words as well as a badge', () => {
    strip(aCall({}, [callPerson(2n, { media: { audio: false, video: false, screen: false } })]));
    expect(within(screen.getByTestId('call-face-user-2')).getByText('muted')).toBeInTheDocument();
    expect(screen.getByTestId('call-muted-note')).toHaveTextContent('Design lead is muted');
  });

  it('pairs their speaking ring with a non-colour cue', () => {
    strip(aCall({}, [callPerson(2n, { speaking: true })]));
    expect(within(screen.getByTestId('call-face-user-2')).getByText('speaking')).toBeInTheDocument();
  });

  it('reads reconnecting from a lost link, in amber, with the clock still running', () => {
    const { container } = strip(aCall(), callContext({ qualities: new Map([[2n, 'lost']]) }));
    expect(screen.getByTestId('call-reconnecting')).toHaveTextContent('Reconnecting…');
    expect(screen.getByTestId('call-duration')).toBeInTheDocument();
    expect(container.querySelector('.call-live-warn')).not.toBeNull();
  });

  it('counts a group by who answered, and folds faces past three into +N', async () => {
    const people: CallParticipant[] = [2n, 3n, 4n, 5n, 6n, 7n].map((cid: bigint) => callPerson(cid));
    people.push(callPerson(8n, { status: 'invited' }));
    strip(aCall({ home: { kind: 'group', roomId: 'r' } }, people));
    expect(screen.getByTestId('call-status')).toHaveTextContent('7 in call');
    expect(screen.getByTestId('call-stack-overflow')).toHaveTextContent('+4');
    await userEvent.click(screen.getByTestId('call-avatar-stack'));
    expect(screen.getByTestId('call-participants-tray')).toBeInTheDocument();
    expect(screen.getByTestId('call-avatar-stack')).toHaveAttribute('aria-expanded', 'true');
  });

  it('rings inline when the caller’s chat is open: Decline first, Accept answers with their media', async () => {
    const value: CallContextValue = callContext();
    strip(aCall({ status: 'ringing-in', outgoing: false, caller: 2n }, [callPerson(2n, { status: 'invited' })]), value);
    expect(screen.getByTestId('incoming-call-card')).toBeInTheDocument();
    const buttons: HTMLElement[] = within(screen.getByTestId('incoming-call-card')).getAllByRole('button');
    const decline: number = buttons.findIndex((b: HTMLElement) => b.dataset.testid === 'incoming-call-decline');
    const accept: number = buttons.findIndex((b: HTMLElement) => b.dataset.testid === 'incoming-call-accept');
    expect(decline).toBeGreaterThanOrEqual(0);
    expect(decline).toBeLessThan(accept);
    await userEvent.click(buttons[accept]);
    expect(value.accept).toHaveBeenCalledWith({ audio: true, video: false, screen: false });
    expect(screen.queryByTestId('call-toggle-mic')).toBeNull();
  });

  it('keeps the conversation’s own menu after the controls on a desktop', () => {
    strip(aCall());
    expect(screen.getByRole('button', { name: 'Chat menu' })).toBeInTheDocument();
  });
});

describe('the in-call header on a phone', () => {
  const width: number = window.innerWidth;
  beforeEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); });
  afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: width }); });

  it('keeps three 44px targets, and puts the rest in an in-flow tray', async () => {
    strip(aCall());
    const controls: HTMLElement = screen.getByTestId('call-controls');
    expect(within(controls).getAllByRole('button').map((b: HTMLElement) => b.dataset.testid)).toEqual(['call-toggle-mic', 'call-more', 'call-leave']);
    expect(screen.getByTestId('call-leave').className).toContain('h-[44px]');
    expect(screen.queryByRole('button', { name: 'Chat menu' })).toBeNull();
    expect(screen.queryByTestId('call-toggle-camera')).toBeNull();

    await userEvent.click(screen.getByTestId('call-more'));
    const tray: HTMLElement = screen.getByTestId('call-more-tray');
    expect(screen.getByTestId('call-more')).toHaveAttribute('aria-expanded', 'true');
    expect(within(tray).getByTestId('call-toggle-camera')).toBeInTheDocument();
    expect(within(tray).getByTestId('call-tray-path')).toHaveTextContent('Direct');
    // In flow: inside the header's region, after its row, never a floating layer.
    expect(screen.getByTestId('call-stage')).toContainElement(tray);
    expect(tray.className).not.toMatch(/\b(fixed|absolute)\b/);
  });
});
