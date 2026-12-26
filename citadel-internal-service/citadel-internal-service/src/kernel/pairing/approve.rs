//! The approving side of a pairing, on the primary: answering an offer, and sealing the grant
//! once the person confirmed the codes. Pure: the clock, the device id and the server's
//! enrolment come in as arguments.
//!
//! Only the identity root approves: a certified device holds no key that can certify another.
//! Answering an offer claims it in the root's record of answered offers, which is saved before
//! the hello leaves (`DeviceStandings::change`), so an offer is answered once, restarts
//! included.

use super::codec::{self, AccountBlob, OfferBlob, WindowOfferBlob};
use crate::kernel::p2p_kex::standing::{ApprovedDevice, IdentityStanding, Standing};
use citadel_sdk::prelude::device_cert::{DeviceCertificate, DeviceId, FIRST_DEVICE};
use citadel_sdk::prelude::device_pairing::{ApproverPairing, ConfirmedApproval, PairingCode};
use citadel_sdk::prelude::AccountSigningKey;

#[cfg(test)]
#[path = "approve_tests.rs"]
pub(crate) mod tests;
#[cfg(test)]
#[path = "approve_window_tests.rs"]
mod window_tests;

pub(crate) const ONLY_THE_PRIMARY: &str =
    "only the primary device, which holds the account's identity, can approve a device";

/// Answers `offer`: the next standing (the offer claimed) and the pairing. An account with no
/// standing here is its first device, and becomes the root as `FIRST_DEVICE`.
pub(crate) fn begin(
    standing: Option<&Standing>,
    key: &AccountSigningKey,
    code: &PairingCode,
    offer: OfferBlob,
    now_s: u64,
) -> Result<(Standing, ApproverPairing), String> {
    let mut identity = root_of(standing)?;
    let identity_key = key.public_key();
    let pairing = ApproverPairing::begin(
        code,
        offer.offer,
        identity_key,
        &mut identity.used_offers,
        now_s,
    )
    .map_err(|err| format!("the offer was refused: {err}"))?;
    Ok((Standing::Identity(identity), pairing))
}

/// Answers a sign-in window's `offer`, as [`begin`] does a device's. The window is never certified
/// and never recorded among the root's devices; only its offer is claimed.
pub(crate) fn begin_sign_in_window(
    standing: Option<&Standing>,
    key: &AccountSigningKey,
    code: &PairingCode,
    offer: WindowOfferBlob,
    now_s: u64,
) -> Result<(Standing, ApproverPairing), String> {
    let mut identity = root_of(standing)?;
    let pairing = ApproverPairing::begin_sign_in_window(
        code,
        offer.offer,
        offer.app,
        key.public_key(),
        &mut identity.used_offers,
        now_s,
    )
    .map_err(|err| format!("the offer was refused: {err}"))?;
    Ok((Standing::Identity(identity), pairing))
}

/// The identity a standing holds. An account with no standing here is its first device's, whose own
/// key is the identity; a device the root certified, and a sign-in window, hold none.
pub(crate) fn root_of(standing: Option<&Standing>) -> Result<IdentityStanding, String> {
    match standing {
        None => Ok(IdentityStanding::first_device(FIRST_DEVICE)),
        Some(Standing::Identity(identity)) => Ok(identity.clone()),
        Some(Standing::Certified(_) | Standing::SignInWindow(_)) => Err(ONLY_THE_PRIMARY.into()),
    }
}

/// What the sealing needs besides the pairing.
pub(crate) struct Sealing<'a> {
    pub(crate) key: &'a AccountSigningKey,
    pub(crate) label: String,
    pub(crate) account: AccountBlob,
    pub(crate) now_s: u64,
}

/// Seals the grant to the confirmed device and records it among the root's devices. Returns
/// the next standing, the sealed grant, and the new device's id.
pub(crate) fn seal(
    standing: Option<&Standing>,
    confirmed: ConfirmedApproval,
    sealing: Sealing<'_>,
) -> Result<(Standing, Vec<u8>, DeviceId), String> {
    let Some(Standing::Identity(identity)) = standing else {
        return Err(ONLY_THE_PRIMARY.into());
    };
    let mut identity = identity.clone();
    let root = sealing.key.clone();
    let offer = confirmed.offer().clone();
    let account = codec::encode(&sealing.account)?;
    if confirmed.sign_in_window().is_some() {
        // No certificate, and nothing recorded: the window is no device of the account's.
        let grant = confirmed
            .seal_sign_in_window(account)
            .map_err(|err| format!("the grant was not sealed: {err}"))?;
        let sealed = codec::encode(&grant)?;
        return Ok((Standing::Identity(identity), sealed, offer.device_id));
    }
    let grant = confirmed
        .seal(
            &root,
            identity.epoch(),
            identity.revocations.clone(),
            account,
            sealing.now_s,
        )
        .map_err(|err| format!("the grant was not sealed: {err}"))?;
    let certificate = DeviceCertificate::issue(
        &root,
        offer.device_id,
        offer.device_key,
        sealing.now_s,
        identity.epoch(),
        offer.wake_key_digest,
    )
    .map_err(|err| err.to_string())?;
    identity.devices.push(ApprovedDevice {
        certificate,
        label: sealing.label,
    });
    let sealed = codec::encode(&grant)?;
    Ok((Standing::Identity(identity), sealed, offer.device_id))
}
