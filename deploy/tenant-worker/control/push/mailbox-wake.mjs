/**
 * What the node's kernel tells the object about its mailbox (server-wasm `mailbox.rs`): an item
 * waits for a member's device that has no live session, or the device acked through a cursor.
 *
 * Each device has a mailbox of its own (MultipathMessenger R5), named by the certified device id
 * its push registration also carries (`deviceId`, 32 lowercase hex). So a deposit wakes the
 * device whose box it went to, at most once per batch by the notifier's policy (tenant-push.mjs
 * `deposited`), and a group deposit is answered `GroupNotPushed` there, deliberately.
 *
 * A repeat of a deposit already told of wakes nobody ("Repeat"): the sender's outbox deposits
 * again until the device acks, and a repeat answers with the first deposit's cursor
 * (TenantPush `firstTold`). Telling the notifier again would push again, a reminder.
 *
 * `deposited` is the object's `pushDeposited`, so a deposit also arms the alarm any backoff rides.
 */
export function mailboxWake({ push, deposited }) {
  return {
    async deposited(notice) {
      if (!push.firstTold(notice.userId, notice.deviceId, notice.upTo)) return "Repeat";
      return deposited(notice);
    },
    async acked(notice) {
      push.acked(notice);
      return null;
    },
  };
}
