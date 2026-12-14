//! What a pairing's blobs look like between two agents, through the page and the drop box.
//! Pure. Each blob is `version ‖ bincode`, base64url; the QR code is
//! `citadel-pair:1:<base64url(PairingCode)>@<tenant origin>`.
//!
//! Only `AccountBlob` holds secrets, and it travels only inside a grant the SDK sealed to the
//! device that made the offer.

use crate::kernel::p2p_kex::standing::ApprovedDevice;
use citadel_identity::{base64url_decode, base64url_encode};
use citadel_sdk::prelude::device_pairing::{PairingCode, PairingOffer};
use citadel_sdk::prelude::AccountSigningKey;
use citadel_user::device_roster::DeviceEnrolmentGrant;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

#[cfg(test)]
#[path = "codec_tests.rs"]
mod tests;

const BLOB_V1: u8 = 1;
const QR_PREFIX: &str = "citadel-pair:1:";

/// The new device's offer, and what it calls itself. The label is not part of the code's
/// commitment: the short code, not the label, proves which device answers.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct OfferBlob {
    pub(crate) offer: PairingOffer,
    pub(crate) label: String,
}

/// A sign-in window's offer and the app it signs in for. Unlike a device's label, the app is part
/// of the code's commitment (`committed_digest`): the code is version 2, so only an approver that
/// reads this blob answers it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct WindowOfferBlob {
    pub(crate) offer: PairingOffer,
    pub(crate) app: String,
}

/// What the server's roster calls a sign-in window: at most a device label's 64 characters.
pub(crate) fn window_label(app: &str) -> String {
    format!("Sign-in for {app}").chars().take(64).collect()
}

/// What the grant carries for the agent (the SDK's `GrantContents::account`): where the account
/// is, the server's one-time enrolment, the account's RE-VFS roots, and, in a handover, the
/// identity root and the devices it approved.
#[derive(Serialize, Deserialize)]
pub(crate) struct AccountBlob {
    pub(crate) username: String,
    pub(crate) server_addr: String,
    pub(crate) enrolment: DeviceEnrolmentGrant,
    /// `Roots::encode` (kernel/revfs_seed/roots.rs).
    pub(crate) revfs_roots: Vec<u8>,
    pub(crate) handover: Option<HandoverBlob>,
}

impl Drop for AccountBlob {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.revfs_roots);
    }
}

#[derive(Serialize, Deserialize)]
pub(crate) struct HandoverBlob {
    pub(crate) root: AccountSigningKey,
    pub(crate) devices: Vec<ApprovedDevice>,
}

pub(crate) fn encode<T: Serialize>(value: &T) -> Result<Vec<u8>, String> {
    let body = bincode2::serialize(value).map_err(|err| err.to_string())?;
    Ok([&[BLOB_V1][..], &body].concat())
}

pub(crate) fn decode<T: DeserializeOwned>(bytes: &[u8], what: &str) -> Result<T, String> {
    match bytes {
        [BLOB_V1, body @ ..] => {
            bincode2::deserialize(body).map_err(|_| format!("the {what} does not read"))
        }
        _ => Err(format!("the {what} is not a version this agent reads")),
    }
}

pub(crate) fn encode_b64<T: Serialize>(value: &T) -> Result<String, String> {
    encode(value).map(|bytes| base64url_encode(&bytes))
}

pub(crate) fn decode_b64<T: DeserializeOwned>(text: &str, what: &str) -> Result<T, String> {
    let bytes = base64url_decode(text).map_err(|_| format!("the {what} is not base64url"))?;
    decode(&bytes, what)
}

pub(crate) fn qr_text(code: &PairingCode, tenant_origin: &str) -> String {
    format!(
        "{QR_PREFIX}{}@{tenant_origin}",
        base64url_encode(&code.to_bytes())
    )
}

/// The code a QR text commits to, and the origin it names.
pub(crate) fn parse_qr(text: &str) -> Result<(PairingCode, String), String> {
    let not_ours = || "that QR code is not a Citadel device pairing".to_string();
    let rest = text.strip_prefix(QR_PREFIX).ok_or_else(not_ours)?;
    let (code, origin) = rest.split_once('@').ok_or_else(not_ours)?;
    let bytes = base64url_decode(code).map_err(|_| not_ours())?;
    let code = PairingCode::from_bytes(&bytes).map_err(|_| not_ours())?;
    Ok((code, origin.to_string()))
}
