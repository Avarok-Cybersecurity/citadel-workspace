/**
 * What the account's offer of its connection may become, and whose traffic a change newly lets in,
 * which is asked about before it is saved (03 §3.7). Pure.
 */
import type { PeerInformation, VpnOffer, VpnOfferLimits } from 'citadel-internal-service-wasm-client';
import { OFFER_COPY } from './offer-copy';

/** Somebody the account knows: `username` is unique in a workspace, `name` is not. */
export type OfferPerson = { [Field in 'cid' | 'name' | 'username']: NonNullable<PeerInformation[Field]> };

/** Whose traffic a change lets in that the offer as it runs does not. */
export type NewlyLetIn = { kind: 'everybody' } | { kind: 'people'; people: readonly OfferPerson[] };

export const toEverybody = (offer: VpnOffer): boolean => offer.to === 'Everybody';
export const chosenPeople = (offer: VpnOffer): readonly bigint[] => (offer.to === 'Everybody' ? [] : offer.to.Chosen.people);
export const chosenRooms = (offer: VpnOffer): readonly string[] => (offer.to === 'Everybody' ? [] : offer.to.Chosen.rooms);

/** An offer to nobody is turned off with its last person. */
function offTo(offer: VpnOffer): VpnOffer {
  const nobody: boolean = !toEverybody(offer) && chosenPeople(offer).length === 0 && chosenRooms(offer).length === 0;
  return nobody ? { ...offer, enabled: false } : offer;
}

export function withPeople(offer: VpnOffer, people: readonly bigint[]): VpnOffer {
  return offTo({ ...offer, to: { Chosen: { people: [...people], rooms: [...chosenRooms(offer)] } } });
}

export function withPerson(offer: VpnOffer, cid: bigint, chosen: boolean): VpnOffer {
  const others: bigint[] = chosenPeople(offer).filter((held: bigint): boolean => held !== cid);
  return withPeople(offer, chosen ? [...others, cid] : others);
}

/** Whether it names anybody: without one it cannot be turned on. */
export const namesSomebody = (offer: VpnOffer): boolean => offTo({ ...offer, enabled: true }).enabled;

/** Null where saving `next` lets nobody new in. */
export function newlyLetIn(held: VpnOffer, next: VpnOffer, known: readonly OfferPerson[]): NewlyLetIn | null {
  if (!next.enabled) return null;
  if (toEverybody(next)) return held.enabled && toEverybody(held) ? null : { kind: 'everybody' };
  const already: readonly bigint[] = held.enabled ? chosenPeople(held) : [];
  if (held.enabled && toEverybody(held)) return null;
  const added: bigint[] = chosenPeople(next).filter((cid: bigint): boolean => !already.includes(cid));
  return added.length === 0 ? null : { kind: 'people', people: added.map((cid: bigint): OfferPerson => personNamed(cid, known)) };
}

/** One the account chose and no longer knows is still named, by number. */
export function personNamed(cid: bigint, known: readonly OfferPerson[]): OfferPerson {
  return known.find((p: OfferPerson): boolean => p.cid === cid) ?? { cid, name: OFFER_COPY.unknown, username: cid.toString() };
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
