/**
 * Settings → Volunteer: General (the switch, who you help, what it is doing), Network (the four
 * limits, saved through the agent, and a reset to the agent's own defaults), and Compute, which is
 * not here yet. The real hook, requests and response routing run; only the socket is faked.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { VolunteerPage } from '../VolunteerPage';
import { PeerRelayConsentSection } from '../../PeerRelayConsentSection';
import { LIMITS_COPY, VOLUNTEER_COPY, VOLUNTEER_PAGE_COPY } from '@/lib/volunteer/copy';
import { AGENT_DEFAULTS, fakeAgent, lastSet, signedIn, type Asked } from '../../__tests__/fake-volunteer-agent';

const page = (): ReturnType<typeof render> => render(<VolunteerPage resolveCid={signedIn} />);
const ready = async (): Promise<void> => { await waitFor((): void => expect(screen.getByRole('switch', { name: VOLUNTEER_COPY.title })).not.toBeDisabled()); };
const field = (label: string): HTMLInputElement => screen.getByLabelText(label) as HTMLInputElement;

describe('the Volunteer page', () => {
  it('opens on General: the switch, off, with the heart and who you help', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    expect(screen.getByRole('tab', { name: VOLUNTEER_PAGE_COPY.general, selected: true })).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: VOLUNTEER_COPY.title })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('volunteer-heart')).toHaveClass('text-success-emphasis');
    expect(screen.getByTestId('volunteer-scope')).toHaveTextContent(VOLUNTEER_PAGE_COPY.scope);
  });

  it('shows the tunnels in use against the limit while on', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    fireEvent.click(screen.getByRole('switch', { name: VOLUNTEER_COPY.title }));
    await waitFor((): void => expect(screen.getByTestId('volunteer-tunnels')).toHaveTextContent('0 of 4'));
  });

  it('Network shows the held limits and saves a changed one in the units the agent takes', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    await userEvent.click(screen.getByRole('tab', { name: VOLUNTEER_PAGE_COPY.network }));
    expect([LIMITS_COPY.totalBandwidth, LIMITS_COPY.peerBandwidth, LIMITS_COPY.totalTunnels, LIMITS_COPY.peerTunnels].map((l: string): string => field(l).value))
      .toEqual(['5', '2', '4', '3']);
    fireEvent.change(field(LIMITS_COPY.peerBandwidth), { target: { value: '3.5' } });
    fireEvent.change(field(LIMITS_COPY.peerTunnels), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: LIMITS_COPY.save }));
    await waitFor((): void => expect(lastSet(asked)?.mode.limits.network.bandwidth_kbps.per_peer).toBe(3_500));
    expect(lastSet(asked)?.mode.limits.network.tunnels).toEqual({ total: 4, per_peer: 2 });
  });

  it("Reset to defaults sends the agent's defaults, not numbers of the page's own", async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    await userEvent.click(screen.getByRole('tab', { name: VOLUNTEER_PAGE_COPY.network }));
    fireEvent.click(screen.getByRole('button', { name: LIMITS_COPY.reset }));
    await waitFor((): void => expect(lastSet(asked)?.mode.limits).toEqual(AGENT_DEFAULTS));
    await waitFor((): void => expect(field(LIMITS_COPY.totalBandwidth).value).toBe('7'));
  });

  it('a per-peer limit above its total is held back, not sent', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    await userEvent.click(screen.getByRole('tab', { name: VOLUNTEER_PAGE_COPY.network }));
    expect(field(LIMITS_COPY.peerTunnels)).toHaveAttribute('max', '4');
    fireEvent.change(field(LIMITS_COPY.peerTunnels), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: LIMITS_COPY.save }));
    await new Promise<void>((r: () => void): void => { setTimeout(r, 50); });
    expect(lastSet(asked)).toBeUndefined();
    expect(field(LIMITS_COPY.peerTunnels)).toHaveAttribute('aria-invalid', 'true');
  });

  it('Compute says it is coming', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    page();
    await ready();
    await userEvent.click(screen.getByRole('tab', { name: VOLUNTEER_PAGE_COPY.compute }));
    expect(screen.getByTestId('volunteer-compute')).toHaveTextContent('Decentralized & Distributed AI Coming Soon!');
  });
});

describe('Privacy', () => {
  it('keeps the consent to be carried, links to the Volunteer page, and holds no second switch', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<MemoryRouter><PeerRelayConsentSection resolveCid={signedIn} /></MemoryRouter>);
    await waitFor((): void => expect(screen.getByTestId('peer-relay-consent-setting')).toBeInTheDocument());
    expect(screen.queryByRole('switch', { name: VOLUNTEER_COPY.title })).toBeNull();
    expect(screen.getByRole('link', { name: VOLUNTEER_PAGE_COPY.linkFromPrivacy })).toHaveAttribute('href', '/settings/volunteer');
    fireEvent.click(screen.getByRole('radio', { name: /Never/ }));
    await waitFor((): void => expect(lastSet(asked)?.relay_use).toBe('never'));
  });
});
