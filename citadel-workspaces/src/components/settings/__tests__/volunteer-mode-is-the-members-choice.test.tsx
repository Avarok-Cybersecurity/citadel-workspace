/**
 * Volunteer Mode, on Settings → Volunteer: off until the member turns it on,
 * saved through the agent for the signed-in session, reverted when the agent refuses, disabled
 * where the agent cannot forward, and showing what volunteering is doing from its session's
 * notifications.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VolunteerPage } from '../volunteer/VolunteerPage';
import { eventEmitter } from '@/lib/event-emitter';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import { ALICE, changeElsewhere, fakeAgent, lastSet, signedIn, UNCHOSEN, type Asked } from './fake-volunteer-agent';

const toggle = (): HTMLElement => screen.getByRole('switch', { name: VOLUNTEER_COPY.title });
const tell = (cid: bigint, event: unknown): void => {
  act((): void => { eventEmitter.emit('websocket-message', { VolunteerTunnelNotification: { cid, request_id: null, event } }); });
};

describe('Volunteer Mode', () => {
  it('is off for a member who never chose, with the green heart and what it means', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('volunteer-heart')).toHaveClass('text-success-emphasis');
    expect(screen.getByText(VOLUNTEER_COPY.privacy)).toBeInTheDocument();
    expect(screen.queryByTestId('volunteer-mode-controls')).toBeNull();
  });

  it('turning it on is saved for the signed-in session and shows the controls', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor((): void => expect(asked.some(([v]) => v === 'SetVolunteerSettings')).toBe(true));
    const [, body] = asked.find(([v]) => v === 'SetVolunteerSettings')!;
    expect(body.cid).toBe(ALICE);
    expect((body.settings as { mode: { enabled: boolean } }).mode.enabled).toBe(true);
    await waitFor((): void => expect(screen.getByTestId('volunteer-mode-controls')).toBeInTheDocument());
  });

  it('follows a change made outside this window, in the menu bar or another window', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    await changeElsewhere({ ...UNCHOSEN, mode: { ...UNCHOSEN.mode, enabled: true } });
    await waitFor((): void => expect(toggle()).toHaveAttribute('aria-checked', 'true'), { timeout: 5_000 });
    await changeElsewhere(UNCHOSEN);
    await waitFor((): void => expect(toggle()).toHaveAttribute('aria-checked', 'false'), { timeout: 5_000 });
  });

  it('a change the agent refuses is reverted', async () => {
    fakeAgent({ canVolunteer: true, refuse: true });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('a read that failed says so and reads again when asked', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false, failReads: 1 });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByText(/store unreadable/)).toBeInTheDocument());
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(asked.filter(([v]) => v === 'GetVolunteerSettings')).toHaveLength(2);
  });

  it('is disabled, saying why, where the agent cannot forward', async () => {
    fakeAgent({ canVolunteer: false, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByTestId('volunteer-cannot')).toHaveTextContent(VOLUNTEER_COPY.cannot));
    expect(toggle()).toBeDisabled();
  });

  it('can be turned on in an in-page agent, which says it pauses in a background tab', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false, inPage: true });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByTestId('volunteer-background')).toHaveTextContent(VOLUNTEER_COPY.background));
    expect(screen.queryByTestId('volunteer-cannot')).toBeNull();
    fireEvent.click(toggle());
    await waitFor((): void => expect(lastSet(asked)?.mode.enabled).toBe(true));
  });

  it('says nothing of background tabs for an installed agent', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(screen.queryByTestId('volunteer-background')).toBeNull();
  });

  it("shows whom it helps from its own session's notifications, and Stop now only while it helps", async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerPage resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor((): void => expect(screen.getByTestId('volunteer-live')).toHaveTextContent(VOLUNTEER_COPY.idle));
    expect(screen.queryByTestId('volunteer-stop')).toBeNull();
    tell(99n, { started: { between: [3n, 5n] } });
    expect(screen.getByTestId('volunteer-live')).toHaveTextContent(VOLUNTEER_COPY.idle);
    tell(ALICE, { started: { between: [3n, 5n] } });
    expect(screen.getByTestId('volunteer-live')).toHaveTextContent('Helping 1 peer now');
    expect(screen.getByTestId('volunteer-recent')).toHaveTextContent('Started helping');
    fireEvent.click(screen.getByTestId('volunteer-stop'));
    await waitFor((): void => {
      const sets: Asked = asked.filter(([v]) => v === 'SetVolunteerSettings');
      expect((sets.at(-1)![1].settings as { mode: { enabled: boolean } }).mode.enabled).toBe(false);
    });
  });
});
