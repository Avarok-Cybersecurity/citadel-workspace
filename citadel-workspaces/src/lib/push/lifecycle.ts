/**
 * The push registration's life after it was turned on (the decisions; lifecycle-store.ts records,
 * push-browser.ts binds the browser):
 *
 * - `reconcilePush`, at an account's open and whenever the worker renewed the subscription
 *   (public/push-sw.js `pushsubscriptionchange`): registers the browser's subscription again when
 *   it is not the one the server was given. iOS renews without any event, so the comparison at
 *   open is what covers it. It never asks for permission: a registration was made with it.
 * - `signOutPush`, from an explicit sign-out while the session is live: unregisters this device
 *   from that account's server, keeping the browser subscribed for any other account. It never
 *   rejects, because nothing here may stop a sign-out. A server that cannot be told is reported
 *   and the record is kept as leaving: it keeps nothing subscribed for itself, and the account's
 *   next open unregisters it (the request needs that account's session).
 */
import type { PushAnswer } from './server-answers';
import { disablePush, registerDevice, releaseThisBrowser, serverPushKey, type BrowserSubscription, type EnableOutcome, type PushDeviceIO } from './subscribe';
import {
  everyServerToldAgain, inUse, leaving, reconcileStep, recordOf, unchanged,
  type PushRegistration, type ReconcileStep,
} from './lifecycle-store';

export type ReconcileOutcome =
  | { status: 'not-registered' | 'current' | 'unregistered' | 'registered-again' }
  | { status: 'blocked' }
  | { status: 'waits-for-sign-in' }
  | { status: 'unavailable'; reason: string };

export type SignOutPushOutcome = 'not-registered' | 'unregistered' | 'deferred';

export async function reconcilePush(cid: bigint, io: PushDeviceIO): Promise<ReconcileOutcome> {
  if (await io.lifecycle.takeResubscribed()) await io.lifecycle.update(everyServerToldAgain);
  const record: PushRegistration | null = recordOf(await io.lifecycle.update(unchanged), cid);
  if (record === null) return { status: 'not-registered' };
  if (record.leaving) {
    await disablePush(cid, io);
    return { status: 'unregistered' };
  }
  // Permission withdrawn in the browser's settings: nothing can be subscribed, and nothing is asked.
  if (io.support().kind !== 'supported') return { status: 'blocked' };
  const current: BrowserSubscription | null = await io.current();
  const step: ReconcileStep = reconcileStep(record, current?.endpoint ?? null);
  if (step === 'current') return { status: 'current' };
  const answer: PushAnswer = await io.server.ask(cid, 'GetPushKey');
  if (answer.kind === 'unavailable') {
    // The server says it will not push to this account any more: it stops using the subscription.
    await releaseThisBrowser(cid, io);
    return { status: 'unavailable', reason: answer.reason };
  }
  if (answer.kind !== 'key') throw new Error(`GetPushKey was answered with ${answer.kind}`);
  const outcome: EnableOutcome = await registerDevice(cid, serverPushKey(answer), io);
  if (outcome.status === 'on') return { status: 'registered-again' };
  if (outcome.status === 'waits-for-sign-in') return { status: 'waits-for-sign-in' };
  if (outcome.status === 'unavailable') return outcome;
  throw new Error(`registering again was answered with ${outcome.status}`);
}

/** `cid` signed in on this page: what waited for that is finished. Nothing else is looked at. */
export async function finishAfterSignIn(cid: bigint, io: PushDeviceIO): Promise<ReconcileOutcome> {
  if (recordOf(await io.lifecycle.update(unchanged), cid)?.waits === undefined) return { status: 'not-registered' };
  return reconcilePush(cid, io);
}

export async function signOutPush(cid: bigint, io: PushDeviceIO, report: (error: unknown) => void): Promise<SignOutPushOutcome> {
  try {
    if (recordOf(await io.lifecycle.update(unchanged), cid) === null) return 'not-registered';
    try {
      await disablePush(cid, io);
      return 'unregistered';
    } catch (error: unknown) {
      report(error);
      const left: readonly PushRegistration[] = await io.lifecycle.update(leaving(cid));
      if (!inUse(left)) await io.unsubscribe();
      return 'deferred';
    }
  } catch (error: unknown) {
    report(error);
    return 'deferred';
  }
}
