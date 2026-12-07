/**
 * What the node's kernel tells the object about its mailbox (server-wasm `mailbox.rs`): an item
 * waits for a member's device that has no live session, or the device acked through a cursor.
 *
 * Until each device has its own mailbox (MultipathMessenger R5) a member's mailbox is the
 * member's, so every push target the member registered is told. Each is then woken at most once
 * per batch by the notifier's policy (tenant-push.mjs `deposited`), and a group deposit is
 * answered `GroupNotPushed` there, deliberately.
 *
 * `deposited` is the object's `pushDeposited`, so a deposit also arms the alarm any backoff rides.
 */
export function mailboxWake({ push, deposited }) {
  return {
    async deposited(notice) {
      const outcomes = [];
      for (const deviceId of push.devicesOf(notice.userId)) outcomes.push(await deposited({ ...notice, deviceId }));
      return outcomes;
    },
    async acked(notice) {
      for (const deviceId of push.devicesOf(notice.userId)) push.acked({ ...notice, deviceId });
      return null;
    },
  };
}
