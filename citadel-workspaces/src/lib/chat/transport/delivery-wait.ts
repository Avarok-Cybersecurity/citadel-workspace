/**
 * How long a direct message may sit at "sent" before the sender is told it has not arrived.
 *
 * "sent" means only that the sender's agent accepted the message. The single tick used to say
 * "Sent to server" for as long as it lasted, which read as final while the message was going
 * nowhere: the agent now sends again whatever the peer never receipted, and until the receipt
 * comes the bubble says so instead of looking finished. Pure: the clock arrives as a value.
 */
import type { MessageStatus } from 'citadel-internal-service-wasm-client';

/** A receipt is a round trip between two agents; past this the wait is worth showing. */
export const NOT_DELIVERED_AFTER_MS: number = 60_000;

export const SENT_LABEL: string = 'Sent, waiting for delivery';
export const NOT_DELIVERED_LABEL: string = 'Not delivered yet, retrying';

/**
 * A message the server holds in the peer's device mailbox, which no live link reached when it was
 * sent (the agent's `held_by_server`): delivered from there when that device signs in.
 */
export function heldByServerLabel(peerName: string): string {
  return `Held by the server until ${peerName}'s device connects`;
}

/** An overdue message whose peer the agent is dialling: what it waits for, in plain words. */
export function waitingForDeviceLabel(peerName: string): string {
  return `Waiting for ${peerName}'s device to connect`;
}

export function awaitsDelivery(status: MessageStatus, sentAt: number, now: number): boolean {
  return status === 'sent' && now - sentAt >= NOT_DELIVERED_AFTER_MS;
}

/** When a message still `sent` at `sentAt` becomes overdue, or null if it never will. */
export function overdueAt(status: MessageStatus, sentAt: number): number | null {
  return status === 'sent' ? sentAt + NOT_DELIVERED_AFTER_MS : null;
}

export function sentLabel(sentAt: number, now: number): string {
  return awaitsDelivery('sent', sentAt, now) ? NOT_DELIVERED_LABEL : SENT_LABEL;
}
