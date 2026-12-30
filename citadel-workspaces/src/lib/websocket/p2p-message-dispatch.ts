/**
 * P2P message dispatch: building and sending the
 * `InternalServiceRequest::Message` envelope.
 *
 * Owns CID-pair validation and the wire's `Vec<u8>` representation. Split
 * from p2p-operations.ts so that module keeps
 * the connection-lifecycle handshakes (connect/accept/disconnect) while the
 * send path lives here.
 */

import { debugLog } from '../debug-config';
import { ownedBytes } from '../utils/encoding-utils';
import type { P2PConfig } from './p2p-operations';
import { noteAutomaticSend } from '../p2p/send-failure';
import type { AutomaticFrame } from '../p2p/delivery-class';

/**
 * Send raw bytes straight onto the live link to a peer: no queue, no retry.
 *
 * `frame` says what the bytes are, and only a kind nobody wrote can be named
 * (delivery-class.ts `AutomaticFrame`): this road keeps nothing, so a message a
 * person wrote has no way onto it. Validates the CID pair, builds the
 * `InternalServiceRequest::Message` envelope, and dispatches via
 * `config.sendMessage`. The wire `message` field is `Vec<u8>` on the Rust
 * side: a Uint8Array holding exactly the message, since a follower tab's send
 * is structured-cloned to the leader. Callers (the Yjs provider, the plain
 * sender) already hold CBOR bytes.
 */
export async function sendP2PMessageBytes(
  config: P2PConfig, cid: bigint, targetCid: bigint, messageBytes: Uint8Array, frame: AutomaticFrame
): Promise<void> {
  if (cid === undefined || cid === null) {
    throw new Error('CID is required to send P2P message');
  }
  if (targetCid === undefined || targetCid === null) {
    throw new Error('Target CID (peer_cid) is required to send P2P message');
  }

  const messageRequest: { Message: { request_id: `${string}-${string}-${string}-${string}-${string}`; message: Uint8Array; cid: bigint; peer_cid: bigint; security_level: string; }; } = {
    Message: {
      request_id: crypto.randomUUID(),
      message: ownedBytes(messageBytes),
      cid: cid,
      peer_cid: targetCid,
      security_level: 'Standard'
    }
  };

  noteAutomaticSend(messageRequest.Message.request_id, { peer: targetCid, frame });

  debugLog('P2POperations', `[P2P] sendP2PMessageBytes (${frame})`, {
    cid: cid.toString(), targetCid: targetCid.toString(), messageLength: messageBytes.length,
  });

  await config.sendMessage(messageRequest);
}
