//! The standing book as format 1 laid it out, read once and lifted into the current layout.
//!
//! Format 1 predates two fields: a certificate's `wake_key_digest` and the root's own
//! certificate (`IdentityStanding::own_certificate`). bincode is positional, so these mirror
//! format 1 field for field. A lifted certificate names no wake key. Its signature covers the
//! body format 1's SDK signed, which today's body (one byte longer) no longer matches: a peer
//! refuses a format-1 certified device until it pairs again, and the root re-issues the
//! certificates it lists whenever it next certifies. Nothing here pretends otherwise.

use super::standing::{
    ApprovedDevice, CertifiedStanding, DeviceSignInSecret, IdentityStanding, Standing, StandingBook,
};
use citadel_sdk::prelude::device_cert::{DeviceCertificate, DeviceId, RevocationList};
use citadel_sdk::prelude::device_pairing::UsedOffers;
use serde::Deserialize;
use std::collections::BTreeMap;

#[cfg(test)]
#[path = "standing_v1_tests.rs"]
mod tests;

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
struct CertificateV1 {
    device_id: DeviceId,
    device_key: Vec<u8>,
    issued_at_s: u64,
    epoch: u64,
    signature: Vec<u8>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
struct ApprovedDeviceV1 {
    certificate: CertificateV1,
    label: String,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
struct IdentityStandingV1 {
    device_id: DeviceId,
    revocations: Option<RevocationList>,
    devices: Vec<ApprovedDeviceV1>,
    used_offers: UsedOffers,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
struct CertifiedStandingV1 {
    label: String,
    identity_key: Vec<u8>,
    certificate: CertificateV1,
    revocations: Option<RevocationList>,
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
enum StandingV1 {
    Identity(IdentityStandingV1),
    Certified(CertifiedStandingV1),
}

#[derive(Deserialize)]
#[cfg_attr(test, derive(serde::Serialize))]
struct StandingBookV1 {
    accounts: BTreeMap<u64, StandingV1>,
    sign_ins: BTreeMap<u64, DeviceSignInSecret>,
}

impl From<CertificateV1> for DeviceCertificate {
    fn from(v1: CertificateV1) -> Self {
        Self {
            device_id: v1.device_id,
            device_key: v1.device_key,
            issued_at_s: v1.issued_at_s,
            epoch: v1.epoch,
            wake_key_digest: None,
            signature: v1.signature,
        }
    }
}

impl From<StandingV1> for Standing {
    fn from(v1: StandingV1) -> Self {
        match v1 {
            StandingV1::Identity(identity) => Standing::Identity(IdentityStanding {
                device_id: identity.device_id,
                revocations: identity.revocations,
                devices: identity
                    .devices
                    .into_iter()
                    .map(|device| ApprovedDevice {
                        certificate: device.certificate.into(),
                        label: device.label,
                    })
                    .collect(),
                used_offers: identity.used_offers,
                own_certificate: None,
            }),
            StandingV1::Certified(device) => Standing::Certified(CertifiedStanding {
                label: device.label,
                identity_key: device.identity_key,
                certificate: device.certificate.into(),
                revocations: device.revocations,
            }),
        }
    }
}

/// A format-1 body (the bytes after its version byte), in today's layout.
pub(super) fn decode(body: &[u8]) -> Result<StandingBook, String> {
    let v1: StandingBookV1 = bincode2::deserialize(body)
        .map_err(|err| format!("the stored device standings (format 1) do not parse: {err}"))?;
    Ok(StandingBook::from_parts(
        v1.accounts
            .into_iter()
            .map(|(cid, standing)| (cid, standing.into()))
            .collect(),
        v1.sign_ins,
    ))
}
