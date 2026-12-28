//! `GetDeviceCertificate` and `CertifyWakeKey` (kernel/p2p_kex/wake.rs): this device's
//! certificate from the identity root, which the page attaches to a push registration, and the
//! root vouching for its own device's wake key.
//!
//! The root vouches for a new wake key only for someone who signed in here, since whoever holds the
//! key hears of the account's messages. A window that came back by itself is given the certificate
//! of the wake key vouched for already, so notifications that are set up go on; for another it is
//! told `SignInNeeded`, and asks again after the next sign-in.

use crate::kernel::p2p_kex::wake;
use crate::kernel::requests::device_identity_publish::publish_identity;
use crate::kernel::requests::device_pairing::now_s;
use crate::kernel::requests::signed_in::signed_in_here;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    AccountDevicesFailure, AccountDevicesRefusal, DeviceCertificateInfo, InternalServiceRequest,
    InternalServiceResponse,
};
use citadel_sdk::prelude::device_cert::DeviceCertificate;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

const SIGN_IN_FIRST: &str = "Notifications on this device are finished at your next sign-in here";

pub(crate) async fn handle<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Option<HandledRequestResult> {
    let (cid, request_id) = match &request {
        InternalServiceRequest::GetDeviceCertificate { cid, request_id }
        | InternalServiceRequest::CertifyWakeKey {
            cid, request_id, ..
        } => (*cid, *request_id),
        _ => return None,
    };
    let response = match answer(this, uuid, request).await {
        Ok(certificate) => info(cid, &certificate, request_id).map_err(Refused::from),
        Err(refused) => Err(refused),
    }
    .unwrap_or_else(|Refused { message, reason }| {
        InternalServiceResponse::AccountDevicesFailure(AccountDevicesFailure {
            cid,
            message,
            request_id: Some(request_id),
            reason,
        })
    });
    Some(HandledRequestResult { response, uuid })
}

struct Refused {
    message: String,
    reason: Option<AccountDevicesRefusal>,
}

impl From<String> for Refused {
    fn from(message: String) -> Self {
        Self {
            message,
            reason: None,
        }
    }
}

async fn answer<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    uuid: Uuid,
    request: InternalServiceRequest,
) -> Result<DeviceCertificate, Refused> {
    let standings = this.device_standings()?;
    match request {
        InternalServiceRequest::GetDeviceCertificate { cid, .. } => {
            Ok(wake::own_certificate(standings.get(cid).as_ref()).cloned()?)
        }
        InternalServiceRequest::CertifyWakeKey {
            cid, wake_key_b64, ..
        } => {
            let wake_key = wake::wake_key(&wake_key_b64)?;
            if !signed_in_here(this, uuid, cid) {
                return wake::certified(standings.get(cid).as_ref(), &wake_key)
                    .cloned()
                    .ok_or_else(|| Refused {
                        message: SIGN_IN_FIRST.to_string(),
                        reason: Some(AccountDevicesRefusal::SignInNeeded),
                    });
            }
            let key = this.account_key(cid)?;
            let now = now_s()?;
            let certificate = standings
                .change(cid, |standing| {
                    let (next, certificate) = wake::certify(standing, &key, &wake_key, now)?;
                    Ok::<_, String>((next, certificate))
                })
                .await?;
            citadel_sdk::logging::info!(target: "citadel", "[Devices] {cid}: the root certified this device's wake key");
            publish_identity(this, cid, &key).await?;
            Ok(certificate)
        }
        _ => Err("not a device certificate request".to_string().into()),
    }
}

fn info(
    cid: u64,
    certificate: &DeviceCertificate,
    request_id: Uuid,
) -> Result<InternalServiceResponse, String> {
    Ok(InternalServiceResponse::DeviceCertificate(
        DeviceCertificateInfo {
            cid,
            device_id_hex: hex::encode(certificate.device_id),
            certificate_b64: wake::encode_certificate(certificate)?,
            request_id: Some(request_id),
        },
    ))
}
