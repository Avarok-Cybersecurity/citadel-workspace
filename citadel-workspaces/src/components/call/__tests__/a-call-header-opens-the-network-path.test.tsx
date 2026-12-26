/**
 * A call keeps the conversation's way into the network path dialog: while the header is the call
 * (collapsed call mode), the path chip on a desktop, and the path line in the phone's tray, open it
 * as the chat header's route chip does when there is no call. Without the opener they only explain.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { render, screen, within, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import type { ChatPathLabel } from '@/lib/ice-servers/chat-path-copy';
import { aCall, callContext } from '@/test-utils/call-fixtures';
import { CallHeaderStrip } from '../CallHeaderStrip';

const RELAYED: ChatPathLabel = { text: 'Relayed', tooltip: 'Through a TURN relay', kind: 'relayed' };

function strip(onOpenPath?: () => void): RenderResult {
  const call: CallState = aCall();
  return render(
    <CallContext.Provider value={{ ...callContext(), call }}>
      <CallHeaderStrip call={call} title="Design lead" path={RELAYED} onOpenPath={onOpenPath} />
    </CallContext.Provider>,
  );
}

describe('the in-call path chip on a desktop', () => {
  it('opens the network path dialog when the opener is wired', async () => {
    const open: Mock = vi.fn();
    strip(open);
    const chip: HTMLElement = screen.getByRole('button', { name: 'Relayed. Show the network path' });
    expect(chip).toHaveAttribute('data-testid', 'call-path-chip');
    expect(chip).toHaveAttribute('aria-haspopup', 'dialog');
    expect(chip.className).toContain('border-dashed');
    await userEvent.click(chip);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('is only an explanation without the opener', () => {
    strip();
    expect(screen.getByTestId('call-path-chip').tagName).toBe('SPAN');
    expect(screen.queryByRole('button', { name: /Show the network path/ })).toBeNull();
  });
});

describe('the in-call path line on a phone', () => {
  const width: number = window.innerWidth;
  beforeEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); });
  afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: width }); });

  it('opens the dialog from the tray and closes the tray', async () => {
    const open: Mock = vi.fn();
    strip(open);
    await userEvent.click(screen.getByTestId('call-more'));
    const line: HTMLElement = within(screen.getByTestId('call-more-tray')).getByTestId('call-tray-path');
    expect(line.tagName).toBe('BUTTON');
    expect(line).toHaveTextContent('still end-to-end encrypted');
    await userEvent.click(line);
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('call-more-tray')).toBeNull();
  });

  it('stays plain text without the opener', async () => {
    strip();
    await userEvent.click(screen.getByTestId('call-more'));
    expect(screen.getByTestId('call-tray-path').tagName).toBe('P');
  });
});
