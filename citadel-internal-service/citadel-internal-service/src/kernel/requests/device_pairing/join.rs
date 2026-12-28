//! `DeviceJoinBegin`, `DeviceJoinHello`, `DeviceJoinConfirm` and `DeviceJoinGrant`, on the new
//! device. The grant's step enrols this device with the server, keeps what it was handed, and
//! signs in as an ordinary `Connect` with no password, whose answer comes last.

use super::enrol::{enrol, Dial};
use super::{failure, names, now_s};
use crate::kernel::p2p_kex::wake;
use crate::kernel::pairing::codec;
use crate::kernel::pairing::join::{self, Opened};
use crate::kernel::pairing::pending::{Pairing, Step};
use crate::kernel::requests::recover_account::label;
use crate::kernel::requests::{handle_request, HandledRequestResult};
use crate::kernel::session_route::deliver;
use crate::kernel::CitadelWorkspaceService;
use citadel_identity::base64url_decode;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DeviceJoinConfirmed, DeviceJoinOffer, DeviceJoinShortCode, DeviceJoined,
    InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::device_pairing::PairingHello;
use citadel_sdk::prelude::{AccountSigningKey, ConnectMode, Ratchet};
use uuid::Uuid;

pub(super) async fn handle<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (_, pairing_id, request_id) = names(&request)?;
    let refused = |message: String| {
        Some(HandledRequestResult {
            response: failure(0, pairing_id, message, request_id),
            uuid,
        })
    };
    if !matches!(request, InternalServiceRequest::DeviceJoinGrant { .. }) {
        return match step(this, uuid, request) {
            Ok(response) => Some(HandledRequestResult { response, uuid }),
            Err(message) => refused(message),
        };
    }
    let InternalServiceRequest::DeviceJoinGrant {
        pairing_id,
        grant_b64,
        session_security_settings,
        server_password,
        ..
    } = request
    else {
        unreachable!("matched above")
    };
    let (opened, offer_digest) = match open(this, uuid, pairing_id, &grant_b64) {
        Ok(opened) => opened,
        Err(message) => return refused(message),
    };
    let dial = Dial {
        security: session_security_settings,
        server_password,
    };
    let showing = this.account_proofs.showing();
    let (cid, server_host, shows) = match enrol(this, &opened, dial.clone(), uuid).await {
        Ok(enrolled) => enrolled,
        Err(message) => return refused(message),
    };
    // The window whose codes were compared on both devices.
    showing.earned(uuid, cid, shows);
    let handover_proof_b64 = match handover_proof(this, cid, &opened, &offer_digest).await {
        Ok(proof) => proof,
        Err(message) => return refused(message),
    };
    let joined = InternalServiceResponse::DeviceJoined(DeviceJoined {
        cid,
        username: opened.account.username.clone(),
        server_addr: opened.account.server_addr.clone(),
        primary: opened.primary(),
        handover_proof_b64,
        request_id: Some(request_id),
    });
    if deliver(&this.tx_to_localhost_clients, &[uuid], joined).is_empty() {
        citadel_sdk::logging::warn!(target: "citadel", "[Devices] {cid}: enrolled, but its window left before it was told");
    }
    let connect = InternalServiceRequest::Connect {
        resume_lifetime_s: None,
        request_id,
        username: opened.account.username.clone(),
        server_address: server_host,
        password: None,
        security_key: false,
        recovery_phrase: None,
        // A device's sign-in is never asked the human check (the SDK's `AUTH_DEVICE_START`).
        admission_token: None,
        connect_mode: ConnectMode::Standard { force_login: false },
        udp_mode: citadel_internal_service_types::SIGN_IN_UDP_MODE,
        keep_alive_timeout: None,
        session_security_settings: dial.security,
        server_password: dial.server_password,
    };
    handle_request(this, uuid, connect).await
}

/// Every step but the grant's: in memory, no I/O.
fn step<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, String> {
    let now = now_s()?;
    match request {
        InternalServiceRequest::DeviceJoinBegin {
            request_id,
            label: typed,
            tenant_origin,
            wake_key_b64,
            sign_in_window,
        } => {
            if tenant_origin.is_empty() || tenant_origin.contains(['@', ' ']) {
                return Err(format!("{tenant_origin:?} is not a page origin"));
            }
            let (joining, label, offer_b64) = match &sign_in_window {
                Some(app) => {
                    let (joining, offer) = join::begin_sign_in_window(app.clone(), now)?;
                    (
                        joining,
                        codec::window_label(app),
                        codec::encode_b64(&offer)?,
                    )
                }
                None => {
                    let device_label = label(&typed)?;
                    let wake = wake::offered_digest(wake_key_b64.as_deref())?;
                    let (joining, offer) =
                        join::begin(AccountSigningKey::generate(), device_label, wake, now)?;
                    (joining, offer.label.clone(), codec::encode_b64(&offer)?)
                }
            };
            let code = joining.code();
            let pairing = Pairing {
                step: Step::JoinOffered(joining),
                label,
                offer_digest: code.offer_digest,
                sign_in_window,
            };
            let pairing_id = this.pairings.start(uuid, pairing, now)?;
            Ok(InternalServiceResponse::DeviceJoinOffer(DeviceJoinOffer {
                cid: 0,
                pairing_id,
                qr_text: codec::qr_text(&code, &tenant_origin),
                offer_b64,
                digest_hex: hex::encode(code.offer_digest),
                request_id: Some(request_id),
            }))
        }
        InternalServiceRequest::DeviceJoinHello {
            request_id,
            pairing_id,
            hello_b64,
        } => {
            let (mut pairing, started) = this.pairings.take(pairing_id, uuid, now)?;
            let Step::JoinOffered(joining) = pairing.step else {
                return Err("that pairing is not waiting for a hello".into());
            };
            let hello: PairingHello = codec::decode_b64(&hello_b64, "hello")?;
            let heard = joining
                .receive_hello(&hello)
                .map_err(|err| format!("the hello was refused: {err}"))?;
            let short_code = heard.short_code().to_string();
            pairing.step = Step::JoinHeard(heard);
            this.pairings.put(pairing_id, uuid, pairing, started);
            Ok(InternalServiceResponse::DeviceJoinShortCode(
                DeviceJoinShortCode {
                    cid: 0,
                    pairing_id,
                    short_code,
                    request_id: Some(request_id),
                },
            ))
        }
        InternalServiceRequest::DeviceJoinConfirm {
            request_id,
            pairing_id,
            codes_match,
        } => {
            let (mut pairing, started) = this.pairings.take(pairing_id, uuid, now)?;
            let Step::JoinHeard(heard) = pairing.step else {
                return Err("that pairing has no code to confirm".into());
            };
            if !codes_match {
                return Err("the codes did not match: the pairing is over".into());
            }
            pairing.step = Step::JoinConfirmed(heard.confirm());
            this.pairings.put(pairing_id, uuid, pairing, started);
            Ok(InternalServiceResponse::DeviceJoinConfirmed(
                DeviceJoinConfirmed {
                    cid: 0,
                    pairing_id,
                    request_id: Some(request_id),
                },
            ))
        }
        _ => Err("not a device join request".into()),
    }
}

fn open<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    pairing_id: Uuid,
    grant_b64: &str,
) -> Result<(Opened, [u8; 32]), String> {
    let (pairing, _) = this.pairings.take(pairing_id, uuid, now_s()?)?;
    let Step::JoinConfirmed(confirmed) = pairing.step else {
        return Err("confirm that the codes match before opening a grant".into());
    };
    let grant = base64url_decode(grant_b64).map_err(|_| "the grant is not base64url")?;
    Ok((
        join::open(confirmed, &grant, pairing.label, pairing.sign_in_window)?,
        pairing.offer_digest,
    ))
}

/// A new primary's proof, signed with the key its saved account record now holds (the
/// installed root, not the copy in the grant), so the old primary deletes its root only once
/// this one has it.
async fn handover_proof<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    opened: &Opened,
    offer_digest: &[u8; 32],
) -> Result<Option<String>, String> {
    if !opened.primary() {
        return Ok(None);
    }
    let root = crate::kernel::p2p_kex::account_key::account_key(this.remote(), cid)
        .await
        .ok_or("this device's account record holds no key to prove the handover with")?;
    let proof = crate::kernel::pairing::handover::prove(&root, offer_digest, &opened.device_id);
    Ok(Some(citadel_identity::base64url_encode(&proof)))
}
