//! The pairing requests as a page sends them, with an in-memory stand-in for the tenant's drop
//! box: the page `PUT`s each blob under the offer's digest and the other page `GET`s it, once.

use crate::identity::p2p::End;
use crate::identity::{expect, Sink, Stream};
use citadel_internal_service_test_common as common;
use citadel_internal_service_types::{
    DeviceApproveGrant, DeviceApproveShortCode, DeviceJoinOffer, InternalServiceRequest,
    InternalServiceResponse,
};
use parking_lot::Mutex;
use std::collections::HashMap;
use std::error::Error;
use uuid::Uuid;

pub mod certificates;
mod paired;
pub mod windows;
#[allow(unused_imports)]
pub use certificates::standing;
pub use paired::{grant, join, paired, revoke};

pub const ORIGIN: &str = "https://acme.example";

/// `PUT /pair/v1/<digest>/<slot>` (write-once) and `GET` (first read wins). Slots: `offer`,
/// `hello`, `grant`, and `done` (a new primary's handover proof).
#[derive(Default)]
pub struct DropBox(
    Mutex<HashMap<(String, &'static str), String>>,
    Mutex<Option<String>>,
);

impl DropBox {
    pub fn put(&self, digest: &str, slot: &'static str, blob: String) {
        let previous = self.0.lock().insert((digest.to_string(), slot), blob);
        assert!(previous.is_none(), "a drop box slot is written once");
        if slot == "offer" {
            *self.1.lock() = Some(digest.to_string());
        }
    }

    /// The digest of the last offer put here: what the page read from the QR code.
    pub fn digest(&self) -> String {
        self.1.lock().clone().expect("an offer was put")
    }

    pub fn get(&self, digest: &str, slot: &'static str) -> String {
        self.0
            .lock()
            .remove(&(digest.to_string(), slot))
            .expect("the slot was written")
    }
}

/// Sends `request` and waits for the answer to its request id: the success `pick` accepts, or
/// the `DevicePairingFailure`'s message.
pub async fn ask<T>(
    sink: &mut Sink,
    stream: &mut Stream,
    request: InternalServiceRequest,
    mut pick: impl FnMut(InternalServiceResponse) -> Option<T>,
) -> Result<Result<T, String>, Box<dyn Error>> {
    let request_id = request_id_of(&request);
    common::send(sink, request).await?;
    expect(stream, |r| match r {
        InternalServiceResponse::DevicePairingFailure(f) if f.request_id == Some(request_id) => {
            Some(Err(f.message))
        }
        InternalServiceResponse::AccountDevicesFailure(f) if f.request_id == Some(request_id) => {
            Some(Err(f.message))
        }
        other => pick(other).map(Ok),
    })
    .await
}

fn request_id_of(request: &InternalServiceRequest) -> Uuid {
    match request {
        InternalServiceRequest::DeviceJoinBegin { request_id, .. }
        | InternalServiceRequest::DeviceJoinHello { request_id, .. }
        | InternalServiceRequest::DeviceJoinConfirm { request_id, .. }
        | InternalServiceRequest::DeviceJoinGrant { request_id, .. }
        | InternalServiceRequest::DeviceApproveBegin { request_id, .. }
        | InternalServiceRequest::DeviceApproveConfirm { request_id, .. }
        | InternalServiceRequest::DeviceHandoverComplete { request_id, .. }
        | InternalServiceRequest::GetDeviceStanding { request_id, .. }
        | InternalServiceRequest::ListAccountDevices { request_id, .. }
        | InternalServiceRequest::RevokeAccountDevice { request_id, .. }
        | InternalServiceRequest::WithdrawOwnDevice { request_id, .. }
        | InternalServiceRequest::GetDeviceCertificate { request_id, .. }
        | InternalServiceRequest::CertifyWakeKey { request_id, .. } => *request_id,
        other => panic!("not a device request: {other:?}"),
    }
}

pub fn join_begin() -> InternalServiceRequest {
    InternalServiceRequest::DeviceJoinBegin {
        request_id: Uuid::new_v4(),
        label: "phone".into(),
        tenant_origin: ORIGIN.into(),
        wake_key_b64: Some(certificates::wake_key_b64(certificates::JOINER_WAKE)),
        sign_in_window: None,
    }
}

pub fn join_hello(pairing_id: Uuid, hello_b64: String) -> InternalServiceRequest {
    InternalServiceRequest::DeviceJoinHello {
        request_id: Uuid::new_v4(),
        pairing_id,
        hello_b64,
    }
}

pub fn join_confirm(pairing_id: Uuid, codes_match: bool) -> InternalServiceRequest {
    InternalServiceRequest::DeviceJoinConfirm {
        request_id: Uuid::new_v4(),
        pairing_id,
        codes_match,
    }
}

pub fn join_grant(pairing_id: Uuid, grant_b64: String) -> InternalServiceRequest {
    InternalServiceRequest::DeviceJoinGrant {
        request_id: Uuid::new_v4(),
        pairing_id,
        grant_b64,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
    }
}

/// The primary's answer to `offer`; `handover` makes the new device the primary.
pub fn approve_begin(
    cid: u64,
    offer: &DeviceJoinOffer,
    offer_b64: String,
    handover: bool,
) -> InternalServiceRequest {
    InternalServiceRequest::DeviceApproveBegin {
        request_id: Uuid::new_v4(),
        cid,
        qr_text: offer.qr_text.clone(),
        offer_b64,
        handover,
    }
}

pub fn approve_confirm(cid: u64, pairing_id: Uuid, codes_match: bool) -> InternalServiceRequest {
    InternalServiceRequest::DeviceApproveConfirm {
        request_id: Uuid::new_v4(),
        cid,
        pairing_id,
        codes_match,
    }
}

pub fn offered(r: InternalServiceResponse) -> Option<DeviceJoinOffer> {
    match r {
        InternalServiceResponse::DeviceJoinOffer(o) => Some(o),
        _ => None,
    }
}

pub fn joiner_code(r: InternalServiceResponse) -> Option<String> {
    match r {
        InternalServiceResponse::DeviceJoinShortCode(c) => Some(c.short_code),
        _ => None,
    }
}

pub fn confirmed(r: InternalServiceResponse) -> Option<()> {
    matches!(r, InternalServiceResponse::DeviceJoinConfirmed(_)).then_some(())
}

pub fn approver_code(r: InternalServiceResponse) -> Option<DeviceApproveShortCode> {
    match r {
        InternalServiceResponse::DeviceApproveShortCode(c) => Some(c),
        _ => None,
    }
}

pub fn granted(r: InternalServiceResponse) -> Option<DeviceApproveGrant> {
    match r {
        InternalServiceResponse::DeviceApproveGrant(g) => Some(g),
        _ => None,
    }
}

/// A sign-in by `username` at `server`, with `password` or (`None`) whatever this device holds.
pub fn sign_in(server: &str, username: &str, password: Option<&str>) -> InternalServiceRequest {
    InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        request_id: Uuid::new_v4(),
        username: username.to_string(),
        server_address: server.to_string(),
        password: password.map(|p| p.as_bytes().to_vec().into()),
        security_key: false,
        recovery_phrase: None,
        connect_mode: citadel_sdk::prelude::ConnectMode::Standard { force_login: false },
        udp_mode: Default::default(),
        keep_alive_timeout: None,
        session_security_settings: citadel_sdk::prelude::default_session_security_settings(),
        server_password: None,
        admission_token: None,
    }
}

/// The new device's offer, answered by `approver`; both short codes, and the pairing ids.
pub async fn answered(
    approver: &mut End,
    joiner: &mut End,
    drop_box: &DropBox,
    handover: bool,
) -> Result<(Uuid, Uuid, String, String), Box<dyn Error>> {
    let offer = ask(&mut joiner.sink, &mut joiner.stream, join_begin(), offered).await??;
    drop_box.put(&offer.digest_hex, "offer", offer.offer_b64.clone());
    let offer_b64 = drop_box.get(&offer.digest_hex, "offer");
    let begin = approve_begin(approver.cid, &offer, offer_b64, handover);
    let answer = ask(
        &mut approver.sink,
        &mut approver.stream,
        begin,
        approver_code,
    )
    .await??;
    drop_box.put(&offer.digest_hex, "hello", answer.hello_b64.clone());
    let hello = join_hello(offer.pairing_id, drop_box.get(&offer.digest_hex, "hello"));
    let joiner_saw = ask(&mut joiner.sink, &mut joiner.stream, hello, joiner_code).await??;
    Ok((
        offer.pairing_id,
        answer.pairing_id,
        joiner_saw,
        answer.short_code,
    ))
}

/// The handover's last step on the old primary, with `proof_b64` as the page moved it.
pub fn handover_complete(
    cid: u64,
    pairing_id: Uuid,
    proof_b64: Option<String>,
) -> InternalServiceRequest {
    InternalServiceRequest::DeviceHandoverComplete {
        request_id: Uuid::new_v4(),
        cid,
        pairing_id,
        proof_b64,
    }
}
