//! Making the new device the primary, on the old primary. Pure.
//!
//! The old primary hands over the root and every device the root approved, and becomes a
//! certified device under a fresh key. It keeps the root until the new device proves it joined
//! holding it (`DeviceHandoverComplete` with a proof): the installed root's signature over this
//! pairing's offer digest and the device id the grant was sealed for. A grant lost on the way,
//! or a tap before the new device is up, loses nothing.

use crate::kernel::p2p_kex::standing::{
    ApprovedDevice, CertifiedStanding, IdentityStanding, Standing,
};
use crate::kernel::pairing::approve::ONLY_THE_PRIMARY;
use crate::kernel::pairing::codec::HandoverBlob;
use citadel_sdk::prelude::device_cert::{verify_device_signature, DeviceCertificate, DeviceId};
use citadel_sdk::prelude::AccountSigningKey;

#[cfg(test)]
#[path = "handover_tests.rs"]
mod tests;

pub(crate) const NOT_HANDING: &str = "this device holds no identity to hand over";
pub(crate) const HANDOVER_DOMAIN: &[u8] = b"citadel-device-handover-v1";

fn proof_body(offer_digest: &[u8; 32], device_id: &DeviceId) -> Vec<u8> {
    let mut body = Vec::with_capacity(HANDOVER_DOMAIN.len() + 1 + 32 + device_id.len());
    body.extend_from_slice(HANDOVER_DOMAIN);
    body.push(0);
    body.extend_from_slice(offer_digest);
    body.extend_from_slice(device_id);
    body
}

/// On the new primary, once it installed `root`: the proof that it holds it, for this pairing
/// and this device.
pub(crate) fn prove(
    root: &AccountSigningKey,
    offer_digest: &[u8; 32],
    device_id: &DeviceId,
) -> Vec<u8> {
    root.sign(&proof_body(offer_digest, device_id))
}

/// On the old primary: whether `proof` is its own root's, over the pairing it answered and the
/// device it sealed for. Anything else keeps the root here.
pub(crate) fn verify_proof(
    root_key: &[u8],
    offer_digest: &[u8; 32],
    device_id: &DeviceId,
    proof: Option<&[u8]>,
) -> Result<(), String> {
    let proof = proof
        .ok_or("the new device's handover proof is missing; this device keeps the identity")?;
    verify_device_signature(root_key, proof_body(offer_digest, device_id), proof).map_err(|_| {
        "the handover proof is not this identity's for this pairing; this device keeps the identity".to_string()
    })
}

/// What the old primary becomes once the new device has the root.
pub(crate) struct Handing {
    pub(crate) device_key: AccountSigningKey,
    pub(crate) certificate: DeviceCertificate,
    pub(crate) label: String,
}

/// The wake key the old primary's certificate vouched for, carried into the device certificate
/// it keeps after the handover, so its push registration stays valid.
fn own_wake_key(identity: &IdentityStanding) -> Option<[u8; 32]> {
    identity
        .own_certificate
        .as_ref()
        .and_then(|certificate| certificate.wake_key_digest)
}

/// The root and its devices for the grant, with this device among them as `label` under
/// `device_key` (its own device id on the server, so its sign-in is unchanged).
pub(crate) fn prepare(
    standing: Option<&Standing>,
    root: &AccountSigningKey,
    device_key: AccountSigningKey,
    label: String,
    now_s: u64,
) -> Result<(HandoverBlob, Handing), String> {
    let Some(Standing::Identity(identity)) = standing else {
        return Err(ONLY_THE_PRIMARY.into());
    };
    let certificate = DeviceCertificate::issue(
        root,
        identity.device_id,
        device_key.public_key(),
        now_s,
        identity.epoch(),
        own_wake_key(identity),
    )
    .map_err(|err| err.to_string())?;
    let mut devices = identity.devices.clone();
    devices.push(ApprovedDevice {
        certificate: certificate.clone(),
        label: label.clone(),
    });
    let blob = HandoverBlob {
        root: root.clone(),
        devices,
    };
    let handing = Handing {
        device_key,
        certificate,
        label,
    };
    Ok((blob, handing))
}

/// The old primary's next standing: a certified device of `identity_key`, carrying the root's
/// newest list. Refused on anything but the primary.
pub(crate) fn hand_over(
    standing: Option<&Standing>,
    identity_key: Vec<u8>,
    handing: &Handing,
) -> Result<Standing, String> {
    let Some(Standing::Identity(identity)) = standing else {
        return Err(ONLY_THE_PRIMARY.into());
    };
    Ok(Standing::Certified(CertifiedStanding {
        label: handing.label.clone(),
        identity_key,
        certificate: handing.certificate.clone(),
        revocations: identity.revocations.clone(),
    }))
}
