/**
 * "Upgrade plan" over the member's own session: `OpenUpgradeCheckout`, answered with
 * `UpgradeCheckout`. The server decides from the session's account whether this member may change
 * the plan; a refusal (no permission, or a server with no billing) is an `Error` answer, which
 * rejects here.
 *
 * The answer's `checkout_url` goes to the caller and is never logged. The plan changes only when
 * Stripe's webhook has applied it, so the caller reads the plan afterwards rather than trusting
 * this answer or the Checkout's redirect.
 */
import type { UpgradeCheckoutAnswer, UpgradePlan } from 'citadel-workspace-client-ts';
import { awaitWriteResponse } from './await-write-response';
import type { ProtocolSender } from './workspace-operations';

type BareAnswer = Extract<UpgradeCheckoutAnswer, string>;
const BARE: ReadonlySet<string> = new Set(['NotFree', 'Completing', 'NotConfigured'] satisfies BareAnswer[]);

function stringField(record: Record<string, unknown>, variant: string, field: string): string | null {
  const inner: unknown = record[variant];
  if (!inner || typeof inner !== 'object') return null;
  const value: unknown = (inner as Record<string, unknown>)[field];
  return typeof value === 'string' ? value : null;
}

/** The answer an `UpgradeCheckout` payload carries, or null for anything else. */
export function parseUpgradeCheckoutAnswer(payload: unknown): UpgradeCheckoutAnswer | null {
  if (typeof payload === 'string') return BARE.has(payload) ? (payload as UpgradeCheckoutAnswer) : null;
  if (!payload || typeof payload !== 'object') return null;
  const record: Record<string, unknown> = payload as Record<string, unknown>;
  const url: string | null = stringField(record, 'Opened', 'checkout_url');
  if (url !== null) return { Opened: { checkout_url: url } };
  const refused: string | null = stringField(record, 'Refused', 'reason');
  if (refused !== null) return { Refused: { reason: refused } };
  const unavailable: string | null = stringField(record, 'Unavailable', 'reason');
  if (unavailable !== null) return { Unavailable: { reason: unavailable } };
  return null;
}

/** Sends `OpenUpgradeCheckout` for `plan` and resolves with the server's answer; rejects with its refusal. */
export async function openUpgradeCheckout(sender: ProtocolSender, plan: UpgradePlan): Promise<UpgradeCheckoutAnswer> {
  let answered: UpgradeCheckoutAnswer | null = null;
  await awaitWriteResponse('OpenUpgradeCheckout', sender, { OpenUpgradeCheckout: { plan } }, (payload: unknown): boolean => {
    answered = parseUpgradeCheckoutAnswer(payload);
    return answered !== null;
  });
  if (answered === null) throw new Error("OpenUpgradeCheckout: the server's answer carried no checkout answer");
  return answered;
}
