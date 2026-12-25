//! `GetDeviceStanding`, `ListAccountDevices`, `RevokeAccountDevice` and `WithdrawOwnDevice`
//! (kernel/p2p_kex/standing.rs): what this device is to the account, the devices its root
//! approved, the root revoking one, and a sign-in window leaving (account_devices_server.rs).

use crate::kernel::p2p_kex::grouped_fingerprint_of;
use crate::kernel::p2p_kex::standing::{CertifiedStanding, RevokeRefused, Standing};
use crate::kernel::requests::account_devices_server as server;
use crate::kernel::requests::device_identity_publish::publish_revocations;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    AccountDevice, AccountDeviceRevoked, AccountDevicesFailure, AccountDevicesInfo, DeviceRole,
    DeviceStandingInfo, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::device_cert::{DeviceId, RevocationList};
use citadel_sdk::prelude::{AccountSigningKey, Ratchet};
use uuid::Uuid;

#[cfg(test)]
#[path = "account_devices_tests.rs"]
mod tests;

pub(crate) async fn handle<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (cid, request_id) = match &request {
        InternalServiceRequest::GetDeviceStanding { cid, request_id }
        | InternalServiceRequest::ListAccountDevices { cid, request_id }
        | InternalServiceRequest::RevokeAccountDevice {
            cid, request_id, ..
        }
        | InternalServiceRequest::WithdrawOwnDevice { cid, request_id } => (*cid, *request_id),
        _ => return None,
    };
    let response = match answer(this, request).await {
        Ok(response) => response,
        Err(message) => InternalServiceResponse::AccountDevicesFailure(AccountDevicesFailure {
            cid,
            message,
            request_id: Some(request_id),
            reason: None,
        }),
    };
    Some(HandledRequestResult { response, uuid })
}

async fn answer<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> Result<InternalServiceResponse, String> {
    let standings = this.device_standings()?;
    let key = this.account_key(request_cid(&request))?;
    match request {
        InternalServiceRequest::GetDeviceStanding { request_id, cid } => {
            let standing = standings.get(cid);
            Ok(InternalServiceResponse::DeviceStanding(standing_info(
                cid,
                standing.as_ref(),
                &key,
                request_id,
            )))
        }
        InternalServiceRequest::ListAccountDevices { request_id, cid } => {
            let standing = standings.get(cid);
            let mut info = devices_info(cid, standing.as_ref(), request_id);
            if let Some(Standing::Identity(_)) = standing {
                server::hide_withdrawn(this, cid, &mut info).await;
            }
            Ok(InternalServiceResponse::AccountDevices(info))
        }
        InternalServiceRequest::WithdrawOwnDevice { request_id, cid } => {
            server::withdraw_own(this, cid, standings.get(cid).as_ref(), request_id).await
        }
        InternalServiceRequest::RevokeAccountDevice {
            request_id,
            cid,
            device_id_hex,
        } => {
            let device_id = parse_device_id(&device_id_hex)?;
            let (list, identity_key) = standings
                .change(cid, |standing| revoke(standing, &key, device_id))
                .await?;
            citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: revoked device {device_id_hex} at epoch {}", list.epoch);
            let not_published = publish_revocations(this, cid, identity_key, &list)
                .await
                .err();
            if let Some(host) = this.ilm_hosts.get(cid) {
                host.own_device_revoked();
            }
            Ok(InternalServiceResponse::AccountDeviceRevoked(
                AccountDeviceRevoked {
                    cid,
                    device_id_hex,
                    revocation_epoch: list.epoch,
                    published: not_published.is_none(),
                    not_published,
                    request_id: Some(request_id),
                },
            ))
        }
        _ => Err("not a device request".into()),
    }
}

fn request_cid(request: &InternalServiceRequest) -> u64 {
    request
        .session_cid()
        .unwrap_or_else(|| unreachable!("every device request names its session"))
}

pub(crate) fn parse_device_id(hex_id: &str) -> Result<DeviceId, String> {
    let bytes = hex::decode(hex_id).map_err(|_| format!("{hex_id:?} is not a device id"))?;
    bytes
        .try_into()
        .map_err(|_| format!("{hex_id:?} is not a device id (16 bytes)"))
}

/// The root's next standing after revoking `device_id`, the list it signed, and the root's
/// public key, which the list is published under. An account
/// with no standing here approved no device, so there is nothing it could revoke.
pub(crate) fn revoke(
    standing: Option<&Standing>,
    key: &AccountSigningKey,
    device_id: DeviceId,
) -> Result<(Standing, (RevocationList, Vec<u8>)), String> {
    let mut identity = match standing {
        None => return Err(RevokeRefused::NotApproved.to_string()),
        Some(Standing::Identity(identity)) => identity.clone(),
        Some(Standing::Certified(_) | Standing::SignInWindow(_)) => {
            return Err("only the primary device, which holds the identity, can revoke".into())
        }
    };
    let list = identity
        .revoke(key, device_id)
        .map_err(|refused| refused.to_string())?;
    identity.revocations = Some(list.clone());
    let identity_key = key.public_key();
    Ok((Standing::Identity(identity), (list, identity_key)))
}

fn certified_role(device: &CertifiedStanding) -> DeviceRole {
    if device.revoked() {
        DeviceRole::Revoked
    } else {
        DeviceRole::Certified
    }
}

pub(crate) fn standing_info(
    cid: u64,
    standing: Option<&Standing>,
    key: &AccountSigningKey,
    request_id: Uuid,
) -> DeviceStandingInfo {
    let (role, device_id_hex, identity_key, is_last_device, revocation_epoch) = match standing {
        None => (DeviceRole::Primary, None, key.public_key(), true, 0),
        Some(Standing::Identity(identity)) => (
            DeviceRole::Primary,
            Some(hex::encode(identity.device_id)),
            key.public_key(),
            identity.live_devices().next().is_none(),
            identity.epoch(),
        ),
        Some(Standing::Certified(device)) => (
            certified_role(device),
            Some(hex::encode(device.certificate.device_id)),
            device.identity_key.clone(),
            false,
            device.revocations.as_ref().map_or(0, |list| list.epoch),
        ),
        // A window has no identity: it names none, and no fingerprint.
        Some(Standing::SignInWindow(window)) => (
            DeviceRole::SignInWindow,
            Some(hex::encode(window.device_id)),
            Vec::new(),
            false,
            0,
        ),
    };
    DeviceStandingInfo {
        cid,
        role,
        device_id_hex,
        identity_fingerprint: grouped_fingerprint_of(&identity_key).unwrap_or_default(),
        is_last_device,
        revocation_epoch,
        request_id: Some(request_id),
    }
}

pub(crate) fn devices_info(
    cid: u64,
    standing: Option<&Standing>,
    request_id: Uuid,
) -> AccountDevicesInfo {
    let device = |certificate: &citadel_sdk::prelude::device_cert::DeviceCertificate,
                  label: &str,
                  revoked: bool| AccountDevice {
        device_id_hex: hex::encode(certificate.device_id),
        label: label.to_string(),
        fingerprint: grouped_fingerprint_of(&certificate.device_key).unwrap_or_default(),
        certified_at_s: certificate.issued_at_s,
        revoked,
    };
    let (role, devices) = match standing {
        None => (DeviceRole::Primary, Vec::new()),
        Some(Standing::Identity(identity)) => (
            DeviceRole::Primary,
            identity
                .devices
                .iter()
                .map(|approved| {
                    let revoked = identity.is_revoked(&approved.certificate.device_id);
                    device(&approved.certificate, &approved.label, revoked)
                })
                .collect(),
        ),
        Some(Standing::Certified(own)) => (
            certified_role(own),
            vec![device(&own.certificate, &own.label, own.revoked())],
        ),
        Some(Standing::SignInWindow(_)) => (DeviceRole::SignInWindow, Vec::new()),
    };
    AccountDevicesInfo {
        cid,
        role,
        devices,
        request_id: Some(request_id),
    }
}
