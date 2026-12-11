/**
 * The download chip beside the connection indicator: shown only while this tab runs the agent
 * itself, never on the installed agent; dismissed once per device, which a reload remembers.
 * The store is a Map behind the same two calls the browser's IndexedDB store answers.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { AgentDownloadChip } from '../AgentDownloadChip';
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import type { OnboardingStoreIO } from '@/lib/mobile-onboarding/onboarding-store';

type MemoryStore = OnboardingStoreIO & { data: Map<string, unknown> };

function memoryStore(): MemoryStore {
  const data: Map<string, unknown> = new Map();
  return { data, get: async (k: string): Promise<unknown> => data.get(k), put: async (k: string, v: unknown): Promise<void> => { data.set(k, v); } };
}

const chip = (): HTMLElement | null => screen.queryByTestId('agent-download-chip');

beforeEach(() => { agentMode.set('undecided'); });

describe('AgentDownloadChip', () => {
  it('appears while the tab runs the in-page agent, and links to the agent download page', async () => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="this-device" layout="icon" /></MemoryRouter>);
    const link: HTMLElement = await screen.findByTestId('agent-download-chip-link');
    expect(link).toHaveAttribute('href', '/agent');
    expect(link).toHaveAccessibleName('Download the agent');
    await waitFor(() => expect(link).toHaveAttribute('data-hot', 'true'));
  });

  it('keeps settled and dismissed apart: noticing the link does not hide the chip', async () => {
    agentMode.set('worker');
    const store: MemoryStore = memoryStore();
    render(<MemoryRouter><AgentDownloadChip store={store} audience="this-device" layout="icon" /></MemoryRouter>);
    const link: HTMLElement = await screen.findByTestId('agent-download-chip-link');
    await waitFor(() => expect(link).toHaveAttribute('data-hot', 'true'));
    await act(async (): Promise<void> => { fireEvent.pointerEnter(link); fireEvent.pointerLeave(link); });
    expect(link).toHaveAttribute('data-hot', 'false');
    expect(chip()).not.toBeNull();
    expect(store.data.get('agent-download-chip:dismissed')).toBeUndefined();
  });

  it('is absent on the installed agent and before the agent is chosen', async () => {
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="this-device" layout="icon" /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); });
    expect(chip()).toBeNull();
    act(() => { agentMode.set('loopback'); });
    expect(chip()).toBeNull();
    // NEGATIVE CONTROL: the same render, on the in-page agent, is the chip.
    act(() => { agentMode.set('worker'); });
    expect(await screen.findByTestId('agent-download-chip')).toBeInTheDocument();
  });

  it('goes when the installed agent takes over', async () => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="this-device" layout="icon" /></MemoryRouter>);
    await screen.findByTestId('agent-download-chip');
    act(() => { agentMode.set('loopback'); });
    expect(chip()).toBeNull();
  });

  it('stays dismissed on this device, across a remount', async () => {
    agentMode.set('worker');
    const store: MemoryStore = memoryStore();
    const first: RenderResult = render(<MemoryRouter><AgentDownloadChip store={store} audience="this-device" layout="icon" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Hide the download suggestion' }));
    await waitFor(() => expect(chip()).toBeNull());
    first.unmount();
    render(<MemoryRouter><AgentDownloadChip store={store} audience="this-device" layout="icon" /></MemoryRouter>);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(chip()).toBeNull();
    expect([...store.data.values()]).toContain(true);
  });

  it('on a phone, offers the desktop app for a computer, in words, and explains there is no phone app', async () => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="a-computer" layout="row" /></MemoryRouter>);
    const link: HTMLElement = await screen.findByTestId('agent-download-chip-link');
    expect(link).toHaveAttribute('href', '/agent');
    expect(link).toHaveAccessibleName('Get Citadel for your computer');
    expect(link).toHaveTextContent('Get Citadel for your computer');
    fireEvent.click(screen.getByRole('button', { name: 'About Citadel for computers' }));
    expect(await screen.findByTestId('agent-download-chip-why')).toHaveTextContent(/no Citadel app to download for phones/);
    // NEGATIVE CONTROL: the computer's chip is the icon alone, under the agent's name.
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="this-device" layout="icon" /></MemoryRouter>);
    await waitFor(() => expect(screen.getAllByTestId('agent-download-chip-link')).toHaveLength(2));
    const links: HTMLElement[] = screen.getAllByTestId('agent-download-chip-link');
    expect(links[1]).toHaveAccessibleName('Download the agent');
    expect(links[1]).toHaveTextContent('');
  });

  it('names the trade-off in its explanation', async () => {
    agentMode.set('worker');
    render(<MemoryRouter><AgentDownloadChip store={memoryStore()} audience="this-device" layout="icon" /></MemoryRouter>);
    fireEvent.click(await screen.findByRole('button', { name: 'Why download the agent' }));
    expect(await screen.findByTestId('agent-download-chip-why')).toHaveTextContent(/background tab to sleep/);
  });
});
