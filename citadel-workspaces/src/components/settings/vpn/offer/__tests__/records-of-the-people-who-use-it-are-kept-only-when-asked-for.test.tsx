/**
 * Settings → VPN, "Keep connection records" on the lender's card: off until the person turns it on
 * and says yes, with the days and the size they chose, and shown only as the agent answered. The
 * requests, answers and notifications are the real code; only the socket is replaced.
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { VpnLendRecords, VpnOffer, VpnOfferRefusal, VpnOfferView } from 'citadel-internal-service-wasm-client';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { VpnOfferCard } from '../VpnOfferCard';

/** As the agent gives them to somebody who chose nothing yet. */
const UNCHOSEN: VpnLendRecords = { on: false, days: 30, most_mb: 100 };
const offer = (records: VpnLendRecords): VpnOffer => ({ enabled: true, to: 'Everybody', limits: { total_kbps: 50_000, per_person_kbps: 20_000 }, blocked_ports: [], records });

/** The agent: each choice it was asked to save. It answers once `answers` resolves. */
function agent(first: VpnLendRecords, { refuse, answers = Promise.resolve() }: { refuse?: VpnOfferRefusal; answers?: Promise<void> } = {}): VpnLendRecords[] {
  const saved: VpnLendRecords[] = [];
  let held: VpnOfferView = { cid: SESSION, request_id: null, offer: offer(first), cannot_lend: null, state: 'On', used_by: [], cannot_write: null };
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string; offer: VpnOffer }];
    const sets: boolean = variant === 'SetVpnOffer';
    if (sets) saved.push(body.offer.records);
    if (sets && refuse === undefined) held = { ...held, offer: body.offer };
    const answer: Record<string, unknown> = sets && refuse !== undefined
      ? { VpnOfferFailure: { cid: SESSION, request_id: body.request_id, reason: refuse } }
      : { VpnOffer: { ...held, request_id: body.request_id } };
    void (sets ? answers : Promise.resolve()).then((): void => { eventEmitter.emit('websocket-message', asTheClientGives(answer)); });
  });
  return saved;
}

const card = async (): Promise<void> => {
  render(<VpnOfferCard cid={SESSION} workspace="Tidewater Labs" known={{ people: [], spaces: [] }} network={{ graph: null, choices: new Map() }} spacesLabel="Spaces" onAllow={(): void => undefined} />);
  await screen.findByTestId('vpn-offer-records');
};
const theSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'Keep connection records' });
const records = (): HTMLElement => screen.getByTestId('vpn-offer-records');
const type = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const save = (): void => { fireEvent.click(screen.getByRole('button', { name: 'Save days and size' })); };

describe('keeping records of the people who use the connection', () => {
  it('is off, says what is kept either way, and starts from the days and size the agent gives', async () => {
    agent(UNCHOSEN);
    await card();
    expect(theSwitch()).not.toBeChecked();
    expect(theSwitch()).toHaveAccessibleDescription('Only how much data each person uses each day is kept. People can choose for themselves, and their choice comes first.');
    expect(screen.getByLabelText('Keep for')).toHaveValue(30);
    expect(screen.getByLabelText('Keep for')).toHaveAccessibleDescription('days');
    expect(screen.getByLabelText('Use at most')).toHaveValue(100);
    expect(records()).not.toHaveTextContent('No new records are kept.');
  });

  it('asks before it is turned on, and "Not now" saves nothing', async () => {
    const saved: VpnLendRecords[] = agent(UNCHOSEN);
    await card();
    fireEvent.click(theSwitch());
    const asked: HTMLElement = screen.getByRole('alertdialog', { name: 'Keep records about the people who use your connection?' });
    expect(asked).toHaveAccessibleDescription('They are told, and must agree first. The records stay on this computer, and you are responsible for them. Some countries have rules for this.');
    fireEvent.click(within(asked).getByRole('button', { name: 'Not now' }));
    expect(saved).toEqual([]);
    expect(theSwitch()).not.toBeChecked();
  });

  it('a yes keeps them for the days and in the size typed, and is shown once the agent said so', async () => {
    let answer: () => void = (): void => undefined;
    const saved: VpnLendRecords[] = agent(UNCHOSEN, { answers: new Promise<void>((done: () => void): void => { answer = done; }) });
    await card();
    type('Keep for', '7');
    type('Use at most', '250');
    fireEvent.click(theSwitch());
    fireEvent.click(screen.getByRole('button', { name: 'Keep records' }));
    await waitFor((): void => expect(saved).toEqual([{ on: true, days: 7, most_mb: 250 }]));
    expect(theSwitch()).not.toBeChecked();
    expect(theSwitch()).toBeDisabled();
    answer();
    await waitFor((): void => expect(theSwitch()).toBeChecked());
    expect(records()).toHaveTextContent('For each connection, this computer keeps who made it, the time, the address and port, and how much data passed. Never what was sent.');
    expect(records()).toHaveTextContent('People can choose for themselves, and their choice comes first.');
  });

  it('is turned off without a question, and says when the older ones go, in the days chosen', async () => {
    const saved: VpnLendRecords[] = agent({ on: true, days: 7, most_mb: 100 });
    await card();
    fireEvent.click(theSwitch());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    await waitFor((): void => expect(theSwitch()).not.toBeChecked());
    expect(saved).toEqual([{ on: false, days: 7, most_mb: 100 }]);
    expect(within(records()).getByRole('status')).toHaveTextContent('No new records are kept. Older ones are deleted after 7 days.');
  });

  it('the days and the size are changed while it is on, and a number that cannot be is refused beside its field', async () => {
    const saved: VpnLendRecords[] = agent({ on: true, days: 30, most_mb: 100 });
    await card();
    for (const [label, wrong, right] of [['Keep for', '366', '30'], ['Keep for', '0', '30'], ['Keep for', '1.5', '30'], ['Keep for', '', '30'], ['Use at most', '0', '100']]) {
      type(label, wrong);
      save();
      expect(screen.getByLabelText(label)).toBeInvalid();
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(/Records are kept from 1 to 365 days, in at least 1 MB\./);
      type(label, right);
    }
    expect(saved).toEqual([]);
    type('Keep for', '365');
    save();
    await waitFor((): void => expect(saved).toEqual([{ on: true, days: 365, most_mb: 100 }]));
  });

  it('a number that cannot be kept is said before the question', async () => {
    agent(UNCHOSEN);
    await card();
    type('Keep for', '400');
    fireEvent.click(theSwitch());
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByLabelText('Keep for')).toBeInvalid();
  });

  it('a refusal is said in words, and it stays off', async () => {
    agent(UNCHOSEN, { refuse: 'Unavailable' });
    await card();
    fireEvent.click(theSwitch());
    fireEvent.click(screen.getByRole('button', { name: 'Keep records' }));
    await waitFor((): void => expect(screen.getByTestId('vpn-offer-stands')).toHaveTextContent('This could not be saved right now. Try again in a moment.'));
    expect(theSwitch()).not.toBeChecked();
  });
});
