/**
 * The bell's entry for a contact whose identity key changed while their chat was not on screen:
 * everything to that person is held until someone decides, and only the open chat raises the
 * changed-key screen. The entry opens that chat; it never accepts anything.
 *
 * One entry per changed key, however often the refused peer tries again: the agent's report is
 * told once here, a further key replaces the entry, and accepting takes it away.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { NotificationPriority, NotificationType, notificationService } from '@/lib/notification-service';
import { removeNotificationsBySource } from '@/lib/notification-service/remove-by-source';
import { rosterPeerName, rosterPeerUsername } from '@/lib/roster-peer-name';
import { IDENTITY_COPY } from './identity-copy';
import { peerKeyChangeOf, type PeerKeyChange } from './wire';

const sourceOf = (cid: bigint, peerCid: bigint): string => `peer-key:${cid}:${peerCid}`;

/** The key each pair was last told of, by source. */
const told: Map<string, string> = new Map<string, string>();

function tell({ cid, peerCid, presented }: PeerKeyChange, onScreen: boolean): void {
  const sourceId: string = sourceOf(cid, peerCid);
  if (told.get(sourceId) === presented) return;
  told.set(sourceId, presented);
  removeNotificationsBySource(sourceId);
  // The open chat raises the screen itself (components/p2p/peer-identity/use-identity-screens.tsx).
  if (onScreen) return;
  const name: string = rosterPeerName(peerCid);
  notificationService.addNotification({
    type: NotificationType.SYSTEM,
    title: IDENTITY_COPY.changedTitle(name),
    content: IDENTITY_COPY.changedNotice,
    senderName: name,
    sourceId,
    recipient_cid: cid.toString(),
    priority: NotificationPriority.HIGH,
    osReach: 'when-away',
    data: { onCardClick: (): void => { eventEmitter.emit('p2p:open-conversation', { peerCid, peerUsername: rosterPeerUsername(peerCid) }); } },
  });
}

/** The person accepted the key: the entry goes, and a later change is news again. */
export function keyChangeSettled(cid: bigint, peerCid: bigint): void {
  told.delete(sourceOf(cid, peerCid));
  removeNotificationsBySource(sourceOf(cid, peerCid));
}

let installed: boolean = false;

/** Listens once per page, however many surfaces ask. `chatOnScreen` says whether the peer's chat is open here. */
export function installKeyChangedNotices(chatOnScreen: (peerCid: bigint) => boolean): void {
  if (installed) return;
  installed = true;
  eventEmitter.on('websocket-message', (message: unknown): void => {
    const change: PeerKeyChange | null = peerKeyChangeOf(message);
    if (change !== null) tell(change, chatOnScreen(change.peerCid));
  });
}
