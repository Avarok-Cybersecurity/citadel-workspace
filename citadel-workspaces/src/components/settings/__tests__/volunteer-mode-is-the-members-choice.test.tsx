/**
 * Volunteer Mode and the consent to be carried, in Settings: off until the member turns it on,
 * saved through the agent for the signed-in session, reverted when the agent refuses, disabled
 * where the agent cannot forward, and showing what volunteering is doing from its session's
 * notifications.
 */
import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { VolunteerRows } from '../VolunteerRows';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { VOLUNTEER_COPY } from '@/lib/volunteer/copy';
import type { VolunteerSettings } from 'citadel-internal-service-wasm-client';

type Asked = Array<[string, Record<string, unknown>]>;

const ALICE: bigint = 42n;
const UNCHOSEN: VolunteerSettings = { mode: { enabled: false, bandwidth: 'mbit5', help_with_calls: false }, relay_use: 'workspace' };

/** The agent's side: every request recorded; `refuse` answers sets with a failure. */
function fakeAgent(opts: { canVolunteer: boolean; refuse: boolean; failReads?: number }): Array<[string, Record<string, unknown>]> {
  let failReads: number = opts.failReads ?? 0;
  const asked: Array<[string, Record<string, unknown>]> = [];
  let held: unknown = UNCHOSEN;
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, Record<string, unknown>];
    asked.push([variant, body]);
    let answer: Record<string, unknown>;
    if (variant === 'GetVolunteerSettings' && failReads > 0) {
      failReads -= 1;
      answer = { VolunteerSettingsFailure: { cid: body.cid, request_id: body.request_id, message: 'store unreadable' } };
    } else if (variant === 'SetVolunteerSettings' && opts.refuse) {
      answer = { VolunteerSettingsFailure: { cid: body.cid, request_id: body.request_id, message: 'no session' } };
    } else {
      if (variant === 'SetVolunteerSettings') held = body.settings;
      answer = { VolunteerSettings: { cid: body.cid, request_id: body.request_id, settings: held, can_volunteer: opts.canVolunteer } };
    }
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', answer); });
  });
  return asked;
}

const signedIn = async (): Promise<bigint | null> => ALICE;
const toggle = (): HTMLElement => screen.getByRole('switch', { name: VOLUNTEER_COPY.title });
const tell = (cid: bigint, event: unknown): void => {
  act((): void => { eventEmitter.emit('websocket-message', { VolunteerTunnelNotification: { cid, request_id: null, event } }); });
};

describe('Volunteer Mode', () => {
  it('is off for a member who never chose, with the green heart and what it means', async () => {
    fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('volunteer-heart')).toHaveClass('text-success-emphasis');
    expect(screen.getByText(VOLUNTEER_COPY.privacy)).toBeInTheDocument();
    expect(screen.queryByTestId('volunteer-mode-controls')).toBeNull();
  });

  it('turning it on is saved for the signed-in session and shows the controls', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor((): void => expect(asked.some(([v]) => v === 'SetVolunteerSettings')).toBe(true));
    const [, body] = asked.find(([v]) => v === 'SetVolunteerSettings')!;
    expect(body.cid).toBe(ALICE);
    expect((body.settings as { mode: { enabled: boolean } }).mode.enabled).toBe(true);
    await waitFor((): void => expect(screen.getByTestId('volunteer-mode-controls')).toBeInTheDocument());
  });

  it('a change the agent refuses is reverted', async () => {
    fakeAgent({ canVolunteer: true, refuse: true });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    fireEvent.click(toggle());
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(toggle()).toHaveAttribute('aria-checked', 'false');
  });

  it('a read that failed says so and reads again when asked', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false, failReads: 1 });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByText(/store unreadable/)).toBeInTheDocument());
    expect(screen.queryByRole('switch')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /try again/i }));
    await waitFor((): void => expect(toggle()).not.toBeDisabled());
    expect(asked.filter(([v]) => v === 'GetVolunteerSettings')).toHaveLength(2);
  });

  it('is disabled, saying why, where the agent cannot forward', async () => {
    fakeAgent({ canVolunteer: false, refuse: false });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByTestId('volunteer-cannot')).toHaveTextContent(VOLUNTEER_COPY.cannot));
    expect(toggle()).toBeDisabled();
  });

  it("shows whom it helps from its own session's notifications, and Stop now only while it helps", async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerRows resolveCid={signedIn} />);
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

  it('the consent to be carried can be refused', async () => {
    const asked: Asked = fakeAgent({ canVolunteer: true, refuse: false });
    render(<VolunteerRows resolveCid={signedIn} />);
    await waitFor((): void => expect(screen.getByTestId('peer-relay-consent-setting')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('radio', { name: /Never/ }));
    await waitFor((): void => {
      const set: Asked[number] | undefined = asked.find(([v]) => v === 'SetVolunteerSettings');
      expect((set?.[1].settings as { relay_use: string } | undefined)?.relay_use).toBe('never');
    });
  });
});
