//! One LocalDB row per queued message: its key and its bytes. Pure: no I/O.
//!
//! Each queue used to be ONE blob, rewritten whole on every store and every
//! clear -- O(queue) bytes per operation, and a read-modify-write that needed
//! a gate to stop two operations losing each other's change. A row per message
//! makes every store one write and every clear one delete, and two operations
//! on different messages never touch the same key.
//!
//! Key: `{queue}-{cid}-{peer}-{message_id}`, `peer` a `PeerAddress` (the bare cid for a
//! first device, so rows written before devices keep their keys). The legacy blob's key is
//! `{queue}-{cid}`, so [`row_prefix`] (which ends in `-`) never matches it, and
//! account 7's prefix never matches account 70's rows.
//!
//! Value: envelope (`ROW_MAGIC`, `ROW_V2`), then bincode of [`StoredRow`]. The
//! message is held as the blob format's `StoredMessage`, so both formats share
//! one append-only payload enum. The message's addresses carry cids only (as on the
//! wire), so the row carries both devices beside it; a `ROW_V1` row, written before
//! devices, is read as first devices.

use crate::messenger::stored_map::{exactly, StoredMessage};
use crate::messenger::{PeerAddress, WrappedMessage};
use citadel_user::device_cert::DeviceId;
use intersession_layer_messaging::MessageMetadata;
use intersession_layer_messaging::{QueueKind, Queued};
use serde::{Deserialize, Serialize};

pub const INBOUND_MESSAGE_PREFIX: &str = "inbound_messages";
pub const OUTBOUND_MESSAGE_PREFIX: &str = "outbound_messages";

const ROW_MAGIC: [u8; 4] = *b"ILMR";
const ROW_V1: u8 = 1;
const ROW_V2: u8 = 2;

#[derive(Serialize, Deserialize)]
struct StoredRowV1 {
    queued_at_ms: u64,
    message: StoredMessage,
}

#[derive(Serialize, Deserialize)]
struct StoredRow {
    queued_at_ms: u64,
    message: StoredMessage,
    source_device: DeviceId,
    destination_device: DeviceId,
}

pub fn queue_name(queue: QueueKind) -> &'static str {
    match queue {
        QueueKind::Outbound => OUTBOUND_MESSAGE_PREFIX,
        QueueKind::Inbound => INBOUND_MESSAGE_PREFIX,
    }
}

/// Where the legacy one-blob queue lived.
pub fn legacy_key(queue: QueueKind, cid: u64) -> String {
    format!("{}-{cid}", queue_name(queue))
}

/// Every row of `queue` for account `cid` starts with this, and nothing else does.
pub fn row_prefix(queue: QueueKind, cid: u64) -> String {
    format!("{}-{cid}-", queue_name(queue))
}

pub fn row_key(queue: QueueKind, cid: u64, peer: PeerAddress, message_id: u64) -> String {
    format!("{}{peer}-{message_id}", row_prefix(queue, cid))
}

/// The peer's account in a `row_key`, read without the row: a row that cannot be decoded
/// still says, by its key, whom it was for.
pub fn peer_cid_of(queue: QueueKind, cid: u64, key: &str) -> Option<u64> {
    let peer = key.strip_prefix(&row_prefix(queue, cid))?;
    peer.split(['.', '-']).next()?.parse().ok()
}

pub fn encode(row: &Queued<WrappedMessage>) -> Result<Vec<u8>, String> {
    let stored = StoredRow {
        queued_at_ms: row.queued_at_ms,
        message: StoredMessage::from_wrapped(&row.message)?,
        source_device: row.message.source_id().device,
        destination_device: row.message.destination_id().device,
    };
    let body = bincode2::serialize(&stored).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(ROW_MAGIC.len() + 1 + body.len());
    out.extend_from_slice(&ROW_MAGIC);
    out.push(ROW_V2);
    out.extend_from_slice(&body);
    Ok(out)
}

/// `Err` carries why: the caller quarantines the bytes rather than failing
/// every read of the queue on one bad row.
pub fn decode(bytes: &[u8]) -> Result<Queued<WrappedMessage>, String> {
    match bytes.strip_prefix(&ROW_MAGIC[..]) {
        Some([ROW_V2, body @ ..]) => {
            let row: StoredRow = exactly(body).map_err(|why| format!("row v{ROW_V2}: {why}"))?;
            Ok(Queued {
                message: row
                    .message
                    .into_wrapped()
                    .on_devices(row.source_device, row.destination_device),
                queued_at_ms: row.queued_at_ms,
            })
        }
        Some([ROW_V1, body @ ..]) => {
            let row: StoredRowV1 = exactly(body).map_err(|why| format!("row v{ROW_V1}: {why}"))?;
            Ok(Queued {
                message: row.message.into_wrapped(),
                queued_at_ms: row.queued_at_ms,
            })
        }
        Some(rest) => Err(format!(
            "unknown row version {:?} (written by a newer agent?)",
            rest.first()
        )),
        None => Err("no ILMR envelope".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use citadel_internal_service_types::{InternalServicePayload, InternalServiceRequest};
    use uuid::Uuid;

    fn outbound(id: u64) -> WrappedMessage {
        WrappedMessage {
            source_id: PeerAddress::first_device(7),
            destination_id: PeerAddress::first_device(9),
            message_id: id,
            contents: InternalServicePayload::Request(InternalServiceRequest::Message {
                request_id: Uuid::from_u128(id as u128),
                message: vec![id as u8],
                cid: 7,
                peer_cid: Some(9),
                security_level: Default::default(),
            }),
        }
    }

    #[test]
    fn a_row_round_trips_with_its_queue_time() {
        let row = Queued {
            message: outbound(41),
            queued_at_ms: 1_700_000_000_123,
        };
        let back = decode(&encode(&row).unwrap()).unwrap();
        assert_eq!(back.queued_at_ms, 1_700_000_000_123);
        assert_eq!(
            bincode2::serialize(&back.message).unwrap(),
            bincode2::serialize(&row.message).unwrap()
        );
    }

    /// A conversation is one device's: the row keeps both devices the wire encoding drops,
    /// and a row written before devices reads as first devices. Control: write `ROW_V2`
    /// without the device fields → the second device reads back as the first.
    #[test]
    fn a_row_keeps_its_devices_and_an_older_row_reads_as_first_devices() {
        let row = Queued {
            message: outbound(41).on_devices([3; 16], [5; 16]),
            queued_at_ms: 9,
        };
        let back = decode(&encode(&row).unwrap()).unwrap().message;
        assert_eq!(back.source_id(), PeerAddress::new(7, [3; 16]));
        assert_eq!(back.destination_id(), PeerAddress::new(9, [5; 16]));

        let older = StoredRowV1 {
            queued_at_ms: 9,
            message: StoredMessage::from_wrapped(&row.message).unwrap(),
        };
        let mut bytes = ROW_MAGIC.to_vec();
        bytes.push(ROW_V1);
        bytes.extend(bincode2::serialize(&older).unwrap());
        let back = decode(&bytes).unwrap().message;
        assert_eq!(back.source_id(), PeerAddress::first_device(7));
        assert_eq!(back.destination_id(), PeerAddress::first_device(9));
    }

    #[test]
    fn keys_never_match_the_legacy_blob_or_another_account() {
        let prefix = row_prefix(QueueKind::Outbound, 7);
        assert_eq!(
            row_key(QueueKind::Outbound, 7, PeerAddress::first_device(9), 41),
            "outbound_messages-7-9-41",
            "a first device's rows keep the keys written before devices"
        );
        let nine = PeerAddress::first_device(9);
        assert!(!legacy_key(QueueKind::Outbound, 7).starts_with(&prefix));
        assert!(!row_key(QueueKind::Outbound, 70, nine, 41).starts_with(&prefix));
        assert!(!row_key(QueueKind::Inbound, 7, nine, 41).starts_with(&prefix));
    }

    #[test]
    fn a_foreign_newer_or_torn_row_is_refused() {
        let good = encode(&Queued {
            message: outbound(1),
            queued_at_ms: 5,
        })
        .unwrap();
        assert!(decode(b"not a row").is_err());
        let mut newer = good.clone();
        newer[4] = ROW_V2 + 1;
        assert!(decode(&newer).is_err());
        assert!(decode(&good[..good.len() - 1]).is_err());
    }
}
