/**
 * A window signed in with a pairing's key takes itself off the account's roster when it is done
 * (`WithdrawOwnDevice`): its key lived only in this window's memory, so the entry could never sign
 * in again and would only take one of the account's sixteen slots. Best effort: whatever the agent
 * answers, the window still finishes, but a refusal or silence is reported, never dropped.
 */
import type { AgentLink } from './consent-sign-in';

/** A withdrawal is one server round trip; the window waits no longer than this before it goes on. */
export const WITHDRAW_TIMEOUT_MS: number = 5_000;

export type WithdrawAnswer =
  | { readonly withdrawn: true; readonly deviceIdHex: string }
  | { readonly withdrawn: false; readonly message: string };

const record = (value: unknown): Record<string, unknown> | null =>
  (typeof value === 'object' && value !== null ? value as Record<string, unknown> : null);

export const withdrawRequest = (requestId: string, cid: bigint): { WithdrawOwnDevice: { request_id: string; cid: bigint } } =>
  ({ WithdrawOwnDevice: { request_id: requestId, cid } });

/** The agent's answer to the withdrawal named `requestId`; undefined for any other message. */
export function withdrawAnswerOf(message: unknown, requestId: string): WithdrawAnswer | undefined {
  const m: Record<string, unknown> | null = record(message);
  const done: Record<string, unknown> | null = record(m?.AccountDeviceWithdrawn);
  if (done?.request_id === requestId) return { withdrawn: true, deviceIdHex: String(done.device_id_hex ?? '') };
  const failed: Record<string, unknown> | null = record(m?.AccountDevicesFailure);
  if (failed?.request_id === requestId) return { withdrawn: false, message: String(failed.message ?? 'the agent refused the withdrawal') };
  return undefined;
}

/** Withdraws the device `cid` signed in as; resolves either way, after `warn` has heard any failure. */
export async function withdrawThisWindow(link: AgentLink, cid: bigint, warn: (message: string) => void, timeoutMs: number): Promise<void> {
  const requestId: string = crypto.randomUUID();
  try {
    const answer: WithdrawAnswer = await link.exchange(withdrawRequest(requestId, cid), (m: unknown) => withdrawAnswerOf(m, requestId), timeoutMs);
    if (!answer.withdrawn) warn(`[consent] this window's device was not withdrawn: ${answer.message}`);
  } catch (error: unknown) {
    warn(`[consent] this window's device was not withdrawn: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/** What this window is connected as: its consent sign-in, or before that only a pairing's own sign-in. */
export interface WindowConnections {
  readonly signedIn: bigint | null;
  /** Whether `signedIn` used a pairing's key. */
  readonly pairedDevice: boolean;
  /** The connection a pairing opened, until the consent sign-in replaces it (consent-sign-in.ts). */
  readonly pairingSession: bigint | null;
}

/**
 * The connection to sign out, and whether its device is withdrawn first. A window closed after a
 * pairing but before its consent sign-in holds only the pairing's connection, whose device it withdraws.
 */
export function connectionToEnd(c: WindowConnections): { readonly cid: bigint; readonly pairedDevice: boolean } | null {
  if (c.signedIn !== null) return { cid: c.signedIn, pairedDevice: c.pairedDevice };
  return c.pairingSession === null ? null : { cid: c.pairingSession, pairedDevice: true };
}

/**
 * Signs this window's connection out: a window signed in with a pairing's key (`pairedDevice`)
 * withdraws its device first, while the connection that names it is still open.
 */
export async function signOutWindow(
  link: AgentLink, cid: bigint, pairedDevice: boolean, disconnect: () => Promise<void>, warn: (message: string) => void, timeoutMs: number,
): Promise<void> {
  if (pairedDevice) await withdrawThisWindow(link, cid, warn, timeoutMs);
  await disconnect();
}
