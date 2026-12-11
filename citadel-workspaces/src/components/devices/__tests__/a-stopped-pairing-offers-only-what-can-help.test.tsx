import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PairingStopNotice } from '../PairingStopNotice';
import type { PairingStop } from '@/lib/device-pairing/flow-common';

/** Presses every button the notice offers, and says what they did. */
function pressAll(stop: PairingStop): { again: number; dismiss: number; buttons: number } {
  const again: () => void = vi.fn();
  const dismiss: () => void = vi.fn();
  const { unmount } = render(<PairingStopNotice stop={stop} detail="" again={again} dismiss={dismiss} />);
  const buttons: HTMLElement[] = screen.getAllByRole('button');
  buttons.forEach((button: HTMLElement): void => { fireEvent.click(button); });
  unmount();
  return { again: vi.mocked(again).mock.calls.length, dismiss: vi.mocked(dismiss).mock.calls.length, buttons: buttons.length };
}

describe('a pairing that stopped', () => {
  it.each<PairingStop>(['expired', 'already-used', 'unreachable', 'busy'])('offers to start again after %s', (stop: PairingStop) => {
    expect(pressAll(stop)).toMatchObject({ again: 1, dismiss: 0 });
  });

  it.each<PairingStop>(['account-already-here', 'no-drop-box', 'policy-needs-key', 'signed-in-elsewhere'])('only goes back after %s, which trying again would meet again', (stop: PairingStop) => {
    expect(pressAll(stop)).toMatchObject({ again: 0, dismiss: 1 });
  });
});
