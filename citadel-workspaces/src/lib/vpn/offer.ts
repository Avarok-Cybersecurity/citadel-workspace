/**
 * What the account's offer of its connection may become, and whose traffic a change newly lets in,
 * which is asked about before it is saved (03 §3.7). Pure.
 */
import type { PeerInformation, VpnOffer, VpnOfferLimits } from 'citadel-internal-service-wasm-client';
import type { TrustNodeOption } from '@/lib/messaging-trust/trust-choice';
import { OFFER_COPY } from './offer-copy';

/** Somebody the account knows: `username` is unique in a workspace, `name` is not. */
export type OfferPerson = { [Field in 'cid' | 'name' | 'username']: NonNullable<PeerInformation[Field]> };

/** A space of the workspace, by its path from the top. */
export type OfferSpace = TrustNodeOption;

/** Whom and which spaces the account can choose from. */
export interface OfferChoices { people: readonly OfferPerson[]; spaces: readonly OfferSpace[] }

/** Whose traffic a change lets in that the offer as it runs does not. */
export type NewlyLetIn = { kind: 'everybody' } | ({ kind: 'chosen' } & OfferChoices);

export const toEverybody = (offer: VpnOffer): boolean => offer.to === 'Everybody';
export const chosenPeople = (offer: VpnOffer): readonly bigint[] => (offer.to === 'Everybody' ? [] : offer.to.Chosen.people);
export const chosenSpaces = (offer: VpnOffer): readonly string[] => (offer.to === 'Everybody' ? [] : offer.to.Chosen.rooms);

/** An offer to nobody is turned off with the last it named. */
function offTo(offer: VpnOffer): VpnOffer {
  const nobody: boolean = !toEverybody(offer) && chosenPeople(offer).length === 0 && chosenSpaces(offer).length === 0;
  return nobody ? { ...offer, enabled: false } : offer;
}

const toChosen = (offer: VpnOffer, people: readonly bigint[], rooms: readonly string[]): VpnOffer => offTo({ ...offer, to: { Chosen: { people: [...people], rooms: [...rooms] } } });
const toggled = <Id>(held: readonly Id[], id: Id, on: boolean): Id[] => [...held.filter((other: Id): boolean => other !== id), ...(on ? [id] : [])];

/** To the chosen, of whom there are none yet after "everybody". */
export const withChosenOnly = (offer: VpnOffer): VpnOffer => toChosen(offer, chosenPeople(offer), chosenSpaces(offer));
export const withPerson = (offer: VpnOffer, cid: bigint, on: boolean): VpnOffer => toChosen(offer, toggled(chosenPeople(offer), cid, on), chosenSpaces(offer));
export const withSpace = (offer: VpnOffer, id: string, on: boolean): VpnOffer => toChosen(offer, chosenPeople(offer), toggled(chosenSpaces(offer), id, on));

/** Whether it names anybody: without one it cannot be turned on. */
export const namesSomebody = (offer: VpnOffer): boolean => offTo({ ...offer, enabled: true }).enabled;

/** Null where saving `next` lets nobody new in. */
export function newlyLetIn(held: VpnOffer, next: VpnOffer, known: OfferChoices): NewlyLetIn | null {
  if (!next.enabled || (held.enabled && toEverybody(held))) return null;
  if (toEverybody(next)) return { kind: 'everybody' };
  const added = <Id>(of: (offer: VpnOffer) => readonly Id[]): Id[] => of(next).filter((id: Id): boolean => !held.enabled || !of(held).includes(id));
  const people: OfferPerson[] = added(chosenPeople).map((cid: bigint): OfferPerson => personNamed(cid, known.people));
  const spaces: OfferSpace[] = added(chosenSpaces).map((id: string): OfferSpace => spaceNamed(id, known.spaces));
  return people.length + spaces.length === 0 ? null : { kind: 'chosen', people, spaces };
}

/** One the account chose and no longer knows is still named, by number. */
export function personNamed(cid: bigint, known: readonly OfferPerson[]): OfferPerson {
  return known.find((p: OfferPerson): boolean => p.cid === cid) ?? { cid, name: OFFER_COPY.unknown, username: cid.toString() };
}

/** Likewise a space that was removed, or that the account may no longer see. */
export function spaceNamed(id: string, known: readonly OfferSpace[]): OfferSpace {
  return known.find((s: OfferSpace): boolean => s.id === id) ?? { id, label: OFFER_COPY.unknownSpace };
}

export interface LimitsDraft { total: string; perPerson: string }
export type LimitsCheck = { ok: true; limits: VpnOfferLimits } | { ok: false; field: keyof LimitsDraft; message: string };

const KBPS_PER_MBPS: number = 1_000;
const MOST_KBPS: number = 0xffff_ffff;

export const limitsDraft = (l: VpnOfferLimits): LimitsDraft => ({ total: String(l.total_kbps / KBPS_PER_MBPS), perPerson: String(l.per_person_kbps / KBPS_PER_MBPS) });

function kbps(mbps: string): number | null {
  const value: number = Math.round(Number(mbps) * KBPS_PER_MBPS);
  return mbps.trim() !== '' && value >= 1 && value <= MOST_KBPS ? value : null;
}

export function checkLimits(d: LimitsDraft): LimitsCheck {
  const total: number | null = kbps(d.total);
  if (total === null) return { ok: false, field: 'total', message: OFFER_COPY.speedInvalid };
  const perPerson: number | null = kbps(d.perPerson);
  if (perPerson === null) return { ok: false, field: 'perPerson', message: OFFER_COPY.speedInvalid };
  if (perPerson > total) return { ok: false, field: 'perPerson', message: OFFER_COPY.perPersonAboveTotal };
  return { ok: true, limits: { total_kbps: total, per_person_kbps: perPerson } };
}
