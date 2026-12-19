//! The devices of an account whose session was resumed by a thief (reattach v3, Q10): kept in the
//! account so a later sign-in by that device needs the account's factors again. Only that device
//! is affected; every other device's credentials and sign-ins stand.

use crate::account_signing_key_slot::is_end_of_record;
use crate::device_cert::DeviceId;
use parking_lot::RwLock;
use serde::de::Error as _;
use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// The fingerprint of a resume credential's device key.
pub type CredentialFingerprint = [u8; 32];

/// What a detected theft leaves on the account.
#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq, Eq)]
pub struct StolenDevices {
    /// Resume credentials refused for good, by their device key's fingerprint.
    revoked_credentials: Vec<CredentialFingerprint>,
    /// Devices whose next sign-in must offer the account's factors: a device sign-in by key
    /// alone is refused until one has.
    full_factors: Vec<DeviceId>,
}

/// What a stolen session signed in with decides what is taken from its device.
#[derive(Copy, Clone, Debug, PartialEq, Eq)]
pub enum TheftRevocation {
    /// The session holds a resume credential: that credential stops working.
    Credential(CredentialFingerprint),
    /// It signed in with factors and holds no credential: the device must offer them again.
    FullFactors(DeviceId),
}

impl StolenDevices {
    pub fn apply(&mut self, revocation: TheftRevocation) {
        match revocation {
            TheftRevocation::Credential(fpr) if !self.credential_revoked(&fpr) => {
                self.revoked_credentials.push(fpr)
            }
            TheftRevocation::FullFactors(device) if !self.requires_full_factors(&device) => {
                self.full_factors.push(device)
            }
            _ => {}
        }
    }

    pub fn credential_revoked(&self, fpr: &CredentialFingerprint) -> bool {
        self.revoked_credentials.contains(fpr)
    }

    pub fn requires_full_factors(&self, device: &DeviceId) -> bool {
        self.full_factors.contains(device)
    }

    /// `device` signed in with the account's factors: the mark has done its work.
    pub fn signed_in_with_factors(&mut self, device: &DeviceId) {
        self.full_factors.retain(|marked| marked != device);
    }
}

/// The account's [`StolenDevices`], last in its record, so a record written before it existed
/// still reads, with none.
#[derive(Default)]
pub(crate) struct StolenSlot(pub(crate) RwLock<StolenDevices>);

impl Serialize for StolenSlot {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.read().serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for StolenSlot {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        match StolenDevices::deserialize(deserializer) {
            Ok(stolen) => Ok(Self(RwLock::new(stolen))),
            Err(err) if is_end_of_record(&err.to_string()) => Ok(Self::default()),
            Err(err) => Err(D::Error::custom(format!(
                "the account's stolen devices do not decode: {err}"
            ))),
        }
    }
}
