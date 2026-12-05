//! What turning push on and managing devices send, as the pages send them: a device's
//! certificate (certified by the primary for itself, read on a joined device), a revoke, and
//! the workspace server's push requests.

use crate::push_agents_test_utils::{expect, End};
use crate::push_pairing_test_utils::{b64, device_ask, Answer};
use citadel_internal_service_test_common as agents;
use citadel_internal_service_types::{
    AccountDeviceRevoked, DeviceCertificateInfo, InternalServiceRequest as Req,
    InternalServiceResponse as Res, SecurityLevel,
};
use citadel_workspace_types::{
    WorkspaceProtocolPayload, WorkspaceProtocolRequest, WorkspaceProtocolResponse,
};
use std::error::Error;
use uuid::Uuid;

fn certificate_of(r: Res) -> Option<DeviceCertificateInfo> {
    match r {
        Res::DeviceCertificate(info) => Some(info),
        _ => None,
    }
}

/// The primary certifying its own device's `wake` key (`CertifyWakeKey`), as turning push on does.
pub async fn certify(end: &mut End, wake: &[u8]) -> Answer<DeviceCertificateInfo> {
    let id = Uuid::new_v4();
    let request = Req::CertifyWakeKey {
        request_id: id,
        cid: end.cid,
        wake_key_b64: b64(wake),
    };
    device_ask(end, id, request, certificate_of).await
}

/// A joined device's certificate (`GetDeviceCertificate`), as turning push on there reads it.
pub async fn certificate(end: &mut End) -> Answer<DeviceCertificateInfo> {
    let id = Uuid::new_v4();
    device_ask(
        end,
        id,
        Req::GetDeviceCertificate {
            request_id: id,
            cid: end.cid,
        },
        certificate_of,
    )
    .await
}

pub async fn revoke(end: &mut End, device_id_hex: &str) -> Answer<AccountDeviceRevoked> {
    let id = Uuid::new_v4();
    let request = Req::RevokeAccountDevice {
        request_id: id,
        cid: end.cid,
        device_id_hex: device_id_hex.to_string(),
    };
    device_ask(end, id, request, |r| match r {
        Res::AccountDeviceRevoked(r) => Some(r),
        _ => None,
    })
    .await
}

/// `RegisterPushTarget` as the page sends it: the certificate's device id and the certificate.
pub fn registration(cert: &DeviceCertificateInfo, wake: &[u8]) -> WorkspaceProtocolRequest {
    WorkspaceProtocolRequest::RegisterPushTarget {
        device_id: cert.device_id_hex.clone(),
        endpoint: format!("https://push.example/{}", cert.device_id_hex),
        p256dh: "BAEC".into(),
        auth: "CQk".into(),
        wake_key: b64(wake),
        device_certificate: cert.certificate_b64.clone(),
    }
}

/// A push request from `end`'s session to the server, and the server's push answer (any other
/// frame the server sends meanwhile is not one).
pub async fn push(
    end: &mut End,
    request: WorkspaceProtocolRequest,
) -> Result<WorkspaceProtocolResponse, Box<dyn Error>> {
    let message = serde_json::to_vec(&WorkspaceProtocolPayload::Request(request))?;
    let send = Req::Message {
        request_id: Uuid::new_v4(),
        cid: end.cid,
        message,
        peer_cid: None,
        security_level: SecurityLevel::Standard,
    };
    agents::send(&mut end.sink, send).await?;
    let cid = end.cid;
    expect(&mut end.stream, |r| match r {
        Res::MessageNotification(n) if n.cid == cid && n.peer_cid == 0 => {
            match serde_json::from_slice::<WorkspaceProtocolPayload>(&n.message).ok()? {
                WorkspaceProtocolPayload::Response(response) => match *response {
                    answer @ (WorkspaceProtocolResponse::PushTargetRegistered { .. }
                    | WorkspaceProtocolResponse::PushUnavailable { .. }
                    | WorkspaceProtocolResponse::Error(_)) => Some(answer),
                    _ => None,
                },
                _ => None,
            }
        }
        _ => None,
    })
    .await
}
