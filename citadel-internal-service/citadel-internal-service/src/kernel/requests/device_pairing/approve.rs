//! `DeviceApproveBegin`, `DeviceApproveConfirm` and `DeviceHandoverComplete`, on the primary.

use super::now_s;
use crate::kernel::p2p_kex::standing::Standing;
use crate::kernel::pairing::approve::{self, Sealing};
use crate::kernel::pairing::codec::{self, AccountBlob, OfferBlob, WindowOfferBlob};
use crate::kernel::pairing::handover;
use crate::kernel::pairing::pending::{Pairing, Step};
use crate::kernel::requests::device_identity_publish::publish_identity;
use crate::kernel::requests::recover_account::label;
use crate::kernel::revfs_seed;
use crate::kernel::CitadelWorkspaceService;
use citadel_identity::base64url_encode;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    DeviceApproveGrant, DeviceApproveShortCode, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::device_cert::DeviceId;
use citadel_sdk::prelude::{AccountSigningKey, DeviceManagementExt, Ratchet};
use citadel_user::device_roster::{device_key_digest, EnrolmentRequest};
use uuid::Uuid;

/// What the server calls the account's existing bundle when the first grant makes it a device
/// of a roster (the SDK's `issuer`); it is the first device's, whatever the person calls it.
pub(super) const FIRST_DEVICE_LABEL: &str = "First device";

pub(super) async fn answer<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, String> {
    match request {
        InternalServiceRequest::DeviceApproveBegin {
            request_id,
            cid,
            qr_text,
            offer_b64,
            handover,
        } => {
            let (code, _origin) = codec::parse_qr(&qr_text)?;
            let key = this.account_key(cid)?;
            let now = now_s()?;
            let standings = this.device_standings()?;
            let (pairing, device_label, sign_in_window) = if code.sign_in_window {
                if handover {
                    return Err("a sign-in window is never handed the identity".into());
                }
                let offer: WindowOfferBlob = codec::decode_b64(&offer_b64, "offer")?;
                let app = offer.app.clone();
                let pairing = standings
                    .change(cid, |standing| {
                        approve::begin_sign_in_window(standing, &key, &code, offer, now)
                    })
                    .await?;
                (pairing, codec::window_label(&app), Some(app))
            } else {
                let offer: OfferBlob = codec::decode_b64(&offer_b64, "offer")?;
                let device_label = label(&offer.label)?;
                let pairing = standings
                    .change(cid, |standing| {
                        approve::begin(standing, &key, &code, offer, now)
                    })
                    .await?;
                (pairing, device_label, None)
            };
            let short_code = pairing.short_code().to_string();
            let hello_b64 = codec::encode_b64(pairing.hello())?;
            let step = Step::Answered {
                cid,
                pairing,
                handover,
            };
            let pairing = Pairing {
                step,
                label: device_label.clone(),
                offer_digest: code.offer_digest,
                sign_in_window: sign_in_window.clone(),
            };
            let pairing_id = this.pairings.start(uuid, pairing, now)?;
            Ok(InternalServiceResponse::DeviceApproveShortCode(
                DeviceApproveShortCode {
                    cid,
                    pairing_id,
                    short_code,
                    hello_b64,
                    device_label,
                    sign_in_window,
                    request_id: Some(request_id),
                },
            ))
        }
        InternalServiceRequest::DeviceApproveConfirm {
            request_id,
            cid,
            pairing_id,
            codes_match,
        } => {
            let (pairing, started) = this.pairings.take(pairing_id, uuid, now_s()?)?;
            let Step::Answered {
                cid: answered_for,
                pairing: answered,
                handover,
            } = pairing.step
            else {
                return Err("that pairing is not one this device is approving".into());
            };
            if answered_for != cid {
                return Err("that pairing belongs to another account".into());
            }
            if !codes_match {
                return Err(
                    "the codes did not match: nothing was sealed, and the pairing is over".into(),
                );
            }
            let confirmed = answered.confirm();
            let offer = confirmed.offer().clone();
            let window = pairing.sign_in_window.is_some();
            let mut account = account_for(
                this,
                cid,
                &offer.device_id,
                &offer.device_key,
                &pairing.label,
                window,
            )
            .await?;
            let key = this.account_key(cid)?;
            publish_identity(this, cid, &key).await?;
            let now = now_s()?;
            let handing = if handover {
                let standing = this.device_standings()?.get(cid);
                let device_key = AccountSigningKey::generate();
                let label = FIRST_DEVICE_LABEL.to_string();
                let (blob, handing) =
                    handover::prepare(standing.as_ref(), &key, device_key, label, now)?;
                account.handover = Some(blob);
                Some(handing)
            } else {
                None
            };
            let sealing = Sealing {
                key: &key,
                label: pairing.label.clone(),
                account,
                now_s: now,
            };
            let (sealed, device_id) = this
                .device_standings()?
                .change(cid, |standing| {
                    approve::seal(standing, confirmed, sealing)
                        .map(|(next, sealed, id)| (next, (sealed, id)))
                })
                .await?;
            citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: approved {} {} (handover: {handover})", if window { "sign-in window" } else { "device" }, hex::encode(device_id));
            if let Some(host) = this.ilm_hosts.get(cid).filter(|_| !window) {
                host.own_device_approved();
            }
            if let Some(handing) = handing {
                let step = Step::HandingOver {
                    cid,
                    handing,
                    device_id,
                };
                let waiting = Pairing { step, ..pairing };
                this.pairings.put(pairing_id, uuid, waiting, started);
            }
            Ok(InternalServiceResponse::DeviceApproveGrant(
                DeviceApproveGrant {
                    cid,
                    pairing_id,
                    grant_b64: base64url_encode(&sealed),
                    device_id_hex: hex::encode(device_id),
                    request_id: Some(request_id),
                },
            ))
        }
        InternalServiceRequest::DeviceHandoverComplete {
            request_id,
            cid,
            pairing_id,
            proof_b64,
        } => {
            let proof = proof_b64.as_deref();
            super::handover::complete(this, uuid, (cid, pairing_id), proof, request_id).await
        }
        _ => Err("not a device approval request".into()),
    }
}

/// What the new device needs of the account: where it is, the server's one-time enrolment for
/// exactly this device and key, and the RE-VFS roots. A sign-in window (`window`) is given no
/// RE-VFS roots: it signs in once to consent, and reads no files.
async fn account_for<T: IOInterface + Sync, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    cid: u64,
    device_id: &DeviceId,
    device_key: &[u8],
    device_label: &str,
    window: bool,
) -> Result<AccountBlob, String> {
    let Some(Standing::Identity(identity)) = this.device_standings()?.get(cid) else {
        return Err(approve::ONLY_THE_PRIMARY.into());
    };
    let (handle, username, dialled) = {
        let map = this.server_connection_map.read();
        let session = map.get(&cid).ok_or("this session is gone")?;
        (
            session.sign_in.handle.clone(),
            session.username.clone(),
            session.server_address.clone(),
        )
    };
    // The host the account is recorded under, as typed: the new device checks every later
    // sign-in against it. An account from before hosts were recorded has only the address its
    // session dialled.
    let server_addr = crate::kernel::server_host::load(this.remote(), cid)
        .await?
        .unwrap_or(dialled);
    // Before the server admits the device: without the roots it could open none of the files.
    let revfs_roots = match window {
        true => Vec::new(),
        false => {
            let (vault, remote) = (this.revfs_vault.get(), this.remote());
            revfs_seed::needs_root(vault, remote, cid).await?;
            revfs_seed::export_roots(vault, remote, cid).await?.to_vec()
        }
    };
    let request = EnrolmentRequest {
        device_id: *device_id,
        device_key_digest: device_key_digest(device_key),
        label: device_label.to_string(),
    };
    let enrolment = handle
        .issue_device_enrolment(request, (identity.device_id, FIRST_DEVICE_LABEL.into()))
        .await
        .map_err(|err| format!("the server issued no enrolment: {}", err.into_string()))?;
    Ok(AccountBlob {
        username,
        server_addr,
        enrolment,
        revfs_roots,
        handover: None,
    })
}
