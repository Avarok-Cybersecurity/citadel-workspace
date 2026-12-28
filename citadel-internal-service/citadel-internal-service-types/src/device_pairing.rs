//! Adding a device to an account by QR code, on the UI wire (the SDK's `device_pairing`).
//!
//! The new device shows a QR code committing to its offer; a device holding the account's
//! identity root scans it and answers; both show a short code, and the person confirms they
//! match on both screens before anything is sealed. The approver then seals a grant to the new
//! device: its certificate, a one-time enrolment the server checks, and what the account needs
//! there. The agent does no HTTP: the page carries every blob through the tenant's pairing drop
//! box (`PUT/GET /pair/v1/<digest_hex>/<offer|hello|grant>`). Every blob is base64url, and none
//! is secret on its own: the grant opens only on the device that made the offer.
//!
//! Responses on the new device carry `cid: 0` until `DeviceJoined`: it holds no account yet.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// The new device's offer: show `qr_text` as a QR code, and `PUT` `offer_b64` to the drop box
/// under `digest_hex`.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceJoinOffer {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    /// `citadel-pair:1:<base64url(code)>@<tenant origin>`.
    pub qr_text: String,
    pub offer_b64: String,
    pub digest_hex: String,
    pub request_id: Option<Uuid>,
}

/// The code to compare with the approving device's, on the new device.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceJoinShortCode {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    pub short_code: String,
    pub request_id: Option<Uuid>,
}

/// The person confirmed the codes match on the new device; it now accepts a grant.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceJoinConfirmed {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    pub request_id: Option<Uuid>,
}

/// The new device is enrolled in the account and signed in, with no password. The session's
/// own `ConnectSuccess` follows under the same request id. `primary` is set when the grant
/// handed this device the identity root: tell the old primary (`DeviceHandoverComplete`) and
/// hand it `handover_proof_b64`, the installed root's signature over this pairing and this
/// device, which is what lets the old primary delete its copy.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceJoined {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub username: String,
    pub server_addr: String,
    pub primary: bool,
    /// Set only when `primary`: base64url of the proof for `DeviceHandoverComplete.proof_b64`.
    pub handover_proof_b64: Option<String>,
    pub request_id: Option<Uuid>,
}

/// The approver's answer: show `short_code`, and `PUT` `hello_b64` to the drop box.
/// `device_label` is what the new device calls itself; the short code, not the label, is what
/// proves which device this is.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceApproveShortCode {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    pub short_code: String,
    pub hello_b64: String,
    pub device_label: String,
    /// The app a sign-in window signs in for, which the approve screen must say: approving it
    /// signs in that window and adds no device. `None` for a device.
    pub sign_in_window: Option<String>,
    pub request_id: Option<Uuid>,
}

/// The sealed grant: `PUT` it to the drop box. Made only after the codes were confirmed.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceApproveGrant {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    pub grant_b64: String,
    pub device_id_hex: String,
    pub request_id: Option<Uuid>,
}

/// The old primary gave up the identity root: it signs from now on as the certified device
/// `device_id_hex`. Nothing on this device can approve or revoke devices any longer.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceHandedOver {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Uuid,
    pub device_id_hex: String,
    pub request_id: Option<Uuid>,
}

/// A pairing step was refused. The pairing named, if any, is over unless `reason` says so: start
/// again.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DevicePairingFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub pairing_id: Option<Uuid>,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// `None` for one that only `message` tells apart, and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<DevicePairingRefusal>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum DevicePairingRefusal {
    /// This connection has not signed in to the account itself. The pairing named goes on: the
    /// same request is answered once it has, as by `AttachSession` with the account's password or
    /// security key.
    SignInNeeded,
}
