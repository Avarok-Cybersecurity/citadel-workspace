/**
 * The `AppsResponse` variants of what members say about apps (citadel-workspace-types
 * `apps_social`): asks to install and their answers, reviews and ratings, read as strictly as
 * apps-peer-answer.ts reads its own. Anything not exactly one of these is not one of these.
 */
import type { AppRating, AppReview, AskState, InstallAsk } from 'citadel-workspace-client-ts';
import { exactly, isCapability, isInstallScope, isString, single } from './install-shape';

export type SocialAnswer =
  | { kind: 'ask-sent'; ask: InstallAsk; approvers: number }
  | { kind: 'install-asks'; mine: InstallAsk[]; toAnswer: InstallAsk[] }
  | { kind: 'ask-answered'; ask: InstallAsk }
  | { kind: 'reviewed'; review: AppReview }
  | { kind: 'reviews'; appId: string; rating: AppRating; reviews: AppReview[]; mayReview: boolean }
  | { kind: 'review-removed'; appId: string; author: string }
  | { kind: 'ratings'; ratings: AppRating[] };

const isU64 = (v: unknown): v is bigint => typeof v === 'bigint' && v >= 0n && v < 2n ** 64n;
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 0xffff_ffff;
const isStars = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 5;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const listOf = <T>(check: (x: unknown) => x is T) => (v: unknown): v is T[] => Array.isArray(v) && v.every(check);

export function isAskState(v: unknown): v is AskState {
  return v === 'Open'
    || single(v, 'Approved', (x: unknown) => exactly(x, { by: isString, at_ms: isU64, install_id: isString }))
    || single(v, 'Declined', (x: unknown) => exactly(x, { by: isString, at_ms: isU64 }));
}

export function isInstallAsk(v: unknown): v is InstallAsk {
  return exactly(v, {
    id: isString, app_id: isString, app_name: isString, version: isString, scope: isInstallScope,
    capabilities: (x: unknown) => Array.isArray(x) && x.every(isCapability), note: isString,
    asked_by: isString, asked_at_ms: isU64, state: isAskState,
  });
}

export const isAppReview = (v: unknown): v is AppReview =>
  exactly(v, { app_id: isString, author: isString, stars: isStars, text: isString, at_ms: isU64 });

export const isAppRating = (v: unknown): v is AppRating => exactly(v, { app_id: isString, count: isCount, total_stars: isCount });

type Json = Record<string, unknown>;
const inner = (payload: unknown, name: string): Json => (payload as Record<string, Json>)[name];
const isAsks = listOf(isInstallAsk);

export function readSocialAnswer(payload: unknown): SocialAnswer | null {
  if (single(payload, 'AskSent', (x: unknown) => exactly(x, { ask: isInstallAsk, approvers: isCount }))) {
    const a: Json = inner(payload, 'AskSent');
    return { kind: 'ask-sent', ask: a.ask as InstallAsk, approvers: a.approvers as number };
  }
  if (single(payload, 'InstallAsks', (x: unknown) => exactly(x, { mine: isAsks, to_answer: isAsks }))) {
    const a: Json = inner(payload, 'InstallAsks');
    return { kind: 'install-asks', mine: a.mine as InstallAsk[], toAnswer: a.to_answer as InstallAsk[] };
  }
  if (single(payload, 'AskAnswered', (x: unknown) => exactly(x, { ask: isInstallAsk }))) {
    return { kind: 'ask-answered', ask: inner(payload, 'AskAnswered').ask as InstallAsk };
  }
  if (single(payload, 'Reviewed', (x: unknown) => exactly(x, { review: isAppReview }))) {
    return { kind: 'reviewed', review: inner(payload, 'Reviewed').review as AppReview };
  }
  if (single(payload, 'Reviews', (x: unknown) => exactly(x, { app_id: isString, rating: isAppRating, reviews: listOf(isAppReview), may_review: isBool }))) {
    const r: Json = inner(payload, 'Reviews');
    return { kind: 'reviews', appId: r.app_id as string, rating: r.rating as AppRating, reviews: r.reviews as AppReview[], mayReview: r.may_review as boolean };
  }
  if (single(payload, 'ReviewRemoved', (x: unknown) => exactly(x, { app_id: isString, author: isString }))) {
    const r: Json = inner(payload, 'ReviewRemoved');
    return { kind: 'review-removed', appId: r.app_id as string, author: r.author as string };
  }
  if (single(payload, 'Ratings', (x: unknown) => exactly(x, { ratings: listOf(isAppRating) }))) {
    return { kind: 'ratings', ratings: inner(payload, 'Ratings').ratings as AppRating[] };
  }
  return null;
}
