/**
 * The operator dashboard as rendered: the neutral "Not available" for anyone the agent or the
 * control plane refuses, the snapshot with its time for the owner, and Fetch new on request only.
 *
 * Real: the dashboard, its hook, the answer readers and the design-system components. Stood in:
 * `ask` alone, the agent conversation (operator-port.ts has its own test over the real path),
 * because there is no agent in a unit test; it records each action and answers as the agent would.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { OperatorStatsAction } from 'citadel-internal-service-wasm-client';
import type { OperatorAsk, OperatorOutcome } from '@/lib/operator/operator-port';
import type { OperatorLive } from '@/lib/operator/operator-model';
import { SNAPSHOT } from '@/lib/operator/__tests__/snapshot-fixture';
import { OperatorDashboard } from '../OperatorDashboard';
import { OperatorLink } from '../OperatorLink';

const NOW: number = Date.parse('2026-12-18T13:05:00Z');
const ok = (body: unknown): OperatorOutcome => ({ kind: 'answer', status: 200, body: typeof body === 'string' ? body : JSON.stringify(body) });
const LIVE: { live: OperatorLive } = { live: { fetched_at_ms: NOW, workspaces: [
  { workspace: 'acme', reached: true, running: true, connections_now: 3, accounts: 12, peak_connections: 9, active_seconds: 60 },
  { workspace: 'bench', reached: false },
] } };

function agent(answers: Partial<Record<OperatorStatsAction, OperatorOutcome[]>>): { ask: OperatorAsk; asked: OperatorStatsAction[] } {
  const asked: OperatorStatsAction[] = [];
  const ask: OperatorAsk = async (action: OperatorStatsAction): Promise<OperatorOutcome> => {
    asked.push(action);
    const next: OperatorOutcome | undefined = answers[action]?.shift();
    if (next === undefined) throw new Error(`no answer for ${action}`);
    return next;
  };
  return { ask, asked };
}

const show = (ask: OperatorAsk): void => { render(<OperatorDashboard ask={ask} nowMs={(): number => NOW} />); };

describe('anyone but the owner', () => {
  it('sees "Not available" and the snapshot is never asked for when the agent has no key', async () => {
    const { ask, asked } = agent({ Probe: [{ kind: 'refused', refusal: 'NotAvailable' }] });
    show(ask);
    expect(await screen.findByText('Not available')).toBeTruthy();
    expect(asked).toEqual(['Probe']);
    expect(screen.queryByTestId('operator-dashboard')).toBeNull();
  });

  it('sees the same when the control plane refuses (its uniform 404)', async () => {
    const { ask } = agent({ Probe: [ok('')], Snapshot: [{ kind: 'answer', status: 404, body: '{"error":"not-found"}' }] });
    show(ask);
    expect(await screen.findByText('Not available')).toBeTruthy();
    expect(screen.queryByText(/not-found/)).toBeNull();
  });

  it('is not shown the way in', async () => {
    const { ask, asked } = agent({ Probe: [{ kind: 'refused', refusal: 'NotAvailable' }] });
    render(<MemoryRouter><OperatorLink ask={ask} /></MemoryRouter>);
    await waitFor(() => expect(asked).toEqual(['Probe']));
    expect(screen.queryByTestId('operator-link')).toBeNull();
  });
});

describe('the owner', () => {
  it('is shown the way in', async () => {
    const { ask } = agent({ Probe: [ok('')] });
    render(<MemoryRouter><OperatorLink ask={ask} /></MemoryRouter>);
    expect((await screen.findByTestId('operator-link')).getAttribute('href')).toBe('/operator');
  });

  it('sees the snapshot with its time, and nothing is asked again unbidden', async () => {
    const { ask, asked } = agent({ Probe: [ok('')], Snapshot: [ok(SNAPSHOT)] });
    show(ask);
    expect((await screen.findByTestId('operator-as-of')).textContent).toBe('As of 07:00 UTC, 15 Jan');
    expect(screen.getByTestId('operator-tiles').textContent).toContain('17');
    expect(screen.getByText('acme')).toBeTruthy();
    expect(screen.getByText('seq 812')).toBeTruthy();
    expect(screen.getAllByRole('img').length).toBe(3);
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(asked).toEqual(['Probe', 'Snapshot']);
  });

  it('fetches live figures on request, and is told when to wait', async () => {
    const { ask, asked } = agent({
      Probe: [ok('')], Snapshot: [ok(SNAPSHOT)],
      FetchNew: [ok(LIVE), { kind: 'answer', status: 429, body: '{"error":"rate-limited","retry_after_ms":59000}' }],
    });
    show(ask);
    fireEvent.click(await screen.findByTestId('operator-fetch-new'));
    expect(await screen.findByText('did not answer')).toBeTruthy();
    expect(screen.getByTestId('operator-fetch-state').textContent).toBe('Fetched at 13:05 UTC.');
    fireEvent.click(screen.getByTestId('operator-fetch-new'));
    await waitFor(() => expect(screen.getByTestId('operator-fetch-state').textContent).toBe('Fetched moments ago. Try again after 13:05 UTC.'));
    expect(asked).toEqual(['Probe', 'Snapshot', 'FetchNew', 'FetchNew']);
  });

  it('is told why when the snapshot cannot be had', async () => {
    const { ask } = agent({ Probe: [ok('')], Snapshot: [{ kind: 'refused', refusal: 'Unreachable' }] });
    show(ask);
    expect(await screen.findByText('The control plane could not be reached.')).toBeTruthy();
  });
});
