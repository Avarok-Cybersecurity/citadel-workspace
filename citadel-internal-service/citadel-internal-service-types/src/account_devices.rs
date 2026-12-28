//! An account's devices, on the UI wire: what this device is to the account, the devices its
//! identity root approved, and revoking one.
//!
//! One device holds the account's identity root (the primary); every other device signs with
//! its own key under a certificate the root issued. Revoking is the root's alone: it signs a new
//! revocation list one epoch on. Only public data crosses this wire: device ids (32 lowercase hex
//! characters), labels and fingerprints, never a key's secret half.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[cfg(feature = "typescript")]
use ts_rs::TS;

/// What this device is to the account.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum DeviceRole {
    /// Holds the identity root. Losing every device that holds it loses the identity.
    Primary,
    /// Signs under a certificate the root issued.
    Certified,
    /// Its certificate is revoked by the newest list this device has seen.
    Revoked,
    /// A sign-in window (pq-oauth's consent pop-up): certified by no one, enrolled at the server
    /// to sign in once, and withdrawn when it is done.
    SignInWindow,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceStandingInfo {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub role: DeviceRole,
    /// This device's id among the account's devices; `None` on a first device that has not yet
    /// approved one (its bundle is the account's only one, and has no id).
    pub device_id_hex: Option<String>,
    pub identity_fingerprint: String,
    /// The primary approved no device that is still live: losing this device loses the identity.
    /// Always `false` on a certified device: the primary that certified it holds the root.
    pub is_last_device: bool,
    /// The epoch of the newest revocation list this device holds; 0 before any.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub revocation_epoch: u64,
    pub request_id: Option<Uuid>,
}

/// A device the identity root approved.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountDevice {
    pub device_id_hex: String,
    pub label: String,
    /// The fingerprint of the device's own key, `abcd-efgh-ijkl-mnop`.
    pub fingerprint: String,
    /// When the root certified it, in seconds since the Unix epoch, on the root's clock.
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub certified_at_s: u64,
    pub revoked: bool,
}

/// The devices the identity root approved. Asked of a certified device, it holds only its own.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountDevicesInfo {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub role: DeviceRole,
    pub devices: Vec<AccountDevice>,
    pub request_id: Option<Uuid>,
}

/// The root revoked a device: the new list is saved here and signed into every later key
/// exchange, so a peer refuses the device from its next connection on.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountDeviceRevoked {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub device_id_hex: String,
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub revocation_epoch: u64,
    /// Whether the server now holds the list (and refuses the device's sign-in). `false` says
    /// why in `not_published`; peers still learn the list from this device's key exchanges.
    pub published: bool,
    pub not_published: Option<String>,
    pub request_id: Option<Uuid>,
}

/// This device left the account at the server (`WithdrawOwnDevice`): it cannot sign in again.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountDeviceWithdrawn {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub device_id_hex: String,
    pub request_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct AccountDevicesFailure {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub message: String,
    pub request_id: Option<Uuid>,
    /// `None` for one that only `message` tells apart, and from an older agent.
    #[serde(default)]
    #[cfg_attr(feature = "typescript", ts(optional = nullable))]
    pub reason: Option<AccountDevicesRefusal>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub enum AccountDevicesRefusal {
    /// This connection has not signed in to the account itself. Nothing changed: the same request
    /// is answered once it has, as by `Connect`, or `AttachSession` with the account's password or
    /// security key. A page waits for that rather than asking.
    SignInNeeded,
}

/// This device's certificate from the account's identity root (`GetDeviceCertificate`, and the
/// answer to `CertifyWakeKey`): what the page attaches to a push registration, so the workspace
/// server stores the registration only for the wake key the root certified for this device.
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[cfg_attr(feature = "typescript", derive(TS))]
#[cfg_attr(feature = "typescript", ts(export))]
pub struct DeviceCertificateInfo {
    #[cfg_attr(feature = "typescript", ts(type = "bigint"))]
    pub cid: u64,
    pub device_id_hex: String,
    /// The certificate, bincode, base64url without padding. Public: no secret is in it.
    pub certificate_b64: String,
    pub request_id: Option<Uuid>,
}
