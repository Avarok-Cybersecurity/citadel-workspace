/**
 * Settings → VPN, "Share this computer's connection": off by default, nobody new is let in without a
 * yes to their name, and what stands is what the agent said. The requests, answers and notifications
 * are the real code; only the socket is replaced.
 */
import { describe, expect, it, vi, type Mock } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { VpnOffer, VpnOfferRefusal, VpnOfferView } from 'citadel-internal-service-wasm-client';
import { registerConversationSender } from '@/lib/agent-conversations/sender';
import { eventEmitter } from '@/lib/event-emitter';
import type { OfferPerson } from '@/lib/vpn/offer';
import { asTheClientGives } from '@/lib/vpn/__tests__/client-shape';
import { SESSION } from '@/lib/vpn/__tests__/vpn-view-fixtures';
import { VpnOfferCard } from '../VpnOfferCard';

const ANNA: OfferPerson = { cid: 11n, name: 'Anna Berg', username: 'anna' };
const OTHER_ANNA: OfferPerson = { cid: 12n, name: 'Anna Berg', username: 'anna2' };
const LIMITS: VpnOffer['limits'] = { total_kbps: 50_000, per_person_kbps: 20_000 };
const offer = (over: Partial<VpnOffer> = {}): VpnOffer => ({ enabled: false, to: { Chosen: { people: [], rooms: [] } }, limits: LIMITS, blocked_ports: [], records: { on: false, days: 30, most_mb: 100 }, ...over });
const chosen = (...people: bigint[]): VpnOffer['to'] => ({ Chosen: { people, rooms: [] } });
const holds = (over: Partial<VpnOfferView> = {}): VpnOfferView => ({ cid: SESSION, request_id: null, offer: offer(), cannot_lend: null, state: 'Off', used_by: [], cannot_write: null, ...over });

/** The agent: what it holds, and each offer it was asked to save. */
function agent(first: VpnOfferView, refuse?: VpnOfferRefusal): VpnOffer[] {
  const saved: VpnOffer[] = [];
  let held: VpnOfferView = first;
  registerConversationSender(async (request: Record<string, unknown>): Promise<void> => {
    const [variant, body] = Object.entries(request)[0] as [string, { request_id: string; offer: VpnOffer }];
    if (variant === 'SetVpnOffer') {
      saved.push(body.offer);
      if (refuse === undefined) held = { ...held, offer: body.offer, state: body.offer.enabled ? 'On' : 'Off' };
    }
    const answer: Record<string, unknown> = variant === 'SetVpnOffer' && refuse !== undefined
      ? { VpnOfferFailure: { cid: SESSION, request_id: body.request_id, reason: refuse } }
      : { VpnOffer: { ...held, request_id: body.request_id } };
    queueMicrotask((): void => { eventEmitter.emit('websocket-message', asTheClientGives(answer)); });
  });
  return saved;
}

const card = async (onAllow: (settled: (ok: boolean) => void) => void = (): void => undefined): Promise<void> => {
  render(<VpnOfferCard cid={SESSION} workspace="Tidewater Labs" known={{ people: [ANNA, OTHER_ANNA], spaces: [{ id: 'n1', label: 'Design › Reviews' }] }} network={{ graph: null, choices: new Map() }} spacesLabel="Spaces" onAllow={onAllow} />);
  await screen.findByTestId('vpn-offer');
};
const theSwitch = (): HTMLElement => screen.getByRole('switch', { name: "Share this computer's connection" });
const stands = (): HTMLElement => screen.getByTestId('vpn-offer-stands');
const agree = (): void => { fireEvent.click(screen.getByRole('button', { name: 'Share it' })); };

describe("sharing this computer's connection", () => {
  it('is off, and cannot be turned on for nobody', async () => {
    agent(holds());
    await card();
    expect(theSwitch()).toBeDisabled();
    expect(stands()).toHaveTextContent('Off. Nobody uses your connection.');
    expect(stands()).toHaveTextContent('Choose who may use it to turn this on.');
  });

  it('two people of one name are told apart, and turning it on asks about the one chosen', async () => {
    const saved: VpnOffer[] = agent(holds());
    await card();
    expect(screen.getByRole('checkbox', { name: 'Anna Berg (anna)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anna Berg (anna2)' }));
    await waitFor((): void => expect(theSwitch()).not.toBeDisabled());
    expect(saved).toEqual([offer({ to: chosen(12n) })]);
    fireEvent.click(theSwitch());
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Traffic from Anna Berg (anna2) will leave from your internet connection, under your address. You may be held responsible for it.');
    expect(saved).toHaveLength(1);
    agree();
    await waitFor((): void => expect(theSwitch()).toHaveAttribute('aria-checked', 'true'));
    expect(saved[1]).toEqual(offer({ enabled: true, to: chosen(12n) }));
  });

  it('while it is on, each new person is asked about, and "Not now" lets nobody in', async () => {
    const saved: VpnOffer[] = agent(holds({ state: 'On', offer: offer({ enabled: true, to: chosen(11n) }) }));
    await card();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anna Berg (anna2)' }));
    expect(screen.getByRole('alertdialog')).not.toHaveTextContent('(anna)');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    fireEvent.click(screen.getByRole('radio', { name: 'Everybody in Tidewater Labs who may use VPN' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('also people who join later');
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(saved).toEqual([]);
  });

  it('a space lets in its people, and the consent says so', async () => {
    const saved: VpnOffer[] = agent(holds({ state: 'On', offer: offer({ enabled: true, to: { Chosen: { people: [11n], rooms: ['gone'] } } }) }));
    await card();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Design › Reviews' }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('Traffic from the people of Design › Reviews, also those who join it later will leave');
    agree();
    await waitFor((): void => expect(saved).toHaveLength(1));
    expect(saved[0].to).toEqual({ Chosen: { people: [11n], rooms: ['gone', 'n1'] } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'A space you can no longer see' }));
    await waitFor((): void => expect(saved[1]?.to).toEqual({ Chosen: { people: [11n], rooms: ['n1'] } }));
  });

  it('taking the last person off turns it off', async () => {
    const saved: VpnOffer[] = agent(holds({ state: 'On', offer: offer({ enabled: true, to: chosen(11n) }) }));
    await card();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anna Berg (anna)' }));
    await waitFor((): void => expect(saved).toEqual([offer()]));
  });

  it('says who uses it, and why it ended, as the agent tells every window', async () => {
    const running: VpnOfferView = holds({ state: 'On', offer: offer({ enabled: true, to: chosen(11n) }) });
    const saved: VpnOffer[] = agent(running);
    await card();
    const tell = (view: VpnOfferView): void => act((): void => { eventEmitter.emit('websocket-message', asTheClientGives({ VpnOfferNotification: view })); });
    tell({ ...running, used_by: [11n, 99n] });
    expect(stands()).toHaveTextContent('Using it now: Anna Berg (anna) and Someone no longer in your contacts (99).');
    tell({ ...running, cid: 5n, state: 'Off' });
    expect(stands()).toHaveTextContent('Using it now');
    tell({ ...running, state: { Ended: { because: 'ComputerSlept' } } });
    expect(stands()).toHaveTextContent('This computer slept, so nobody can use its connection any more.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor((): void => expect(saved).toEqual([running.offer]));
  });

  it('a computer that cannot says why in place of the choices, and asks for a missing permission', async () => {
    agent(holds({ cannot_lend: 'NotAllowed' }));
    const allow: Mock = vi.fn();
    await card(allow);
    expect(theSwitch()).toBeDisabled();
    expect(screen.queryByTestId('vpn-offer-who')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Allow…' }));
    expect(allow).toHaveBeenCalledOnce();
  });

  it('a refusal is said, and what the agent holds stays shown', async () => {
    agent(holds({ offer: offer({ to: chosen(11n) }) }), { TooManyPeople: { max: 64 } });
    await card();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Anna Berg (anna2)' }));
    await waitFor((): void => expect(stands()).toHaveTextContent('Choose at most 64 people.'));
    expect(screen.getByRole('checkbox', { name: 'Anna Berg (anna2)' })).not.toBeChecked();
  });

  it('nobody can be given more of the line than all together', async () => {
    const saved: VpnOffer[] = agent(holds());
    await card();
    fireEvent.change(screen.getByLabelText('Each person, Mbit/s'), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    expect(screen.getByText('One person cannot get more than all together.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Each person, Mbit/s'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save limits' }));
    await waitFor((): void => expect(saved).toEqual([offer({ limits: { total_kbps: 50_000, per_person_kbps: 5_000 } })]));
  });
});
