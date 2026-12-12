/**
 * The `AppsResponse` variants of what members say about apps (citadel-workspace-types
 * `apps_social`): asks to install and their answers, reviews and ratings. Each record is read
 * exactly, but a list keeps the records this version can read and leaves out one it cannot, and
 * an ask naming a capability this version does not know keeps it as unknown: a field or a
 * capability added later degrades one record, never the whole answer.
 */
import type { AppRating, AppReview, AskState, Capability, InstallAsk } from 'citadel-workspace-client-ts';
import { exactly, isCapability, isInstallScope, isString, isStrings, keptOf, single } from './install-shape';

/** An ask as this version reads it: the capabilities it knows, and the names of any it does not. */
export type ReadAsk = Omit<InstallAsk, 'capabilities'> & { capabilities: Capability[]; unknownCapabilities: string[] };

export type SocialAnswer =
  | { kind: 'ask-sent'; ask: ReadAsk; approvers: number }
  | { kind: 'install-asks'; mine: ReadAsk[]; toAnswer: ReadAsk[] }
  | { kind: 'ask-answered'; ask: ReadAsk }
  | { kind: 'reviewed'; review: AppReview }
  | { kind: 'reviews'; appId: string; rating: AppRating; reviews: AppReview[]; mayReview: boolean }
  | { kind: 'review-removed'; appId: string; author: string }
  | { kind: 'ratings'; ratings: AppRating[] };

const isU64 = (v: unknown): v is bigint => typeof v === 'bigint' && v >= 0n && v < 2n ** 64n;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
const isStars = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const isList = (v: unknown): v is unknown[] => Array.isArray(v);

export function isAskState(v: unknown): v is AskState {
  return v === 'Open'
    || single(v, 'Approved', (x: unknown) => exactly(x, { by: isString, at_ms: isU64, install_id: isString }))
    || single(v, 'Declined', (x: unknown) => exactly(x, { by: isString, at_ms: isU64 }));
}

/** An ask record of the exact shape, its capabilities any names (sorted into known and unknown on reading). */
type WireAsk = Omit<InstallAsk, 'capabilities'> & { capabilities: string[] };
const isWireAsk = (v: unknown): v is WireAsk => exactly(v, {
  id: isString, app_id: isString, app_name: isString, version: isString, scope: isInstallScope,
  capabilities: isStrings, note: isString, asked_by: isString, asked_at_ms: isU64, state: isAskState,
});

function readAsk(ask: WireAsk): ReadAsk {
  return {
    ...ask,
    capabilities: ask.capabilities.filter(isCapability),
    unknownCapabilities: ask.capabilities.filter((c: string): boolean => !isCapability(c)),
  };
}

const asksOf = (list: unknown[]): ReadAsk[] => keptOf(list, isWireAsk).map(readAsk);

export const isAppReview = (v: unknown): v is AppReview =>
  exactly(v, { app_id: isString, author: isString, stars: isStars, text: isString, at_ms: isU64 });

export const isAppRating = (v: unknown): v is AppRating => exactly(v, { app_id: isString, count: isCount, total_stars: isCount });

type Json = Record<string, unknown>;
const inner = (payload: unknown, name: string): Json => (payload as Record<string, Json>)[name];

export function readSocialAnswer(payload: unknown): SocialAnswer | null {
  if (single(payload, 'AskSent', (x: unknown) => exactly(x, { ask: isWireAsk, approvers: isCount }))) {
    const a: Json = inner(payload, 'AskSent');
    return { kind: 'ask-sent', ask: readAsk(a.ask as WireAsk), approvers: a.approvers as number };
  }
  if (single(payload, 'InstallAsks', (x: unknown) => exactly(x, { mine: isList, to_answer: isList }))) {
    const a: Json = inner(payload, 'InstallAsks');
    return { kind: 'install-asks', mine: asksOf(a.mine as unknown[]), toAnswer: asksOf(a.to_answer as unknown[]) };
  }
  if (single(payload, 'AskAnswered', (x: unknown) => exactly(x, { ask: isWireAsk }))) {
    return { kind: 'ask-answered', ask: readAsk(inner(payload, 'AskAnswered').ask as WireAsk) };
  }
  if (single(payload, 'Reviewed', (x: unknown) => exactly(x, { review: isAppReview }))) {
    return { kind: 'reviewed', review: inner(payload, 'Reviewed').review as AppReview };
  }
  if (single(payload, 'Reviews', (x: unknown) => exactly(x, { app_id: isString, rating: isAppRating, reviews: isList, may_review: isBool }))) {
    const r: Json = inner(payload, 'Reviews');
    return { kind: 'reviews', appId: r.app_id as string, rating: r.rating as AppRating, reviews: keptOf(r.reviews as unknown[], isAppReview), mayReview: r.may_review as boolean };
  }
  if (single(payload, 'ReviewRemoved', (x: unknown) => exactly(x, { app_id: isString, author: isString }))) {
    const r: Json = inner(payload, 'ReviewRemoved');
    return { kind: 'review-removed', appId: r.app_id as string, author: r.author as string };
  }
  if (single(payload, 'Ratings', (x: unknown) => exactly(x, { ratings: isList }))) {
    return { kind: 'ratings', ratings: keptOf(inner(payload, 'Ratings').ratings as unknown[], isAppRating) };
  }
  return null;
}
