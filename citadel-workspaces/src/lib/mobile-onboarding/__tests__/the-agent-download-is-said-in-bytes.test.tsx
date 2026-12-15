/**
 * On a phone the first screen's "Starting Citadel…" line says how much of the in-page agent's
 * binary has arrived, in the bytes its worker counted (lib/mobile-onboarding/agent-download.ts);
 * nothing when none is counted, and nothing on a computer, which starts no in-page agent there.
 * The card and the store are real.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { agentDownload, agentDownloadText, isByteProgress } from '../agent-download';
import { SignInSilhouette } from '@/components/first-screen/SignInSilhouette';

describe('the in-page agent’s download', () => {
  beforeEach(() => agentDownload.set(null));
  afterEach(cleanup);

  it('is said in real bytes, or not at all', () => {
    expect(agentDownloadText(null)).toBeNull();
    expect(agentDownloadText({ loaded: 4_404_019, total: 15_414_067 })).toBe('4.2 MB of 14.7 MB');
    expect(agentDownloadText({ loaded: 4_404_019, total: null })).toBe('4.2 MB downloaded');
    expect(agentDownloadText({ loaded: 15_414_067, total: 15_414_067 })).toBeNull();
  });

  it('takes only a count', () => {
    expect(isByteProgress({ loaded: 1, total: 2 })).toBe(true);
    expect(isByteProgress({ loaded: 1, total: null })).toBe(true);
    for (const bad of [null, 'x', { loaded: -1, total: 2 }, { loaded: 1, total: 0 }, { loaded: Number.NaN, total: 2 }]) expect(isByteProgress(bad)).toBe(false);
  });

  it('shows on a phone’s card while it starts', () => {
    render(<SignInSilhouette wait="connecting" computer={false} />);
    expect(screen.queryByTestId('first-screen-agent-bytes')).toBeNull();
    act(() => agentDownload.set({ loaded: 4_404_019, total: 15_414_067 }));
    expect(screen.getByTestId('first-screen-wait-line')).toHaveTextContent('Starting Citadel…4.2 MB of 14.7 MB');
  });

  it('is not on a computer’s card', () => {
    agentDownload.set({ loaded: 1_000, total: 2_000 });
    render(<SignInSilhouette wait="connecting" computer />);
    expect(screen.queryByTestId('first-screen-agent-bytes')).toBeNull();
  });
});
