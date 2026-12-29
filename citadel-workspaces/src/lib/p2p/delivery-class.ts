/**
 * How each kind of P2P frame travels: `reliable` (the ILM queue, kept and retried until the
 * peer's device acknowledges it) or `plain` (the live link, once, never queued).
 *
 * Until agent 0.15.23 there was one road, the reliable one, and every new kind took it by
 * default. Typing, presence, receipts, the readiness probe and call keep-alives were queued for
 * an absent device and retried for ever; they filled the 1024 frames a contact device's queue
 * holds, and the person's own messages were refused ("too many undelivered messages waiting").
 * Nobody had decided that a typing indicator should outlive the keystroke: nothing asked.
 *
 * So the decision is asked here, the way compression-hints.ts asks how a kind is compressed. The
 * tables are total over their kinds: a new layer, command or call signal does not compile until
 * someone says whether it is worth anything late. The roads refuse a frame of the other class
 * (`mustTravel`), so a classified kind cannot be sent the wrong way either.
 *
 * The agent holds the same decision (kernel/ilm/automatic.rs `worthless_late`). Both are pinned
 * to one manifest, tests/fixtures/p2p_commands/delivery-classes.json in the agent's crate, which
 * `deliveryManifest` writes and both sides' tests read.
 */
import { P2PCommandType, isMessagingLayerPayload, isCallSignalPayload, isMessageAckPayload, type P2PCommand } from '@/types/p2p-commands';
import { MessagingLayerType } from '@/types/messaging-layer';
import type { CallSignalPayload } from '@/types/call-signals';

export type DeliveryClass = 'reliable' | 'plain';

export const CLASS_BY_LAYER = {
  [MessagingLayerType.Message]: 'reliable',
  // Momentary state: the next one replaces it, and late it says something untrue.
  [MessagingLayerType.Typing]: 'plain',
  [MessagingLayerType.Away]: 'plain',
  [MessagingLayerType.Online]: 'plain',
  [MessagingLayerType.Offline]: 'plain',
  [MessagingLayerType.CustomState]: 'plain',
  // "Are you there?" and its answer: asked again when it matters.
  [MessagingLayerType.CheckState]: 'plain',
  [MessagingLayerType.CheckStateResponse]: 'plain',
  [MessagingLayerType.FileTransferRequest]: 'reliable',
  [MessagingLayerType.FileTransferResponse]: 'reliable',
  [MessagingLayerType.FileTransferProgress]: 'reliable',
  [MessagingLayerType.FileTransferComplete]: 'reliable',
  [MessagingLayerType.FileTransferCancel]: 'reliable',
  [MessagingLayerType.FileTransferChunk]: 'reliable',
  [MessagingLayerType.RevfsOperation]: 'reliable',
  [MessagingLayerType.MessageEdit]: 'reliable',
  [MessagingLayerType.MessageDelete]: 'reliable',
  [MessagingLayerType.MessageReaction]: 'reliable',
  [MessagingLayerType.ScreenshotNotice]: 'reliable',
} as const satisfies Record<MessagingLayerType, DeliveryClass>;

export const CLASS_BY_CALL_SIGNAL = {
  // Call control: losing "call ended" leaves both sides in a call that is over.
  CallInvite: 'reliable',
  CallAccept: 'reliable',
  CallDecline: 'reliable',
  CallEnd: 'reliable',
  CallMediaState: 'reliable',
  // Replaced by the next one, or expired in seconds.
  CallAnnotate: 'plain',
  CallKeyframeRequest: 'plain',
  CallHeartbeat: 'plain',
} as const satisfies Record<CallSignalPayload['kind'], DeliveryClass>;

/** A receipt, by what it says. Ticks come from ILM's own acknowledgement, so none is retried. */
export const CLASS_BY_ACK = {
  delivered: 'plain',
  read: 'plain',
  failed: 'plain',
} as const satisfies Record<'delivered' | 'read' | 'failed', DeliveryClass>;

type OtherCommand = Exclude<P2PCommandType, P2PCommandType.MessagingLayerCommand | P2PCommandType.CallSignal | P2PCommandType.MessageAck>;

export const CLASS_BY_COMMAND = {
  [P2PCommandType.FileTransferRequest]: 'reliable',
  [P2PCommandType.FileTransferChunk]: 'reliable',
  [P2PCommandType.FileTransferComplete]: 'reliable',
  // Document sync heals itself on the next hello; a queued update is stale by then.
  [P2PCommandType.YjsP2PSync]: 'plain',
  [P2PCommandType.CdocChatSync]: 'plain',
  [P2PCommandType.GroupInviteDetails]: 'reliable',
} as const satisfies Record<OtherCommand, DeliveryClass>;

type PlainIn<T> = { [K in keyof T]: T[K] extends 'plain' ? K : never }[keyof T];
/** A receipt is one command whatever it says; it is automatic only while every receipt is plain. */
type PlainAck = PlainIn<typeof CLASS_BY_ACK> extends never ? never : P2PCommandType.MessageAck;

/**
 * A kind of frame nobody wrote: the ones the tables above send `plain`, and nothing else. The road
 * straight onto the link takes one of these (websocket/p2p-message-dispatch.ts), so a message a
 * person wrote cannot be handed to a road with no queue to keep it, and a failure there is never
 * theirs to be told about (send-failure.ts).
 */
export type AutomaticFrame =
  | PlainIn<typeof CLASS_BY_LAYER>
  | PlainIn<typeof CLASS_BY_CALL_SIGNAL>
  | PlainIn<typeof CLASS_BY_COMMAND>
  | PlainAck;

/** The class of a command, or undefined for a shape no table knows. */
export function deliveryClassOf(command: P2PCommand): DeliveryClass | undefined {
  if (command.type === P2PCommandType.MessagingLayerCommand) {
    return isMessagingLayerPayload(command.payload) ? CLASS_BY_LAYER[command.payload.layer.type] : undefined;
  }
  if (command.type === P2PCommandType.CallSignal) {
    return isCallSignalPayload(command.payload) ? CLASS_BY_CALL_SIGNAL[command.payload.kind] : undefined;
  }
  if (command.type === P2PCommandType.MessageAck) {
    return isMessageAckPayload(command.payload) ? CLASS_BY_ACK[command.payload.ack_type] : undefined;
  }
  return CLASS_BY_COMMAND[command.type];
}

/**
 * Refuses a frame on a road its kind does not travel, before anything is sent. A kind no table
 * knows is refused on both: there is no default road.
 */
export function mustTravel(command: P2PCommand, road: DeliveryClass): void {
  const decided: DeliveryClass | undefined = deliveryClassOf(command);
  if (decided === road) return;
  const kind: string = command.type === P2PCommandType.MessagingLayerCommand && isMessagingLayerPayload(command.payload)
    ? command.payload.layer.type
    : command.type;
  throw new Error(decided === undefined
    ? `${kind} has no delivery class (lib/p2p/delivery-class.ts): decide whether it is worth anything late before sending it`
    : `${kind} travels ${decided}, and was handed to the ${road} road (lib/p2p/delivery-class.ts)`);
}

/** The automatic kind of `command`; refuses, as `mustTravel` does, one that must arrive. */
export function automaticFrameOf(command: P2PCommand): AutomaticFrame {
  mustTravel(command, 'plain');
  if (command.type === P2PCommandType.MessagingLayerCommand && isMessagingLayerPayload(command.payload)) return command.payload.layer.type as AutomaticFrame;
  if (command.type === P2PCommandType.CallSignal && isCallSignalPayload(command.payload)) return command.payload.kind as AutomaticFrame;
  return command.type as AutomaticFrame;
}

/** What the agent's tests read: every kind and its class, in a stable order. */
export interface DeliveryManifest {
  layers: Record<string, DeliveryClass>;
  call_signals: Record<string, DeliveryClass>;
  acks: Record<string, DeliveryClass>;
  commands: Record<string, DeliveryClass>;
}

const sorted = (table: Record<string, DeliveryClass>): Record<string, DeliveryClass> =>
  Object.fromEntries(Object.entries(table).sort(([a]: [string, DeliveryClass], [b]: [string, DeliveryClass]): number => a.localeCompare(b)));

export function deliveryManifest(): DeliveryManifest {
  return { layers: sorted(CLASS_BY_LAYER), call_signals: sorted(CLASS_BY_CALL_SIGNAL), acks: sorted(CLASS_BY_ACK), commands: sorted(CLASS_BY_COMMAND) };
}
