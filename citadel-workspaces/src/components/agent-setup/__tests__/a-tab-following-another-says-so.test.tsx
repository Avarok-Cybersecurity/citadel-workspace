/**
 * The notice a tab shows once it follows the tab whose agent holds the browser's store, read from
 * a real transport readiness.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { createTransportReadiness, type TransportReadinessSource } from '@/lib/mobile-onboarding/transport-readiness';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import { AgentInAnotherTabNotice } from '../AgentInAnotherTabNotice';

describe('a tab following the one whose agent holds the store', () => {
  it('says so while it follows, and not before or after', () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    render(<AgentInAnotherTabNotice readiness={readiness} />);
    expect(screen.queryByTestId('agent-in-another-tab')).toBeNull();

    act((): void => readiness.following());
    expect(screen.getByRole('status').textContent).toContain(AGENT_SETUP_COPY.anotherTab.notice);

    act((): void => readiness.ready('worker'));
    expect(screen.queryByTestId('agent-in-another-tab')).toBeNull();
  });

  it('can be hidden, and comes back the next time the tab follows', () => {
    const readiness: TransportReadinessSource = createTransportReadiness();
    render(<AgentInAnotherTabNotice readiness={readiness} />);
    act((): void => readiness.following());
    fireEvent.click(screen.getByRole('button', { name: AGENT_SETUP_COPY.anotherTab.dismissLabel }));
    expect(screen.queryByTestId('agent-in-another-tab')).toBeNull();

    act((): void => { readiness.selecting(); readiness.following(); });
    expect(screen.getByTestId('agent-in-another-tab')).not.toBeNull();
  });
});
