//! `GetDeviceCertificate` and `CertifyWakeKey` (kernel/p2p_kex/wake.rs): this device's
//! certificate from the identity root, which the page attaches to a push registration, and the
//! root vouching for its own device's wake key.

use crate::kernel::p2p_kex::wake;
use crate::kernel::requests::device_identity_publish::publish_identity;
use crate::kernel::requests::device_pairing::now_s;
use crate::kernel::requests::HandledRequestResult;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_types::{
    AccountDevicesFailure, DeviceCertificateInfo, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::device_cert::DeviceCertificate;
use citadel_sdk::prelude::Ratchet;
use uuid::Uuid;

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
    let response = match answer(this, request).await {
        Ok(certificate) => info(cid, &certificate, request_id),
        Err(message) => Err(message),
    }
    .unwrap_or_else(|message| {
        InternalServiceResponse::AccountDevicesFailure(AccountDevicesFailure {
            cid,
            message,
            request_id: Some(request_id),
        })
    });
    Some(HandledRequestResult { response, uuid })
}

async fn answer<T, R: Ratchet>(
    this: &CitadelWorkspaceService<T, R>,
    request: InternalServiceRequest,
) -> Result<DeviceCertificate, String> {
    let standings = this.device_standings()?;
    match request {
        InternalServiceRequest::GetDeviceCertificate { cid, .. } => {
            wake::own_certificate(standings.get(cid).as_ref()).cloned()
        }
        InternalServiceRequest::CertifyWakeKey {
            cid, wake_key_b64, ..
        } => {
            let wake_key = wake::wake_key(&wake_key_b64)?;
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
        _ => Err("not a device certificate request".into()),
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
