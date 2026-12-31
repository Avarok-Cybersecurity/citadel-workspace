import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { MachineStatsResponse } from 'citadel-internal-service-wasm-client';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { AboutPanel } from '../AboutPanel';
import type { AboutPorts } from '../about-ports';

const ANSWER: MachineStatsResponse = {
  cid: 0n, request_id: 'r', agent: { version: '9.8.7', uptime_s: 120n, memory_bytes: null, cpu_percent: null },
  machine: { cpu: { percent: 42, per_core: [40, 44] }, cores: 2, memory_used_bytes: 1024n ** 3n, memory_total_bytes: 4n * 1024n ** 3n, system: 'Ubuntu', system_version: '26.04', architecture: 'x86_64' },
};
const ports = (reads: boolean): AboutPorts => ({
  machine: { reads: async (): Promise<boolean> => reads, ask: async (): Promise<MachineStatsResponse> => ANSWER, onConnected: () => (): void => undefined, after: () => (): void => undefined },
  shown: () => ({ read: (): boolean => true, subscribe: () => (): void => undefined }),
  browser: () => ({ cores: 8, memoryGb: null, userAgent: 'Test/1.0' }),
});
const show = (p: AboutPorts): void => { render(<MemoryRouter><AboutPanel ports={p} /></MemoryRouter>); };
afterEach((): void => agentMode.set('undecided'));

describe('About', () => {
  it('says the version, the agent and the computer', async () => {
    show(ports(true));
    expect(screen.getByTestId('about-version')).toHaveTextContent('Version 0.0.1 (build 1000)');
    expect(await screen.findByTestId('about-cpu')).toHaveTextContent('42%');
    expect(screen.getByRole('meter', { name: 'Memory in use' })).toHaveAttribute('aria-valuetext', '1 GB of 4 GB');
    expect(screen.getByText('9.8.7, running for 2 minutes')).toBeInTheDocument();
    expect(screen.getByText('Ubuntu 26.04')).toBeInTheDocument();
  });

  it('holds no live figure in a region that is announced', async () => {
    show(ports(true));
    const cpu: HTMLElement = await screen.findByTestId('about-cpu');
    expect(cpu.closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
    expect(screen.getByTestId('about-memory').closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();
  });

  it('without the installed agent says what the browser says, as the browser\'s, and the way to the rest', async () => {
    agentMode.set('worker');
    show(ports(false));
    expect(await screen.findByRole('heading', { name: 'This device' })).toBeInTheDocument();
    expect(screen.getByText('Cores, as this browser says')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get the Citadel Agent' })).toHaveAttribute('href', '/agent');
    expect(screen.queryByTestId('about-cpu')).toBeNull();
  });

  it('copies exactly the text it shows', async () => {
    const write: Mock<(text: string) => Promise<void>> = vi.fn(async (): Promise<void> => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    show(ports(true));
    await screen.findByTestId('about-cpu');
    fireEvent.click(screen.getByTestId('about-copy'));
    await waitFor((): void => expect(write).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('about-details').textContent).toBe(write.mock.calls[0]?.[0]);
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('selects the text for the person when the browser refuses to copy', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (): Promise<void> => Promise.reject(new Error('refused')) }, configurable: true });
    show(ports(true));
    await screen.findByTestId('about-cpu');
    fireEvent.click(screen.getByTestId('about-copy'));
    await waitFor((): void => expect(window.getSelection()?.toString()).toBe(screen.getByTestId('about-details').textContent));
    expect(screen.queryByText('Copied')).toBeNull();
  });
});
