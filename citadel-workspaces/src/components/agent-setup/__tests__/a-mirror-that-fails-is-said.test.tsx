/**
 * The notice a page shows when the installed agent's changes stop being copied back into this
 * browser, read from a real mirror status fed the library's mirror results.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { WriterLease } from 'citadel-internal-service-wasm-client';
import { createMirrorStatus, type MirrorStatusSource } from '@/lib/mobile-onboarding/mirror-status';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { MirrorStatusNotice } from '../MirrorStatusNotice';

const LEASE: WriterLease = { holder: 'InstalledAgent', generation: 2n, expires_at_ms: 40_000n };

describe('copying the installed agent back into this browser', () => {
  it('says so only while mirrors fail, and not once one lands or mirroring stops', () => {
    const status: MirrorStatusSource = createMirrorStatus();
    render(<MirrorStatusNotice status={status} />);
    act((): void => status.report({ lease: LEASE }));
    expect(screen.queryByTestId('agent-not-copying')).toBeNull();

    act((): void => status.report({ error: new Error('the agent did not export') }));
    expect(screen.getByRole('status').textContent).toContain(AGENT_SETUP_COPY.notCopying.notice);

    act((): void => status.report({ lease: LEASE }));
    expect(screen.queryByTestId('agent-not-copying')).toBeNull();

    act((): void => { status.report({ error: new Error('again') }); status.stopped(); });
    expect(screen.queryByTestId('agent-not-copying')).toBeNull();
  });

  it('can be hidden, and comes back after copying recovers and fails again', () => {
    const status: MirrorStatusSource = createMirrorStatus();
    render(<MirrorStatusNotice status={status} />);
    act((): void => status.report({ error: new Error('down') }));
    fireEvent.click(screen.getByRole('button', { name: AGENT_SETUP_COPY.notCopying.dismissLabel }));
    expect(screen.queryByTestId('agent-not-copying')).toBeNull();

    act((): void => status.report({ error: new Error('still down') }));
    expect(screen.queryByTestId('agent-not-copying')).toBeNull();

    act((): void => { status.report({ lease: LEASE }); status.report({ error: new Error('down again') }); });
    expect(screen.getByTestId('agent-not-copying')).not.toBeNull();
  });
});
