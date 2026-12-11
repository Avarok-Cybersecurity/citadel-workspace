//! A device's standing and its certificate as the page reads them, and the push wake keys the
//! page hands the agent (the bytes of an ML-KEM-768 public key; the agent checks only length).

use super::ask;
use crate::identity::p2p::End;
use citadel_identity::{base64url_decode, base64url_encode};
use citadel_internal_service_types::{
    DeviceCertificateInfo, DeviceRole, InternalServiceRequest, InternalServiceResponse,
};
use citadel_sdk::prelude::device_cert::DeviceCertificate;
use std::error::Error;
use uuid::Uuid;

/// The wake key the joining device's page hands its agent in `DeviceJoinBegin`.
pub const JOINER_WAKE: u8 = 0x31;
/// The primary's own wake key, for `CertifyWakeKey`.
pub const PRIMARY_WAKE: u8 = 0x32;
/// A wake key nobody certified.
pub const STRANGER_WAKE: u8 = 0x33;

pub fn wake_key(byte: u8) -> Vec<u8> {
    vec![byte; 1184]
}

pub fn wake_key_b64(byte: u8) -> String {
    base64url_encode(&wake_key(byte))
}

pub async fn standing(end: &mut End) -> Result<DeviceRole, Box<dyn Error>> {
    let request = InternalServiceRequest::GetDeviceStanding {
        request_id: Uuid::new_v4(),
        cid: end.cid,
    };
    Ok(ask(&mut end.sink, &mut end.stream, request, |r| match r {
        InternalServiceResponse::DeviceStanding(s) => Some(s.role),
        _ => None,
    })
    .await??)
}

fn certificate_info(r: InternalServiceResponse) -> Option<DeviceCertificateInfo> {
    match r {
        InternalServiceResponse::DeviceCertificate(info) => Some(info),
        _ => None,
    }
}

/// `GetDeviceCertificate`: the certificate, or the refusal's message.
pub async fn certificate(
    end: &mut End,
) -> Result<Result<DeviceCertificate, String>, Box<dyn Error>> {
    let request = InternalServiceRequest::GetDeviceCertificate {
        request_id: Uuid::new_v4(),
        cid: end.cid,
    };
    let info = ask(&mut end.sink, &mut end.stream, request, certificate_info).await?;
    Ok(info.map(|info| read(&info)))
}

/// `CertifyWakeKey` with `wake`: the certificate, or the refusal's message.
pub async fn certify_wake(
    end: &mut End,
    wake: u8,
) -> Result<Result<DeviceCertificate, String>, Box<dyn Error>> {
    let request = InternalServiceRequest::CertifyWakeKey {
        request_id: Uuid::new_v4(),
        cid: end.cid,
        wake_key_b64: wake_key_b64(wake),
    };
    let info = ask(&mut end.sink, &mut end.stream, request, certificate_info).await?;
    Ok(info.map(|info| read(&info)))
}

/// The certificate as the workspace server will read it off the page's registration, checked
/// against the id the agent named beside it.
fn read(info: &DeviceCertificateInfo) -> DeviceCertificate {
    let bytes = base64url_decode(&info.certificate_b64).expect("base64url");
    let certificate: DeviceCertificate = bincode2::deserialize(&bytes).expect("bincode");
    assert_eq!(hex::encode(certificate.device_id), info.device_id_hex);
    certificate
}
