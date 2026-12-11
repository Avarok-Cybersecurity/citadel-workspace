//! Between the messenger's types and the UI wire's (citadel-internal-service-types mailbox.rs).
//! Pure.

use citadel_internal_service_types::{
    InternalServiceResponse, MailboxCommitted, MailboxDelivery, MailboxDevice, MailboxFailure,
    MailboxItem, MailboxOutcome, MailboxPosition, MailboxReceipt, MailboxRefusal, MailboxSent,
    MailboxSkipped, MailboxState, MailboxTaken, MailboxUnverified,
};
use citadel_multipath::inbox::Received;
use citadel_multipath::messenger::{Inbound, Outcome, Report, SendError};
use citadel_multipath::outbox::OutboxRefusal;
use citadel_multipath::state::{CryptoError, Unverified};
use citadel_multipath::{Cid, DeviceId, MessageId, Seq};
use uuid::Uuid;

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub(crate) fn to_wire_device(device: DeviceId) -> MailboxDevice {
    MailboxDevice {
        cid: device.cid.0,
        device_hex: hex(&device.device),
    }
}

pub(crate) fn device_of_wire(device: &MailboxDevice) -> Result<DeviceId, String> {
    let text = &device.device_hex;
    let bad = || format!("{text} is not 32 lowercase hex characters");
    if text.len() != 32 || !text.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        return Err(bad());
    }
    let mut id = [0u8; 16];
    for (i, byte) in id.iter_mut().enumerate() {
        *byte = u8::from_str_radix(&text[2 * i..2 * i + 2], 16).map_err(|_| bad())?;
    }
    Ok(DeviceId {
        cid: Cid(device.cid),
        device: id,
    })
}

/// What a commit names, as the messenger's `keep` reads it: the sender and the seq.
pub(crate) fn kept_through(through: &[MailboxPosition]) -> Result<Vec<Received>, String> {
    through
        .iter()
        .map(|position| {
            Ok(Received {
                from: device_of_wire(&position.from)?,
                id: MessageId([0; 16]),
                seq: Seq(position.seq),
                body: Vec::new(),
            })
        })
        .collect()
}

pub(crate) fn failure(
    cid: u64,
    request_id: Uuid,
    refusal: MailboxRefusal,
    message: String,
) -> InternalServiceResponse {
    InternalServiceResponse::MailboxFailure(MailboxFailure {
        cid,
        refusal,
        message,
        request_id: Some(request_id),
    })
}

fn outcome(outcome: Outcome) -> MailboxOutcome {
    match outcome {
        Outcome::Sent(_) => MailboxOutcome::Sent,
        Outcome::Stored(_) => MailboxOutcome::Stored,
        Outcome::Held => MailboxOutcome::Held,
        Outcome::Retrying { .. } => MailboxOutcome::Retrying,
    }
}

fn skipped(list: Vec<(DeviceId, Unverified)>) -> Vec<MailboxSkipped> {
    list.into_iter()
        .map(|(device, why)| MailboxSkipped {
            device: to_wire_device(device),
            reason: match why {
                Unverified::Unpinned => MailboxUnverified::Unpinned,
                Unverified::Certificate => MailboxUnverified::Certificate,
                Unverified::MailboxKey => MailboxUnverified::MailboxKey,
                Unverified::Revoked => MailboxUnverified::Revoked,
                Unverified::Malformed => MailboxUnverified::Malformed,
            },
        })
        .collect()
}

fn report(cid: u64, request_id: Uuid, report: Report) -> InternalServiceResponse {
    InternalServiceResponse::MailboxSent(MailboxSent {
        cid,
        id_hex: hex(&report.id.0),
        deliveries: report
            .per_device
            .into_iter()
            .map(|(device, o)| MailboxDelivery {
                device: to_wire_device(device),
                outcome: outcome(o),
            })
            .collect(),
        skipped: skipped(report.skipped),
        request_id: Some(request_id),
    })
}

/// A send's answer: its report, or the typed refusal.
pub(crate) fn sent(
    cid: u64,
    request_id: Uuid,
    result: Result<Report, SendError>,
) -> InternalServiceResponse {
    let err = match result {
        Ok(done) => return report(cid, request_id, done),
        Err(err) => err,
    };
    let message = format!("{err:?}");
    let refusal = match err {
        SendError::NoDirectory(to) => MailboxRefusal::NoDirectory { cid: to.0 },
        SendError::NoDevices(to) => MailboxRefusal::NoDevices { cid: to.0 },
        SendError::NoVerifiedDevices { cid, skipped: list } => MailboxRefusal::NoVerifiedDevices {
            cid: cid.0,
            skipped: skipped(list),
        },
        SendError::Crypto(CryptoError::StaleRevocations { kept, served }) => {
            MailboxRefusal::StaleRevocations { kept, served }
        }
        SendError::Crypto(CryptoError::RevocationsUnverified) => {
            MailboxRefusal::RevocationsUnverified
        }
        SendError::NoRecipients => MailboxRefusal::NoRecipients,
        SendError::TooManyRecipients { devices, cap } => MailboxRefusal::TooManyRecipients {
            devices: devices as u64,
            cap: cap as u64,
        },
        SendError::Outbox(OutboxRefusal::Full { cap }) => {
            MailboxRefusal::OutboxFull { cap: cap as u64 }
        }
        SendError::Outbox(OutboxRefusal::BytesFull { cap }) => {
            MailboxRefusal::OutboxBytesFull { cap }
        }
        SendError::Outbox(OutboxRefusal::BelowFrontier) | SendError::State(_) => MailboxRefusal::Io,
        SendError::Crypto(_) => MailboxRefusal::Crypto,
        SendError::NotDurable { .. } => MailboxRefusal::NotDurable,
    };
    failure(cid, request_id, refusal, message)
}

fn receipts(list: Vec<(DeviceId, MessageId)>) -> Vec<MailboxReceipt> {
    list.into_iter()
        .map(|(device, id)| MailboxReceipt {
            device: to_wire_device(device),
            id_hex: hex(&id.0),
        })
        .collect()
}

pub(crate) fn taken(cid: u64, request_id: Uuid, inbound: Inbound) -> InternalServiceResponse {
    InternalServiceResponse::MailboxTaken(MailboxTaken {
        cid,
        items: inbound
            .received
            .into_iter()
            .map(|r| MailboxItem {
                from: to_wire_device(r.from),
                id_hex: hex(&r.id.0),
                seq: r.seq.0,
                body: r.body,
            })
            .collect(),
        delivered: receipts(inbound.delivered),
        expired: receipts(inbound.expired),
        request_id: Some(request_id),
    })
}

pub(crate) fn committed(cid: u64, request_id: Uuid) -> InternalServiceResponse {
    InternalServiceResponse::MailboxCommitted(MailboxCommitted {
        cid,
        request_id: Some(request_id),
    })
}

pub(crate) fn state(
    cid: u64,
    request_id: Uuid,
    device: DeviceId,
    pending: usize,
) -> InternalServiceResponse {
    InternalServiceResponse::MailboxState(MailboxState {
        cid,
        device: to_wire_device(device),
        pending: pending as u64,
        request_id: Some(request_id),
    })
}

#[cfg(test)]
#[path = "wire_tests.rs"]
mod tests;
